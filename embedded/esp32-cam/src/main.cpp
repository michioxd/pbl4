#include <Arduino.h>
#include <WiFi.h>
#include <esp_http_server.h>
#include <esp_system.h>
#include <lwip/sockets.h>

#include <freertos/semphr.h>
#include <atomic>

#include "camera_config.h"
#if __has_include("local_config.h")
#include "local_config.h"
#else
#include "network_config.h"
#endif

extern const uint8_t errorJpegStart[] asm("_binary_cam_error_jpg_start");
extern const uint8_t errorJpegEnd[] asm("_binary_cam_error_jpg_end");

namespace
{
    constexpr uint16_t httpPort = 81;
    constexpr uint8_t statusLed = 33; // AI-Thinker red LED, active low.
    constexpr uint32_t cameraRetryMs = 3000, errorFrameIntervalMs = 1000;
    constexpr char streamResponse[] = "HTTP/1.1 200 OK\r\n"
                                      "Content-Type: multipart/x-mixed-replace; boundary=frame\r\n"
                                      "Cache-Control: no-store\r\nConnection: close\r\n\r\n";

    TaskHandle_t streamTask;
    TaskHandle_t recoveryTask;
    // Keep snapshots and streams concurrent; reinitialization must exclude both.
    SemaphoreHandle_t captureMutex, streamMutex;
    std::atomic<bool> streamActive{false};
    const char *sensorName = "unknown";
    uint16_t sensorPid;
    unsigned width;
    unsigned height;
    std::atomic<bool> cameraReady{false};
    bool httpReady;

    void updateStatusLed()
    {
        const bool on = cameraReady.load() && (WiFi.status() == WL_CONNECTED ? httpReady : (millis() / 500) % 2 == 0);
        digitalWrite(statusLed, on ? LOW : HIGH);
    }

    bool initCamera()
    {
        if (!psramFound())
        {
            Serial.println("Camera requires PSRAM");
            return false;
        }

        // AI-Thinker ESP32-CAM carrier, identical for both ribbon modules.
        camera_config_t config{};
        config.pin_pwdn = 32;
        config.pin_reset = -1;
        config.pin_xclk = 0;
        config.pin_sccb_sda = 26;
        config.pin_sccb_scl = 27;
        config.pin_d7 = 35;
        config.pin_d6 = 34;
        config.pin_d5 = 39;
        config.pin_d4 = 36;
        config.pin_d3 = 21;
        config.pin_d2 = 19;
        config.pin_d1 = 18;
        config.pin_d0 = 5;
        config.pin_vsync = 25;
        config.pin_href = 23;
        config.pin_pclk = 22;
        config.xclk_freq_hz = cameraConfig::xclkHz;
        config.ledc_timer = LEDC_TIMER_0;
        config.ledc_channel = LEDC_CHANNEL_0;
        config.pixel_format = PIXFORMAT_JPEG;
        config.frame_size = cameraConfig::frameSize;
        config.jpeg_quality = cameraConfig::jpegQuality;
        config.fb_count = 2;
        config.fb_location = CAMERA_FB_IN_PSRAM;
        config.grab_mode = CAMERA_GRAB_LATEST;
        config.jpeg_buffer_size = cameraConfig::jpegBufferBytes;

        const esp_err_t err = esp_camera_init(&config);
        if (err != ESP_OK)
        {
            Serial.printf("Camera init failed: %s (0x%x)\n", esp_err_to_name(err), unsigned(err));
            return false;
        }

        sensor_t *sensor = esp_camera_sensor_get();
        sensorPid = sensor->id.PID;
        const bool isOv3660 = sensorPid == OV3660_PID;
        if (!isOv3660 && sensorPid != OV2640_PID)
        {
            Serial.printf("Unsupported camera PID: 0x%04x\n", unsigned(sensorPid));
            esp_camera_deinit();
            return false;
        }
        sensorName = isOv3660 ? "OV3660" : "OV2640";
        const auto &profile = isOv3660 ? cameraConfig::ov3660 : cameraConfig::ov2640;
        int result = sensor->set_exposure_ctrl(sensor, 1);
        result |= sensor->set_gain_ctrl(sensor, 1);
        result |= sensor->set_whitebal(sensor, 1);
        result |= sensor->set_awb_gain(sensor, 1);
        result |= sensor->set_brightness(sensor, profile.brightness);
        result |= sensor->set_contrast(sensor, profile.contrast);
        result |= sensor->set_saturation(sensor, profile.saturation);
        result |= sensor->set_ae_level(sensor, profile.aeLevel);
        result |= sensor->set_hmirror(sensor, profile.hmirror);
        result |= sensor->set_vflip(sensor, profile.vflip);
        if (isOv3660)
        {
            result |= sensor->set_sharpness(sensor, cameraConfig::ov3660Sharpness);
            result |= sensor->set_aec2(sensor, cameraConfig::ov3660NightMode);
        }
        else
        {
            result |= sensor->set_gainceiling(sensor, cameraConfig::ov2640GainCeiling);
        }
        if (result != 0)
        {
            Serial.println("One or more camera image settings were rejected");
        }

        const auto &size = resolution[sensor->status.framesize];
        width = size.width;
        height = size.height;

        // SCCB detection does not prove that the parallel image bus works.
        camera_fb_t *frame = esp_camera_fb_get();
        if (!frame)
        {
            Serial.printf("Camera %s: first JPEG timed out; check ribbon, power, and XCLK\n", sensorName);
            esp_camera_deinit();
            return false;
        }
        esp_camera_fb_return(frame);
        Serial.printf("Camera: %s (PID 0x%04x), %ux%u JPEG\n", sensorName, unsigned(sensorPid), width, height);
        return true;
    }

    void recoverCamera(void *)
    {
        bool driverActive = false;
        for (;;)
        {
            xSemaphoreTake(captureMutex, portMAX_DELAY);
            xSemaphoreTake(streamMutex, portMAX_DELAY);
            if (driverActive)
                esp_camera_deinit();
            driverActive = initCamera();  // The driver pulses PWDN on each attempt.
            cameraReady.store(driverActive);
            xSemaphoreGive(streamMutex);
            xSemaphoreGive(captureMutex);
            if (driverActive)
                ulTaskNotifyTake(pdTRUE, portMAX_DELAY);
            else
                delay(cameraRetryMs);
        }
    }

    void frameTimedOut()
    {
        if (cameraReady.exchange(false))
        {
            Serial.println("Camera frame timed out; reinitializing");
            xTaskNotifyGive(recoveryTask);
        }
    }

    esp_err_t unavailable(httpd_req_t *req, const char *reason)
    {
        httpd_resp_set_status(req, "503 Service Unavailable");
        httpd_resp_set_type(req, "text/plain");
        return httpd_resp_sendstr(req, reason);
    }

    esp_err_t capture(httpd_req_t *req)
    {
        if (!cameraReady.load() || xSemaphoreTake(captureMutex, 0) != pdTRUE)
            return unavailable(req, "Camera frame unavailable\n");
        camera_fb_t *frame = cameraReady.load() ? esp_camera_fb_get() : nullptr;
        if (!frame)
        {
            frameTimedOut();
            xSemaphoreGive(captureMutex);
            return unavailable(req, "Camera frame unavailable\n");
        }
        httpd_resp_set_type(req, "image/jpeg");
        httpd_resp_set_hdr(req, "Cache-Control", "no-store");
        const esp_err_t err = httpd_resp_send(req, reinterpret_cast<const char *>(frame->buf), frame->len);
        esp_camera_fb_return(frame);
        xSemaphoreGive(captureMutex);
        return err;
    }

    esp_err_t status(httpd_req_t *req)
    {
        const bool locked = cameraReady.load() && xSemaphoreTake(captureMutex, 0) == pdTRUE;
        const bool ready = locked && cameraReady.load();
        char body[224];
        const int len = snprintf(body, sizeof(body),
                                 "camera_ready: %s\nsensor: %s\npid: 0x%04x\nresolution: %ux%u\nstream_clients: %u\n"
                                 "rssi: %d\nfree_heap: %u\nfree_psram: %u\n",
                                 ready ? "yes" : "no", ready ? sensorName : "unknown", ready ? unsigned(sensorPid) : 0,
                                 ready ? width : 0, ready ? height : 0,
                                 unsigned(streamActive.load()), WiFi.RSSI(), unsigned(ESP.getFreeHeap()), unsigned(ESP.getFreePsram()));
        if (locked)
            xSemaphoreGive(captureMutex);
        httpd_resp_set_type(req, "text/plain");
        return httpd_resp_send(req, body, len);
    }

    esp_err_t startStream(httpd_req_t *req)
    {
        if (streamActive.load())
            return unavailable(req, "Stream in use\n");

        // The HTTP server serializes handlers. The Arduino loop owns the active stream.
        httpd_req_t *stream;
        if (httpd_req_async_handler_begin(req, &stream) != ESP_OK)
        {
            return unavailable(req, "Cannot start stream\n");
        }
        streamActive.store(true);
        xTaskNotify(streamTask, reinterpret_cast<uintptr_t>(stream), eSetValueWithOverwrite);
        return ESP_OK;
    }

    bool sendFrame(int fd, bool started, const uint8_t *jpeg, size_t size)
    {
        char header[sizeof(streamResponse) + 80];
        const int len = snprintf(header, sizeof(header),
                                 "%s--frame\r\nContent-Type: image/jpeg\r\nContent-Length: %u\r\n\r\n",
                                 started ? "" : streamResponse, unsigned(size));
        char trailer[] = "\r\n";
        iovec parts[] = {{header, size_t(len)}, {const_cast<uint8_t *>(jpeg), size}, {trailer, 2}};
        msghdr message{};
        message.msg_iov = parts;
        message.msg_iovlen = 3;
        while (message.msg_iovlen)
        {
            const ssize_t sent = lwip_sendmsg(fd, &message, 0);
            if (sent <= 0)
                return false;
            // A send timeout can return a short write. Resume at the first unsent byte.
            size_t remaining = sent;
            while (message.msg_iovlen && remaining >= message.msg_iov->iov_len)
            {
                remaining -= message.msg_iov->iov_len;
                ++message.msg_iov;
                --message.msg_iovlen;
            }
            if (remaining)
            {
                auto &part = *message.msg_iov;
                part.iov_base = static_cast<uint8_t *>(part.iov_base) + remaining;
                part.iov_len -= remaining;
            }
        }
        return true;
    }

    void streamFrames(httpd_req_t *req)
    {
        const int fd = httpd_req_to_sockfd(req);
        const size_t errorJpegSize = reinterpret_cast<uintptr_t>(errorJpegEnd) - reinterpret_cast<uintptr_t>(errorJpegStart);
        bool wasLive = cameraReady.load();
        bool started = false;
        while (WiFi.status() == WL_CONNECTED)
        {
            bool live = false, sent = false;
            if (cameraReady.load() && xSemaphoreTake(streamMutex, 0) == pdTRUE)
            {
                if (cameraReady.load())
                {
                    if (camera_fb_t *frame = esp_camera_fb_get())
                    {
                        live = true;
                        sent = sendFrame(fd, started, frame->buf, frame->len);
                        esp_camera_fb_return(frame);
                    }
                    else
                        frameTimedOut();
                }
                xSemaphoreGive(streamMutex);
            }
            if (!live)
                sent = sendFrame(fd, started, errorJpegStart, errorJpegSize);
            if (live != wasLive)
            {
                updateStatusLed();
                wasLive = live;
            }
            if (!sent)
                break;
            started = true;
            if (!live)
                delay(errorFrameIntervalMs);
        }
        // Shut down while the async request still owns its fd; HTTPD closes it.
        shutdown(fd, SHUT_RDWR);
        httpd_req_async_handler_complete(req);
        streamActive.store(false);
    }

    bool startHttp()
    {
        httpd_config_t config = HTTPD_DEFAULT_CONFIG();
        config.server_port = httpPort;
        config.recv_wait_timeout = 4;
        config.send_wait_timeout = 4;
        config.lru_purge_enable = true;
        const httpd_uri_t routes[] = {
            {.uri = "/stream", .method = HTTP_GET, .handler = startStream, .user_ctx = nullptr},
            {.uri = "/capture", .method = HTTP_GET, .handler = capture, .user_ctx = nullptr},
            {.uri = "/status", .method = HTTP_GET, .handler = status, .user_ctx = nullptr},
        };
        httpd_handle_t server;
        if (httpd_start(&server, &config) != ESP_OK)
            return false;
        for (const auto &route : routes)
        {
            if (httpd_register_uri_handler(server, &route) != ESP_OK)
            {
                httpd_stop(server);
                return false;
            }
        }
        return true;
    }
}

void setup()
{
    Serial.begin(115200);
    if (esp_reset_reason() == ESP_RST_BROWNOUT)
        Serial.println("ESP32 reset: brownout");
    pinMode(statusLed, OUTPUT);
    digitalWrite(statusLed, HIGH);
    pinMode(4, OUTPUT);
    digitalWrite(4, LOW);
    captureMutex = xSemaphoreCreateMutex();
    streamMutex = xSemaphoreCreateMutex();
    // Camera interrupt allocation and cleanup must stay on the same core.
    if (!captureMutex || !streamMutex ||
        xTaskCreatePinnedToCore(recoverCamera, "camera", 6144, nullptr, 1, &recoveryTask, xPortGetCoreID()) != pdPASS)
        Serial.println("Cannot start camera recovery task");

    if (!networkConfig::ssid[0])
    {
        Serial.println("Set the Wi-Fi SSID in include/local_config.h or include/network_config.h");
        return;
    }
    WiFi.persistent(false);
    WiFi.mode(WIFI_STA);
    if (networkConfig::useStaticIp && !WiFi.config(networkConfig::address, networkConfig::gateway,
                                                   networkConfig::subnet, networkConfig::dns))
    {
        Serial.println("Cannot configure static IPv4");
        return;
    }
    WiFi.setSleep(false);
    WiFi.onEvent([](arduino_event_id_t, arduino_event_info_t info)
    {
        const auto reason = static_cast<wifi_err_reason_t>(info.wifi_sta_disconnected.reason);
        Serial.printf("Wi-Fi disconnected: %u (%s)\n", unsigned(reason), WiFi.STA.disconnectReasonName(reason));
    }, ARDUINO_EVENT_WIFI_STA_DISCONNECTED);
    WiFi.setAutoReconnect(true);
    Serial.printf("Connecting to Wi-Fi: %s (%s IPv4)\n", networkConfig::ssid,
                  networkConfig::useStaticIp ? "static" : "DHCP");
    WiFi.begin(networkConfig::ssid, networkConfig::password);
    while (WiFi.status() != WL_CONNECTED)
    {
        updateStatusLed();
        delay(250);
    }
    digitalWrite(statusLed, HIGH);

    streamTask = xTaskGetCurrentTaskHandle();
    if (!startHttp())
    {
        Serial.println("Cannot start HTTP camera server");
        return;
    }
    httpReady = true;
    updateStatusLed();
    Serial.print("MJPEG: http://");
    Serial.print(WiFi.localIP());
    Serial.printf(":%u/stream\n", unsigned(httpPort));
}

void loop()
{
    if (httpReady)
        updateStatusLed();
    uint32_t request;
    if (xTaskNotifyWait(0, 0, &request, httpReady ? pdMS_TO_TICKS(250) : portMAX_DELAY) == pdTRUE)
    {
        streamFrames(reinterpret_cast<httpd_req_t *>(request));
    }
}