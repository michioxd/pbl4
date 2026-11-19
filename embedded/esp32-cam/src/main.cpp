#ifdef PLATFORMIO
#include <Arduino.h>
#include <atomic>
#include <Preferences.h>
#include <WebServer.h>
#include <WiFi.h>
#include "esp_camera.h"
#include "esp_http_server.h"
#include "lwip/sockets.h"
#include "lwip/tcp.h"
#include "web_ui.h"

#define WIFI_SSID "NORMIENEKO"
#define WIFI_PASSWORD "876543211"
#define DEFAULT_AP_PASSWORD "1234567890"
static_assert(sizeof(DEFAULT_AP_PASSWORD) >= 9 && sizeof(DEFAULT_AP_PASSWORD) <= 64,
              "Default AP password must be 8-63 bytes");
#define WEBUI_USERNAME "admin"
#define WEBUI_PASSWORD "admin"

#if defined(CAMERA_ROLE_EXIT)
#define CAMERA_ROLE_NAME "EXIT"
#define CAMERA_AP_PREFIX "ESP32-CAM-EXIT"
#define CAMERA_DEFAULT_ID "40000000-0000-0000-0000-000000000002"
#else
#define CAMERA_ROLE_NAME "ENTRY"
#define CAMERA_AP_PREFIX "ESP32-CAM-ENTRY"
#define CAMERA_DEFAULT_ID "40000000-0000-0000-0000-000000000001"
#endif

struct Network
{
    char ap[33], apPass[64], sta[33], staPass[64], webUser[33], webPass[64];
};
struct Resolution
{
    const char *name;
    framesize_t size;
};
static const Resolution sizes[] = {
    {"QQVGA (160x120)", FRAMESIZE_QQVGA}, {"QVGA (320x240)", FRAMESIZE_QVGA}, {"CIF (400x296)", FRAMESIZE_CIF}, {"VGA (640x480)", FRAMESIZE_VGA}, {"SVGA (800x600)", FRAMESIZE_SVGA}, {"XGA (1024x768)", FRAMESIZE_XGA}, {"SXGA (1280x1024)", FRAMESIZE_SXGA}, {"UXGA (1600x1200)", FRAMESIZE_UXGA}};
static Network network{};
static Preferences prefs;
static Preferences imagePrefs;
static WebServer web(80);
static SemaphoreHandle_t cameraLock;
static bool ready = false, psram = false, night = false, flash = false, pending = false;
static int selectedSize = 3, quality = 10, flashBrightness = 255;
static std::atomic<uint32_t> streamFpsTenths{0};
struct CameraSettings
{
    int resolution, quality, flashBrightness;
    bool flash;
};
static bool validCameraSettings(const CameraSettings &s)
{
    return s.resolution >= 0 && s.resolution < 8 && s.quality >= 4 && s.quality <= 63 &&
           s.flashBrightness >= 0 && s.flashBrightness <= 255;
}
static uint32_t applyAt;
static bool rebootPending = false;
static uint32_t rebootAt;
static constexpr uint8_t READY_LED_PIN = 33;
static constexpr uint8_t READY_LED_CHANNEL = 2;
static constexpr unsigned idleLedBrightness(uint32_t ms)
{
    return 4 + (ms % 2400 < 1200 ? ms % 2400 : 2400 - ms % 2400) * 60 / 1200;
}
static_assert(idleLedBrightness(0) == 4 && idleLedBrightness(1200) == 64 &&
              idleLedBrightness(2400) == 4, "Idle LED must breathe gently and repeat");
static constexpr uint8_t FLASH_PIN = 4;
static constexpr uint8_t FLASH_CHANNEL = 7;
static TaskHandle_t ledTask = nullptr;
static std::atomic<bool> streamActive{false};
static constexpr uint32_t LED_READY = 1, LED_NOT_READY = 2, LED_SAVED = 4;
static constexpr bool flashLedOn(unsigned remaining, bool steady)
{
    return (remaining % 2) ? steady : !steady;
}
static_assert(!flashLedOn(4, true) && flashLedOn(3, true) &&
                  !flashLedOn(2, true) && flashLedOn(1, true),
              "Two pulses must return to steady on");
static_assert(flashLedOn(4, false) && !flashLedOn(3, false) &&
                  flashLedOn(2, false) && !flashLedOn(1, false),
              "Two pulses must return to steady off");

static void statusLedTask(void *)
{
    bool booting = true, steady = false, on = false;
    unsigned flashes = 0;
    for (;;)
    {
        uint32_t events = 0;
        xTaskNotifyWait(0, UINT32_MAX, &events, pdMS_TO_TICKS(booting || flashes ? 100 : 20));
        if (events & (LED_READY | LED_NOT_READY))
        {
            booting = false;
        }
        steady = streamActive.load(std::memory_order_relaxed);
        if (events & LED_SAVED)
            flashes = 4;
        unsigned brightness;
        if (flashes)
        {
            on = flashLedOn(flashes, steady);
            --flashes;
            brightness = on ? 255 : 0;
        }
        else if (booting)
        {
            on = !on;
            brightness = on ? 255 : 0;
        }
        else brightness = steady ? 255 : idleLedBrightness(millis());
        ledcWrite(READY_LED_CHANNEL, 255 - brightness);
    }
}

static void notifyLed(uint32_t event)
{
    if (ledTask)
        xTaskNotify(ledTask, event, eSetBits);
}
struct ImageSettings
{
    int8_t brightness = 0, contrast = 0, saturation = 0, sharpness = 0, denoise = 0, exposure = 0;
    uint16_t gainCeiling = 8;
    bool awb = true, advancedAwb = true, manualAwb = false, aec = true, agc = true, night = false;
    bool gma = true, lenc = true, hmirror = false, vflip = false, bpc = false, wpc = true;
};
static ImageSettings imageSettings;
struct ManualExposure { int exposure = 300, gain = 0; };
static ManualExposure manualExposure;

static gainceiling_t gainCeilingValue(uint16_t value)
{
    if (value < 3)
        return GAINCEILING_2X;
    if (value < 6)
        return GAINCEILING_4X;
    if (value < 12)
        return GAINCEILING_8X;
    if (value < 24)
        return GAINCEILING_16X;
    if (value < 48)
        return GAINCEILING_32X;
    if (value < 96)
        return GAINCEILING_64X;
    return GAINCEILING_128X;
}

static void applyImageSettings(sensor_t *s)
{
    const bool ov2640 = s->id.PID == OV2640_PID;
    s->set_brightness(s, constrain(imageSettings.brightness, ov2640 ? -2 : -3, ov2640 ? 2 : 3));
    s->set_contrast(s, constrain(imageSettings.contrast, ov2640 ? -2 : -3, ov2640 ? 2 : 3));
    s->set_saturation(s, constrain(imageSettings.saturation, ov2640 ? -2 : -4, ov2640 ? 2 : 4));
    if (!ov2640) {
        s->set_sharpness(s, imageSettings.sharpness);
        s->set_denoise(s, imageSettings.denoise);
    }
    // AEC2 alone is not night mode: enable auto exposure/gain and raise their targets.
    s->set_ae_level(s, imageSettings.night ? (ov2640 ? 2 : 3) : constrain(imageSettings.exposure, ov2640 ? -2 : -5, ov2640 ? 2 : 5));
    s->set_gainceiling(s, ov2640 ? (imageSettings.night ? GAINCEILING_128X : gainCeilingValue(imageSettings.gainCeiling)) : static_cast<gainceiling_t>(imageSettings.night ? 511 : imageSettings.gainCeiling));
    s->set_whitebal(s, imageSettings.awb && !imageSettings.manualAwb);
    if (ov2640) s->set_awb_gain(s, imageSettings.advancedAwb);
    else s->set_dcw(s, imageSettings.advancedAwb);
    s->set_exposure_ctrl(s, imageSettings.night || imageSettings.aec);
    s->set_gain_ctrl(s, imageSettings.night || imageSettings.agc);
    s->set_aec2(s, imageSettings.night);
    if (!imageSettings.night && !imageSettings.aec) s->set_aec_value(s, manualExposure.exposure);
    if (!imageSettings.night && !imageSettings.agc) s->set_agc_gain(s, manualExposure.gain);
    s->set_raw_gma(s, imageSettings.gma);
    s->set_lenc(s, imageSettings.lenc);
    s->set_hmirror(s, imageSettings.hmirror);
    s->set_vflip(s, imageSettings.vflip);
    s->set_bpc(s, imageSettings.bpc);
    s->set_wpc(s, imageSettings.wpc);
}

static void loadImageSettings()
{
    if (!imagePrefs.begin("image", false))
        return;
    if (imagePrefs.getBytesLength("settings") == sizeof(imageSettings))
        imagePrefs.getBytes("settings", &imageSettings, sizeof(imageSettings));
    manualExposure.exposure = constrain(imagePrefs.getInt("exposure", 300), 0, 65535);
    manualExposure.gain = constrain(imagePrefs.getInt("gain", 0), 0, 64);
}

static bool parseInt(const String &value, int minimum, int maximum, int &result)
{
    if (value.isEmpty() || value.length() > 5)
        return false;
    char *end = nullptr;
    long parsed = strtol(value.c_str(), &end, 10);
    if (*end || parsed < minimum || parsed > maximum)
        return false;
    result = static_cast<int>(parsed);
    return true;
}

static void setFlash(bool enabled, int brightness)
{
    flash = enabled;
    flashBrightness = brightness;
    ledcWrite(FLASH_CHANNEL, flash ? flashBrightness : 0);
}

static String json(const char *text)
{
    String out = "\"";
    for (const unsigned char *p = reinterpret_cast<const unsigned char *>(text); *p; ++p)
    {
        if (*p == '"' || *p == '\\')
        {
            out += '\\';
            out += char(*p);
        }
        else if (*p < 32)
        {
            char escape[7];
            snprintf(escape, sizeof(escape), "\\u%04x", *p);
            out += escape;
        }
        else
            out += char(*p);
    }
    return out + '"';
}

static bool authorized(bool mutation = false)
{
    if (!web.authenticate(network.webUser, network.webPass))
    {
        web.requestAuthentication(BASIC_AUTH, "ESP32-CAM");
        return false;
    }
    if (mutation && web.hasHeader("Origin") && web.header("Origin") != "http://" + web.hostHeader())
    {
        web.send(403, "text/plain", "Invalid Origin");
        return false;
    }
    return true;
}

static void status()
{
    if (!authorized())
        return;
    String body;
    body.reserve(900);
    body = "{\"camera_role\":" + json(CAMERA_ROLE_NAME) + ",\"camera_id\":" + json(CAMERA_DEFAULT_ID);
    body += ",\"fps\":" + String(streamFpsTenths.load(std::memory_order_relaxed) / 10.0f, 1);
    body += ",\"ap_ssid\":" + json(network.ap) + ",\"sta_ssid\":" + json(network.sta);
    body += ",\"web_username\":" + json(network.webUser);
    body += ",\"ap_ip\":" + json(WiFi.softAPIP().toString().c_str());
    body += ",\"sta_ip\":" + json(WiFi.localIP().toString().c_str());
    body += String(",\"connected\":") + (WiFi.status() == WL_CONNECTED ? "true" : "false");
    body += String(",\"camera_ready\":") + (ready ? "true" : "false");
    body += String(",\"psram\":") + (psram ? "true" : "false");
    body += String(",\"night\":") + (night ? "true" : "false");
    body += String(",\"flash\":") + (flash ? "true" : "false");
    body += ",\"flash_brightness\":" + String(flashBrightness);
    body += ",\"image\":{";
    body += "\"brightness\":" + String(imageSettings.brightness) + ",\"contrast\":" + String(imageSettings.contrast);
    body += ",\"saturation\":" + String(imageSettings.saturation) + ",\"sharpness\":" + String(imageSettings.sharpness);
    body += ",\"denoise\":" + String(imageSettings.denoise) + ",\"exposure\":" + String(imageSettings.exposure);
    body += ",\"gainceiling\":" + String(imageSettings.gainCeiling);
    body += ",\"manual_exposure\":" + String(manualExposure.exposure) + ",\"manual_gain\":" + String(manualExposure.gain);
    sensor_t *sensor = ready ? esp_camera_sensor_get() : nullptr;
    int exposureMax = 1200;
    if (sensor && sensor->id.PID == OV3660_PID && xSemaphoreTake(cameraLock, pdMS_TO_TICKS(100)) == pdTRUE) {
        exposureMax = sensor->get_reg(sensor, 0x380e, 0xffff);
        xSemaphoreGive(cameraLock);
    }
    body += ",\"exposure_max\":" + String(exposureMax > 0 ? exposureMax : 1200);
    body += String(",\"awb\":") + (imageSettings.awb ? "true" : "false");
    body += String(",\"advanced_awb\":") + (imageSettings.advancedAwb ? "true" : "false");
    body += String(",\"manual_awb\":") + (imageSettings.manualAwb ? "true" : "false");
    body += String(",\"aec\":") + (imageSettings.aec ? "true" : "false");
    body += String(",\"agc\":") + (imageSettings.agc ? "true" : "false");
    body += String(",\"gma\":") + (imageSettings.gma ? "true" : "false");
    body += String(",\"lenc\":") + (imageSettings.lenc ? "true" : "false");
    body += String(",\"hmirror\":") + (imageSettings.hmirror ? "true" : "false");
    body += String(",\"vflip\":") + (imageSettings.vflip ? "true" : "false");
    body += String(",\"bpc\":") + (imageSettings.bpc ? "true" : "false");
    body += String(",\"wpc\":") + (imageSettings.wpc ? "true" : "false") + "}";
    body.replace("\"image\":{", "\"image\":{\"night\":" + String(imageSettings.night ? "true" : "false") + ",");
    body += ",\"quality\":" + String(quality) + ",\"resolution\":" + json(sizes[selectedSize].name) + ",\"resolutions\":[";
    for (int i = 0; i < (psram ? 8 : 2); ++i)
    {
        if (i)
            body += ',';
        body += json(sizes[i].name);
    }
    body += "]}";
    web.sendHeader("Cache-Control", "no-store");
    web.send(200, "application/json", body);
}

static void configureCamera()
{
    if (!authorized(true))
        return;
    CameraSettings next{-1, 12, 255, false};
    for (int i = 0; i < (psram ? 8 : 2); ++i)
        if (web.arg("resolution") == sizes[i].name)
            next.resolution = i;
    if (!parseInt(web.arg("quality"), 4, 63, next.quality) ||
        !parseInt(web.arg("flash_brightness"), 0, 255, next.flashBrightness) ||
        !validCameraSettings(next) || (web.arg("flash") != "0" && web.arg("flash") != "1"))
    {
        web.send(400, "text/plain", "Invalid camera settings");
        return;
    }
    next.flash = web.arg("flash") == "1";
    if (!ready || xSemaphoreTake(cameraLock, pdMS_TO_TICKS(1000)) != pdTRUE)
    {
        web.send(503, "text/plain", "Camera busy or unavailable");
        return;
    }
    sensor_t *s = esp_camera_sensor_get();
    int error = 0;
    if (next.resolution != selectedSize)
        error |= s->set_framesize(s, sizes[next.resolution].size);
    if (next.quality != quality)
        error |= s->set_quality(s, next.quality);
    const bool changed = next.resolution != selectedSize || next.quality != quality ||
                         next.flash != flash || next.flashBrightness != flashBrightness;
    const bool saved = !error && (!changed || prefs.putBytes("capture", &next, sizeof(next)) == sizeof(next));
    if (!saved)
    {
        s->set_framesize(s, sizes[selectedSize].size);
        s->set_quality(s, quality);
    }
    else
    {
        selectedSize = next.resolution;
        quality = next.quality;
        setFlash(next.flash, next.flashBrightness);
        notifyLed(LED_SAVED);
    }
    xSemaphoreGive(cameraLock);
    web.send(saved ? 200 : 500, "text/plain", saved ? "Camera settings saved" : error ? "Sensor rejected settings"
                                                                                      : "Cannot save camera settings");
}
static void configureImage()
{
    if (!authorized(true))
        return;
    ImageSettings next = imageSettings;
    ManualExposure nextManual = manualExposure;
    if (!parseInt(web.arg("manual_exposure"), 0, 65535, nextManual.exposure) ||
        !parseInt(web.arg("manual_gain"), 0, 64, nextManual.gain)) {
        web.send(400, "text/plain", "Invalid manual exposure or gain");
        return;
    }
    int value = 0;
    const char *ranges[][3] = {
        {"brightness", "-3", "3"}, {"contrast", "-3", "3"}, {"saturation", "-4", "4"}, {"sharpness", "-3", "3"}, {"denoise", "0", "8"}, {"exposure", "-5", "5"}, {"gainceiling", "0", "511"}};
    for (size_t i = 0; i < 7; ++i)
    {
        if (!parseInt(web.arg(ranges[i][0]), atoi(ranges[i][1]), atoi(ranges[i][2]), value))
        {
            web.send(400, "text/plain", "Invalid image settings");
            return;
        }
        switch (i)
        {
        case 0:
            next.brightness = value;
            break;
        case 1:
            next.contrast = value;
            break;
        case 2:
            next.saturation = value;
            break;
        case 3:
            next.sharpness = value;
            break;
        case 4:
            next.denoise = value;
            break;
        case 5:
            next.exposure = value;
            break;
        default:
            next.gainCeiling = value;
            break;
        }
    }
    const char *flags[] = {"awb", "advanced_awb", "manual_awb", "aec", "night", "agc", "gma", "lenc", "hmirror", "vflip", "bpc", "wpc"};
    bool *flagTargets[] = {&next.awb, &next.advancedAwb, &next.manualAwb, &next.aec, &next.night, &next.agc, &next.gma,
                           &next.lenc, &next.hmirror, &next.vflip, &next.bpc, &next.wpc};
    for (size_t i = 0; i < 12; ++i)
    {
        String flag = web.arg(flags[i]);
        if (flag != "0" && flag != "1")
        {
            web.send(400, "text/plain", "Invalid image settings");
            return;
        }
        *flagTargets[i] = flag == "1";
    }
    if (next.manualAwb)
        next.awb = false;
    if (!ready || xSemaphoreTake(cameraLock, pdMS_TO_TICKS(1000)) != pdTRUE)
    {
        web.send(503, "text/plain", "Camera busy or unavailable");
        return;
    }
    imageSettings = next;
    manualExposure = nextManual;
    night = next.night;
    applyImageSettings(esp_camera_sensor_get());
    bool saved = imagePrefs.putBytes("settings", &imageSettings, sizeof(imageSettings)) == sizeof(imageSettings);
    saved &= imagePrefs.putInt("exposure", manualExposure.exposure) == sizeof(int);
    saved &= imagePrefs.putInt("gain", manualExposure.gain) == sizeof(int);
    if (saved)
        notifyLed(LED_SAVED);
    xSemaphoreGive(cameraLock);
    web.send(saved ? 200 : 500, "text/plain", saved ? "Image settings applied" : "Cannot save image settings");
}

static bool validText(const String &s, size_t max)
{
    if (s.length() > max)
        return false;
    for (size_t i = 0; i < s.length(); ++i)
        if (static_cast<unsigned char>(s[i]) < 32)
            return false;
    return true;
}

static void configureNetwork()
{
    if (!authorized(true))
        return;
    if (pending)
    {
        web.send(409, "text/plain", "Network change pending");
        return;
    }
    Network next = network;
    String ap = web.arg("ap_ssid"), apPass = web.arg("ap_password"), sta = web.arg("sta_ssid"), staPass = web.arg("sta_password");
    String webUser = web.arg("web_username"), webPass = web.arg("web_password");
    if (ap.isEmpty() || !validText(ap, 32) || !validText(sta, 32) || !validText(apPass, 63) ||
        (!apPass.isEmpty() && apPass.length() < 8) || !validText(staPass, 63) ||
        webUser.isEmpty() || !validText(webUser, 32) || (!webPass.isEmpty() && !validText(webPass, 63)))
    {
        web.send(400, "text/plain", "Invalid network or Web UI credentials");
        return;
    }
    ap.toCharArray(next.ap, sizeof(next.ap));
    if (!apPass.isEmpty())
        apPass.toCharArray(next.apPass, sizeof(next.apPass));
    if (sta != network.sta || web.arg("sta_open") == "on" || sta.isEmpty())
        next.staPass[0] = 0;
    sta.toCharArray(next.sta, sizeof(next.sta));
    if (web.arg("sta_open") != "on" && !staPass.isEmpty())
        staPass.toCharArray(next.staPass, sizeof(next.staPass));
    if (next.staPass[0] && strlen(next.staPass) < 8)
    {
        web.send(400, "text/plain", "Wi-Fi password: 8-63 bytes");
        return;
    }
    webUser.toCharArray(next.webUser, sizeof(next.webUser));
    if (!webPass.isEmpty())
        webPass.toCharArray(next.webPass, sizeof(next.webPass));
    if (prefs.putBytes("network", &next, sizeof(next)) != sizeof(next))
    {
        web.send(500, "text/plain", "Cannot save settings");
        return;
    }
    web.send(200, "text/plain; charset=utf-8", "Settings saved. Reconnect if the network changed. Sign in with your updated Web UI credentials.");
    notifyLed(LED_SAVED);
    pending = true;
    applyAt = millis() + 1000;
}

static void connectNetwork()
{
    notifyLed(LED_NOT_READY);
    WiFi.disconnect(false);
    WiFi.softAPdisconnect(false);
    const bool apReady = WiFi.softAP(network.ap, network.apPass, 1, false, 2);
    if (!apReady)
        Serial.println("AP start failed");
    notifyLed(ready && apReady ? LED_READY : LED_NOT_READY);
    if (network.sta[0])
        WiFi.begin(network.sta, network.staPass);
    WiFi.setSleep(false);
    Serial.printf("AP: %s | http://%s\n", network.ap, WiFi.softAPIP().toString().c_str());
}

static esp_err_t stream(httpd_req_t *request)
{
    if (!ready)
    {
        httpd_resp_set_status(request, "503 Service Unavailable");
        return httpd_resp_send(request, "Camera unavailable", HTTPD_RESP_USE_STRLEN);
    }
    const int socket = httpd_req_to_sockfd(request);
    const int noDelay = 1;
    if (setsockopt(socket, IPPROTO_TCP, TCP_NODELAY, &noDelay, sizeof(noDelay)) != 0)
        return ESP_FAIL;
    struct StreamActivity {
        StreamActivity() { streamActive.store(true, std::memory_order_relaxed); }
        ~StreamActivity() {
            streamActive.store(false, std::memory_order_relaxed);
            streamFpsTenths.store(0, std::memory_order_relaxed);
        }
    } activity;
    httpd_resp_set_type(request, "multipart/x-mixed-replace;boundary=frame");
    httpd_resp_set_hdr(request, "Cache-Control", "no-store");
    httpd_resp_set_hdr(request, "Access-Control-Allow-Origin", "*");
    bool firstFrame = true;
    uint32_t fpsWindowStart = millis();
    uint32_t fpsWindowFrames = 0;
    while (true)
    {
        if (xSemaphoreTake(cameraLock, pdMS_TO_TICKS(1000)) != pdTRUE)
            return ESP_FAIL;
        camera_fb_t *frame = esp_camera_fb_get();
        if (!frame)
        {
            xSemaphoreGive(cameraLock);
            return ESP_FAIL;
        }
        char header[100];
        // Prefix the next boundary with CRLF instead of sending a separate two-byte chunk.
        int length = snprintf(header, sizeof(header), "%s--frame\r\nContent-Type: image/jpeg\r\nContent-Length: %u\r\n\r\n",
                              firstFrame ? "" : "\r\n", static_cast<unsigned>(frame->len));
        esp_err_t result = httpd_resp_send_chunk(request, header, length);
        if (result == ESP_OK)
            result = httpd_resp_send_chunk(request, reinterpret_cast<const char *>(frame->buf), frame->len);
        firstFrame = false;
        esp_camera_fb_return(frame);
        xSemaphoreGive(cameraLock);
        if (result != ESP_OK)
            return result;
        fpsWindowFrames++;
        const uint32_t nowMs = millis();
        const uint32_t elapsed = nowMs - fpsWindowStart;
        if (elapsed >= 1000)
        {
            streamFpsTenths.store(static_cast<uint32_t>((fpsWindowFrames * 10000UL) / elapsed), std::memory_order_relaxed);
            fpsWindowFrames = 0;
            fpsWindowStart = nowMs;
        }
        taskYIELD();
    }
}

static void captureSnapshot()
{
    if (!ready)
    {
        web.sendHeader("Access-Control-Allow-Origin", "*");
        web.send(503, "text/plain", "Camera unavailable");
        return;
    }
    if (xSemaphoreTake(cameraLock, pdMS_TO_TICKS(1000)) != pdTRUE)
    {
        web.send(503, "text/plain", "Camera busy");
        return;
    }
    camera_fb_t *frame = esp_camera_fb_get();
    if (!frame)
    {
        xSemaphoreGive(cameraLock);
        web.send(500, "text/plain", "Capture failed");
        return;
    }
    web.sendHeader("Access-Control-Allow-Origin", "*");
    web.sendHeader("Cache-Control", "no-store");
    web.send_P(200, "image/jpeg", reinterpret_cast<const char *>(frame->buf), frame->len);
    esp_camera_fb_return(frame);
    xSemaphoreGive(cameraLock);
}

static void initCamera()
{
    camera_config_t c{};
    c.ledc_channel = LEDC_CHANNEL_0;
    c.ledc_timer = LEDC_TIMER_0;
    // AI Thinker pinout, matching esp32cam-demo.
    c.pin_d0 = 5;
    c.pin_d1 = 18;
    c.pin_d2 = 19;
    c.pin_d3 = 21;
    c.pin_d4 = 36;
    c.pin_d5 = 39;
    c.pin_d6 = 34;
    c.pin_d7 = 35;
    c.pin_xclk = 0;
    c.pin_pclk = 22;
    c.pin_vsync = 25;
    c.pin_href = 23;
    c.pin_sccb_sda = 26;
    c.pin_sccb_scl = 27;
    c.pin_pwdn = 32;
    c.pin_reset = -1;
    c.xclk_freq_hz = 20000000;
    c.pixel_format = PIXFORMAT_JPEG;
    c.frame_size = psram ? FRAMESIZE_UXGA : FRAMESIZE_QVGA;
    c.jpeg_quality = quality;
    c.fb_count = psram ? 3 : 1;
    c.fb_location = psram ? CAMERA_FB_IN_PSRAM : CAMERA_FB_IN_DRAM;
    c.grab_mode = psram ? CAMERA_GRAB_LATEST : CAMERA_GRAB_WHEN_EMPTY;
    esp_err_t error = esp_camera_init(&c);
    if (error == ESP_OK)
    {
        sensor_t *s = esp_camera_sensor_get();
        error = s->set_framesize(s, sizes[selectedSize].size);
        if (s->id.PID == OV3660_PID)
        {
            s->set_vflip(s, 1);
            s->set_saturation(s, -2);
        }
        applyImageSettings(s);
    }
    ready = error == ESP_OK;
    Serial.printf("Camera: %s (0x%x), PSRAM: %s\n", ready ? "ready" : "failed", error, psram ? "yes" : "no");
}

void setup()
{
    digitalWrite(READY_LED_PIN, HIGH);
    pinMode(READY_LED_PIN, OUTPUT);
    ledcSetup(READY_LED_CHANNEL, 5000, 8);
    ledcWrite(READY_LED_CHANNEL, 255);
    ledcAttachPin(READY_LED_PIN, READY_LED_CHANNEL);
    xTaskCreate(statusLedTask, "status-led", 2048, nullptr, 1, &ledTask);
    Serial.begin(115200);
    ledcSetup(FLASH_CHANNEL, 5000, 8);
    ledcAttachPin(FLASH_PIN, FLASH_CHANNEL);
    setFlash(false, flashBrightness);
    cameraLock = xSemaphoreCreateMutex();
    psram = psramFound();
    loadImageSettings();
    night = imageSettings.night;
    if (!prefs.begin("camera", false))
    {
        Serial.println("NVS unavailable");
        return;
    }
    CameraSettings capture{};
    if (prefs.getBytesLength("capture") == sizeof(capture) &&
        prefs.getBytes("capture", &capture, sizeof(capture)) == sizeof(capture) && validCameraSettings(capture))
    {
        selectedSize = psram || capture.resolution < 2 ? capture.resolution : 1;
        quality = capture.quality;
        flashBrightness = capture.flashBrightness;
        flash = capture.flash;
    }
    if (!psram && selectedSize > 1)
        selectedSize = 1;
    if (cameraLock)
        initCamera();
    setFlash(flash, flashBrightness);
    if (prefs.getBytesLength("network") != sizeof(network) || prefs.getBytes("network", &network, sizeof(network)) != sizeof(network) ||
        !memchr(network.ap, 0, sizeof(network.ap)) || !network.ap[0] ||
        !memchr(network.apPass, 0, sizeof(network.apPass)) || strlen(network.apPass) < 8 ||
        !memchr(network.sta, 0, sizeof(network.sta)) || !memchr(network.staPass, 0, sizeof(network.staPass)) ||
        !memchr(network.webUser, 0, sizeof(network.webUser)) || !network.webUser[0] ||
        !memchr(network.webPass, 0, sizeof(network.webPass)) || !network.webPass[0])
    {
        network = {};
        snprintf(network.ap, sizeof(network.ap), "%s-%06X", CAMERA_AP_PREFIX, static_cast<unsigned>(ESP.getEfuseMac() & 0xffffff));
        snprintf(network.apPass, sizeof(network.apPass), "%s", DEFAULT_AP_PASSWORD);
        snprintf(network.sta, sizeof(network.sta), "%s", WIFI_SSID);
        snprintf(network.staPass, sizeof(network.staPass), "%s", WIFI_PASSWORD);
        snprintf(network.webUser, sizeof(network.webUser), "%s", WEBUI_USERNAME);
        snprintf(network.webPass, sizeof(network.webPass), "%s", WEBUI_PASSWORD);
        if (prefs.putBytes("network", &network, sizeof(network)) != sizeof(network))
        {
            Serial.println("Cannot persist initial credentials");
            return;
        }
    }
    Serial.printf("Web UI username: %s\n", network.webUser);
    WiFi.persistent(false);
    WiFi.mode(WIFI_AP_STA);
    WiFi.setAutoReconnect(true);
    connectNetwork();
    const char *headers[] = {"Origin"};
    web.collectHeaders(headers, 1);
    web.on("/", HTTP_GET, []
           { if (authorized()) web.send_P(200, "text/html; charset=utf-8", WEB_UI); });
    web.on("/capture", HTTP_GET, captureSnapshot);
    web.on("/api/status", HTTP_GET, status);
    web.on("/api/camera", HTTP_POST, configureCamera);
    web.on("/api/image", HTTP_POST, configureImage);
    web.on("/api/network", HTTP_POST, configureNetwork);
    web.on("/api/reboot", HTTP_POST, []
           {
        if (!authorized(true)) return;
        web.send(200, "text/plain", "Rebooting...");
        rebootPending = true;
        rebootAt = millis() + 500; });
    web.begin();
    httpd_config_t config = HTTPD_DEFAULT_CONFIG();
    config.server_port = 81;
    config.ctrl_port = 32769;
    config.max_open_sockets = 2;
    config.lru_purge_enable = true;
    config.send_wait_timeout = 2;
    httpd_handle_t server = nullptr;
    esp_err_t error = httpd_start(&server, &config);
    if (error == ESP_OK)
    {
        httpd_uri_t endpoint{};
        endpoint.uri = "/stream";
        endpoint.method = HTTP_GET;
        endpoint.handler = stream;
        error = httpd_register_uri_handler(server, &endpoint);
    }
    if (error != ESP_OK)
        Serial.printf("MJPEG server failed: 0x%x\n", error);
}

void loop()
{
    web.handleClient();
    if (rebootPending && static_cast<int32_t>(millis() - rebootAt) >= 0)
        ESP.restart();
    if (pending && static_cast<int32_t>(millis() - applyAt) >= 0)
    {
        pending = false;
        if (prefs.getBytes("network", &network, sizeof(network)) == sizeof(network))
            connectNetwork();
        else
            Serial.println("Cannot read saved network settings");
    }
    static IPAddress previous;
    IPAddress current = WiFi.status() == WL_CONNECTED ? WiFi.localIP() : IPAddress();
    if (current != previous)
    {
        previous = current;
        Serial.printf("Wi-Fi IP: %s\n", current.toString().c_str());
    }
    delay(2);
}
#endif
