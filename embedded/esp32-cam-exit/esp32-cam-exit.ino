/*
 * ============================================================================
 * HỆ THỐNG BÃI ĐỖ XE THÔNG MINH AI (PBL4-MIX)
 * FIRMWARE ARDUINO IDE — CAMERA #2: ESP32-CAM CỔNG RA (EXIT) — FPS CAO 25-30 FPS
 * ============================================================================
 * - Luồng MJPEG tốc độ cao : http://<IP_CAM_RA>:81/stream
 * - Ảnh chụp tức thời      : http://<IP_CAM_RA>/capture
 * - Trạng thái & FPS       : http://<IP_CAM_RA>/status
 * - Arduino IDE: Chọn Board "AI Thinker ESP32-CAM", Partition "Huge APP (3MB No OTA)"
 * ============================================================================
 */

#include "esp_camera.h"
#include <WiFi.h>
#include "esp_wifi.h"
#include "esp_timer.h"
#include "img_converters.h"
#include "Arduino.h"
#include "soc/soc.h"
#include "soc/rtc_cntl_reg.h"
#include "esp_http_server.h"
#include "lwip/sockets.h"
#include "lwip/tcp.h"

// ===================== CẤU HÌNH WIFI & IP =====================
const char* WIFI_SSID     = "TEN_WIFI_CUA_BAN";
const char* WIFI_PASSWORD = "MAT_KHAU_WIFI_CUA_BAN";

// Bật USE_STATIC_IP = 1 nếu muốn cố định IP 192.168.1.51 cho Camera Cổng Ra
#define USE_STATIC_IP 0
IPAddress STATIC_IP(192, 168, 1, 51);
IPAddress GATEWAY_IP(192, 168, 1, 1);
IPAddress SUBNET_MASK(255, 255, 255, 0);
IPAddress DNS_IP(8, 8, 8, 8);

#define CAMERA_ROLE "EXIT"
#define CAMERA_ID   "40000000-0000-0000-0000-000000000002"
#define LED_FLASH_PIN 4
#define CAM_DEFAULT_FRAMESIZE FRAMESIZE_QVGA  // 320x240 mặc định giống CameraWebServer Arduino IDE -> 30+ FPS ngay lập tức
#define CAM_DEFAULT_QUALITY   14              // 10-63 (12-16 cân bằng nét & tốc độ)

// Chân chuẩn của module AI-Thinker ESP32-CAM
#define PWDN_GPIO_NUM     32
#define RESET_GPIO_NUM    -1
#define XCLK_GPIO_NUM      0
#define SIOD_GPIO_NUM     26
#define SIOC_GPIO_NUM     27
#define Y9_GPIO_NUM       35
#define Y8_GPIO_NUM       34
#define Y7_GPIO_NUM       39
#define Y6_GPIO_NUM       36
#define Y5_GPIO_NUM       21
#define Y4_GPIO_NUM       19
#define Y3_GPIO_NUM       18
#define Y2_GPIO_NUM        5
#define VSYNC_GPIO_NUM    25
#define HREF_GPIO_NUM     23
#define PCLK_GPIO_NUM     22

#define PART_BOUNDARY "frame"
static const char* _STREAM_CONTENT_TYPE = "multipart/x-mixed-replace;boundary=" PART_BOUNDARY;
static const char* _STREAM_PART = "%s--" PART_BOUNDARY "\r\nContent-Type: image/jpeg\r\nContent-Length: %u\r\n\r\n";

httpd_handle_t control_httpd = NULL;
httpd_handle_t stream_httpd = NULL;
SemaphoreHandle_t camera_mutex = NULL;
volatile float current_fps = 0.0f;
volatile bool flash_enabled = false;

struct ResolutionItem {
  const char *name;
  framesize_t size;
};

static const ResolutionItem RESOLUTION_TABLE[] = {
  {"QQVGA", FRAMESIZE_QQVGA},
  {"HQVGA", FRAMESIZE_HQVGA},
  {"QVGA",  FRAMESIZE_QVGA},
  {"CIF",   FRAMESIZE_CIF},
  {"HVGA",  FRAMESIZE_HVGA},
  {"VGA",   FRAMESIZE_VGA},
  {"SVGA",  FRAMESIZE_SVGA},
  {"XGA",   FRAMESIZE_XGA},
  {"HD",    FRAMESIZE_HD},
  {"SXGA",  FRAMESIZE_SXGA},
  {"UXGA",  FRAMESIZE_UXGA},
};

static bool eqIgnoreCase(const char *a, const char *b) {
  while (*a && *b) {
    char ca = (*a >= 'a' && *a <= 'z') ? (*a - 'a' + 'A') : *a;
    char cb = (*b >= 'a' && *b <= 'z') ? (*b - 'a' + 'A') : *b;
    if (ca != cb) return false;
    a++;
    b++;
  }
  return *a == *b;
}

static bool parseFramesizeName(const char *name, framesize_t &out) {
  for (size_t i = 0; i < sizeof(RESOLUTION_TABLE) / sizeof(RESOLUTION_TABLE[0]); ++i) {
    if (eqIgnoreCase(name, RESOLUTION_TABLE[i].name)) {
      out = RESOLUTION_TABLE[i].size;
      return true;
    }
  }
  return false;
}

static const char* framesizeToName(framesize_t fs) {
  for (size_t i = 0; i < sizeof(RESOLUTION_TABLE) / sizeof(RESOLUTION_TABLE[0]); ++i) {
    if (RESOLUTION_TABLE[i].size == fs) return RESOLUTION_TABLE[i].name;
  }
  return "CUSTOM";
}

static const char _INDEX_HTML[] PROGMEM = R"HTML(<!doctype html>
<html lang="vi"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>ESP32-CAM Control</title>
<style>
body{font-family:system-ui,sans-serif;background:#111;color:#eee;max-width:540px;margin:16px auto;padding:0 12px}
img{width:100%;background:#000;border-radius:8px;display:block;margin-bottom:12px}
.row{display:flex;gap:8px;align-items:center;margin:8px 0;flex-wrap:wrap}
select,input[type=range],button{padding:6px;border-radius:6px;border:1px solid #444;background:#222;color:#eee}
label{min-width:130px;font-size:14px}
button{cursor:pointer}
</style>
<h3>ESP32-CAM Live Control (<span id="fps">0.0</span> FPS)</h3>
<img id="stream" alt="ESP32-CAM Stream">
<div class="row"><label>Độ phân giải</label><select id="res">
<option value="QQVGA">QQVGA (160x120) - Siêu nhanh</option>
<option value="HQVGA">HQVGA (240x176)</option>
<option value="QVGA">QVGA (320x240) - 30+ FPS</option>
<option value="CIF">CIF (400x296)</option>
<option value="HVGA">HVGA (480x320)</option>
<option value="VGA">VGA (640x480)</option>
<option value="SVGA">SVGA (800x600)</option>
<option value="XGA">XGA (1024x768)</option>
<option value="HD">HD (1280x720)</option>
<option value="SXGA">SXGA (1280x1024)</option>
<option value="UXGA">UXGA (1600x1200)</option>
</select></div>
<div class="row"><label>Quality (<span id="qv">14</span>)</label>
<input id="q" type="range" min="4" max="63" value="14"></div>
<div class="row">
<label><input id="vflip" type="checkbox"> V-Flip</label>
<label><input id="hmirror" type="checkbox"> H-Mirror</label>
<label><input id="flash" type="checkbox"> Flash</label>
</div>
<script>
const $=id=>document.getElementById(id);
$('stream').src=`http://${location.hostname}:81/stream`;
async function cmd(q){await fetch('/control?'+q);await sync();}
async function sync(){
  try{
    const s=await (await fetch('/status',{cache:'no-store'})).json();
    $('fps').textContent=Number(s.fps||0).toFixed(1);
    if(s.res)$('res').value=s.res;
    if(s.quality!=null){$('q').value=s.quality;$('qv').textContent=s.quality;}
    $('vflip').checked=!!s.vflip;$('hmirror').checked=!!s.hmirror;$('flash').checked=!!s.flash;
  }catch{}
}
$('res').onchange=()=>cmd('res='+encodeURIComponent($('res').value));
$('q').oninput=()=>$('qv').textContent=$('q').value;
$('q').onchange=()=>cmd('quality='+$('q').value);
$('vflip').onchange=()=>cmd('vflip='+(+$('vflip').checked));
$('hmirror').onchange=()=>cmd('hmirror='+(+$('hmirror').checked));
$('flash').onchange=()=>cmd('flash='+(+$('flash').checked));
sync();setInterval(sync,2000);
</script></html>)HTML";

static esp_err_t index_handler(httpd_req_t *req) {
  httpd_resp_set_type(req, "text/html; charset=utf-8");
  httpd_resp_set_hdr(req, "Cache-Control", "no-store");
  return httpd_resp_send(req, _INDEX_HTML, HTTPD_RESP_USE_STRLEN);
}

static esp_err_t capture_handler(httpd_req_t *req) {
  httpd_resp_set_hdr(req, "Access-Control-Allow-Origin", "*");
  httpd_resp_set_hdr(req, "Cache-Control", "no-store");
  if (xSemaphoreTake(camera_mutex, pdMS_TO_TICKS(1000)) != pdTRUE) {
    httpd_resp_send_503(req);
    return ESP_FAIL;
  }
  camera_fb_t *fb = esp_camera_fb_get();
  if (!fb) {
    xSemaphoreGive(camera_mutex);
    httpd_resp_send_500(req);
    return ESP_FAIL;
  }
  httpd_resp_set_type(req, "image/jpeg");
  esp_err_t res = httpd_resp_send(req, (const char *)fb->buf, fb->len);
  esp_camera_fb_return(fb);
  xSemaphoreGive(camera_mutex);
  return res;
}

static esp_err_t status_handler(httpd_req_t *req) {
  sensor_t *s = esp_camera_sensor_get();
  int cur_quality = s ? s->status.quality : CAM_DEFAULT_QUALITY;
  framesize_t cur_fs = s ? s->status.framesize : CAM_DEFAULT_FRAMESIZE;
  int cur_vflip = s ? s->status.vflip : 0;
  int cur_hmirror = s ? s->status.hmirror : 0;
  int cur_brightness = s ? s->status.brightness : 0;
  int cur_contrast = s ? s->status.contrast : 0;
  char json_buf[384];
  snprintf(
    json_buf,
    sizeof(json_buf),
    "{\"camera_role\":\"%s\",\"camera_id\":\"%s\",\"ip\":\"%s\",\"fps\":%.1f,\"rssi\":%d,\"quality\":%d,\"framesize\":%d,\"res\":\"%s\",\"vflip\":%d,\"hmirror\":%d,\"brightness\":%d,\"contrast\":%d,\"flash\":%d}",
    CAMERA_ROLE,
    CAMERA_ID,
    WiFi.localIP().toString().c_str(),
    current_fps,
    WiFi.RSSI(),
    cur_quality,
    (int)cur_fs,
    framesizeToName(cur_fs),
    cur_vflip,
    cur_hmirror,
    cur_brightness,
    cur_contrast,
    flash_enabled ? 1 : 0
  );
  httpd_resp_set_type(req, "application/json");
  httpd_resp_set_hdr(req, "Access-Control-Allow-Origin", "*");
  httpd_resp_set_hdr(req, "Cache-Control", "no-store");
  return httpd_resp_send(req, json_buf, HTTPD_RESP_USE_STRLEN);
}

static void applyControlVar(sensor_t *s, const char *name, int v) {
  if (eqIgnoreCase(name, "framesize")) {
    if (v < (int)FRAMESIZE_QQVGA) v = (int)FRAMESIZE_QQVGA;
    if (v > (int)FRAMESIZE_UXGA) v = (int)FRAMESIZE_UXGA;
    s->set_framesize(s, (framesize_t)v);
  } else if (eqIgnoreCase(name, "quality")) {
    if (v < 4) v = 4;
    if (v > 63) v = 63;
    s->set_quality(s, v);
  } else if (eqIgnoreCase(name, "brightness")) {
    if (v < -2) v = -2;
    if (v > 2) v = 2;
    s->set_brightness(s, v);
  } else if (eqIgnoreCase(name, "contrast")) {
    if (v < -2) v = -2;
    if (v > 2) v = 2;
    s->set_contrast(s, v);
  } else if (eqIgnoreCase(name, "vflip")) {
    s->set_vflip(s, v ? 1 : 0);
  } else if (eqIgnoreCase(name, "hmirror")) {
    s->set_hmirror(s, v ? 1 : 0);
  } else if (eqIgnoreCase(name, "flash") || eqIgnoreCase(name, "led_intensity")) {
    flash_enabled = (v > 0);
    digitalWrite(LED_FLASH_PIN, flash_enabled ? HIGH : LOW);
  }
}

static esp_err_t control_handler(httpd_req_t *req) {
  sensor_t *s = esp_camera_sensor_get();
  if (!s) {
    httpd_resp_send_500(req);
    return ESP_FAIL;
  }
  char query[256] = {0};
  char val[32] = {0};
  char var_name[32] = {0};

  if (xSemaphoreTake(camera_mutex, pdMS_TO_TICKS(1000)) != pdTRUE) {
    httpd_resp_send_503(req);
    return ESP_FAIL;
  }

  if (httpd_req_get_url_query_str(req, query, sizeof(query)) == ESP_OK) {
    if (httpd_query_key_value(query, "res", val, sizeof(val)) == ESP_OK) {
      framesize_t named_fs = CAM_DEFAULT_FRAMESIZE;
      if (parseFramesizeName(val, named_fs)) {
        s->set_framesize(s, named_fs);
      }
    }
    if (httpd_query_key_value(query, "framesize", val, sizeof(val)) == ESP_OK) {
      applyControlVar(s, "framesize", atoi(val));
    }
    if (httpd_query_key_value(query, "quality", val, sizeof(val)) == ESP_OK) {
      applyControlVar(s, "quality", atoi(val));
    }
    if (httpd_query_key_value(query, "brightness", val, sizeof(val)) == ESP_OK) {
      applyControlVar(s, "brightness", atoi(val));
    }
    if (httpd_query_key_value(query, "contrast", val, sizeof(val)) == ESP_OK) {
      applyControlVar(s, "contrast", atoi(val));
    }
    if (httpd_query_key_value(query, "vflip", val, sizeof(val)) == ESP_OK) {
      applyControlVar(s, "vflip", atoi(val));
    }
    if (httpd_query_key_value(query, "hmirror", val, sizeof(val)) == ESP_OK) {
      applyControlVar(s, "hmirror", atoi(val));
    }
    if (httpd_query_key_value(query, "flash", val, sizeof(val)) == ESP_OK) {
      applyControlVar(s, "flash", atoi(val));
    }
    if (httpd_query_key_value(query, "var", var_name, sizeof(var_name)) == ESP_OK &&
        httpd_query_key_value(query, "val", val, sizeof(val)) == ESP_OK) {
      applyControlVar(s, var_name, atoi(val));
    }
  }

  char json_buf[256];
  snprintf(
    json_buf,
    sizeof(json_buf),
    "{\"ok\":true,\"framesize\":%d,\"res\":\"%s\",\"quality\":%d,\"vflip\":%d,\"hmirror\":%d,\"brightness\":%d,\"contrast\":%d,\"flash\":%d,\"fps\":%.1f}",
    (int)s->status.framesize,
    framesizeToName(s->status.framesize),
    s->status.quality,
    s->status.vflip,
    s->status.hmirror,
    s->status.brightness,
    s->status.contrast,
    flash_enabled ? 1 : 0,
    current_fps
  );
  xSemaphoreGive(camera_mutex);

  httpd_resp_set_type(req, "application/json");
  httpd_resp_set_hdr(req, "Access-Control-Allow-Origin", "*");
  httpd_resp_set_hdr(req, "Cache-Control", "no-store");
  return httpd_resp_send(req, json_buf, HTTPD_RESP_USE_STRLEN);
}

static esp_err_t stream_handler(httpd_req_t *req) {
  const int sock = httpd_req_to_sockfd(req);
  const int no_delay = 1;
  setsockopt(sock, IPPROTO_TCP, TCP_NODELAY, &no_delay, sizeof(no_delay));

  esp_err_t res = httpd_resp_set_type(req, _STREAM_CONTENT_TYPE);
  if (res != ESP_OK) return res;
  httpd_resp_set_hdr(req, "Access-Control-Allow-Origin", "*");
  httpd_resp_set_hdr(req, "Cache-Control", "no-store, no-cache, must-revalidate, max-age=0");

  char part_buf[128];
  bool first_frame = true;
  int fail_frames = 0;
  uint32_t win_start = millis();
  uint32_t win_frames = 0;

  while (true) {
    if (xSemaphoreTake(camera_mutex, pdMS_TO_TICKS(1000)) != pdTRUE) {
      res = ESP_FAIL;
      break;
    }
    camera_fb_t *fb = esp_camera_fb_get();
    if (!fb) {
      xSemaphoreGive(camera_mutex);
      fail_frames++;
      if (fail_frames >= 15) {
        res = ESP_FAIL;
        break;
      }
      vTaskDelay(pdMS_TO_TICKS(5));
      continue;
    }
    fail_frames = 0;

    int hlen = snprintf(part_buf, sizeof(part_buf), _STREAM_PART, first_frame ? "" : "\r\n", (unsigned)fb->len);
    if (hlen <= 0 || hlen >= (int)sizeof(part_buf)) {
      esp_camera_fb_return(fb);
      xSemaphoreGive(camera_mutex);
      res = ESP_FAIL;
      break;
    }

    res = httpd_resp_send_chunk(req, part_buf, hlen);
    if (res == ESP_OK) {
      res = httpd_resp_send_chunk(req, (const char *)fb->buf, fb->len);
    }
    esp_camera_fb_return(fb);
    xSemaphoreGive(camera_mutex);
    first_frame = false;

    if (res != ESP_OK) break;

    win_frames++;
    uint32_t now_ms = millis();
    if (now_ms - win_start >= 1000) {
      current_fps = (win_frames * 1000.0f) / (float)(now_ms - win_start);
      win_frames = 0;
      win_start = now_ms;
    }
    vTaskDelay(1);
  }
  current_fps = 0.0f;
  return res;
}

void startCameraServers() {
  httpd_config_t ctrl_cfg = HTTPD_DEFAULT_CONFIG();
  ctrl_cfg.server_port = 80;
  ctrl_cfg.ctrl_port = 32768;
  ctrl_cfg.max_open_sockets = 4;
  ctrl_cfg.send_wait_timeout = 8;
  ctrl_cfg.task_priority = 6;

  httpd_uri_t index_uri   = { .uri = "/",        .method = HTTP_GET, .handler = index_handler,   .user_ctx = NULL };
  httpd_uri_t capture_uri = { .uri = "/capture", .method = HTTP_GET, .handler = capture_handler, .user_ctx = NULL };
  httpd_uri_t status_uri  = { .uri = "/status",  .method = HTTP_GET, .handler = status_handler,  .user_ctx = NULL };
  httpd_uri_t control_uri = { .uri = "/control", .method = HTTP_GET, .handler = control_handler, .user_ctx = NULL };
  if (httpd_start(&control_httpd, &ctrl_cfg) == ESP_OK) {
    httpd_register_uri_handler(control_httpd, &index_uri);
    httpd_register_uri_handler(control_httpd, &capture_uri);
    httpd_register_uri_handler(control_httpd, &status_uri);
    httpd_register_uri_handler(control_httpd, &control_uri);
  }

  httpd_config_t stream_cfg = HTTPD_DEFAULT_CONFIG();
  stream_cfg.server_port = 81;
  stream_cfg.ctrl_port = 32769;
  stream_cfg.max_open_sockets = 4;
  stream_cfg.lru_purge_enable = true;
  stream_cfg.send_wait_timeout = 8;
  stream_cfg.recv_wait_timeout = 5;
  stream_cfg.task_priority = 5;
  stream_cfg.stack_size = 8192;

  httpd_uri_t stream_uri = { .uri = "/stream", .method = HTTP_GET, .handler = stream_handler, .user_ctx = NULL };
  if (httpd_start(&stream_httpd, &stream_cfg) == ESP_OK) {
    httpd_register_uri_handler(stream_httpd, &stream_uri);
  }
}

void setup() {
  WRITE_PERI_REG(RTC_CNTL_BROWN_OUT_REG, 0);
  Serial.begin(115200);
  pinMode(LED_FLASH_PIN, OUTPUT);
  digitalWrite(LED_FLASH_PIN, LOW);
  camera_mutex = xSemaphoreCreateMutex();

  camera_config_t config = {};
  config.ledc_channel = LEDC_CHANNEL_0;
  config.ledc_timer = LEDC_TIMER_0;
  config.pin_d0 = Y2_GPIO_NUM;
  config.pin_d1 = Y3_GPIO_NUM;
  config.pin_d2 = Y4_GPIO_NUM;
  config.pin_d3 = Y5_GPIO_NUM;
  config.pin_d4 = Y6_GPIO_NUM;
  config.pin_d5 = Y7_GPIO_NUM;
  config.pin_d6 = Y8_GPIO_NUM;
  config.pin_d7 = Y9_GPIO_NUM;
  config.pin_xclk = XCLK_GPIO_NUM;
  config.pin_pclk = PCLK_GPIO_NUM;
  config.pin_vsync = VSYNC_GPIO_NUM;
  config.pin_href = HREF_GPIO_NUM;
  config.pin_sccb_sda = SIOD_GPIO_NUM;
  config.pin_sccb_scl = SIOC_GPIO_NUM;
  config.pin_pwdn = PWDN_GPIO_NUM;
  config.pin_reset = RESET_GPIO_NUM;
  config.xclk_freq_hz = 20000000;
  config.pixel_format = PIXFORMAT_JPEG;

  if (psramFound()) {
    config.frame_size = FRAMESIZE_UXGA; // Cấp phát buffer PSRAM tới UXGA để đổi mọi độ phân giải động giống CameraWebServer
    config.jpeg_quality = 12;
    config.fb_count = 2;
    config.fb_location = CAMERA_FB_IN_PSRAM;
    config.grab_mode = CAMERA_GRAB_LATEST;
  } else {
    config.frame_size = FRAMESIZE_SVGA;
    config.jpeg_quality = 14;
    config.fb_count = 1;
    config.fb_location = CAMERA_FB_IN_DRAM;
    config.grab_mode = CAMERA_GRAB_WHEN_EMPTY;
  }

  if (esp_camera_init(&config) != ESP_OK) {
    Serial.println("Loi khoi tao Camera!");
    return;
  }

  sensor_t *s = esp_camera_sensor_get();
  if (s) {
    if (s->id.PID == OV3660_PID) {
      s->set_vflip(s, 1);
      s->set_brightness(s, 1);
      s->set_saturation(s, -2);
    }
    s->set_framesize(s, CAM_DEFAULT_FRAMESIZE);
    s->set_quality(s, CAM_DEFAULT_QUALITY);
  }

  WiFi.mode(WIFI_STA);
#if USE_STATIC_IP
  WiFi.config(STATIC_IP, GATEWAY_IP, SUBNET_MASK, DNS_IP);
#endif
  WiFi.setSleep(false); // Tắt Power Save để chống lag MJPEG
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);

  Serial.print("Dang ket noi WiFi (ESP32-CAM EXIT)");
  while (WiFi.status() != WL_CONNECTED) {
    delay(400);
    Serial.print(".");
  }
  WiFi.setSleep(false);
  esp_wifi_set_ps(WIFI_PS_NONE);
  Serial.println("\nDa ket noi WiFi!");
  startCameraServers();
  Serial.printf("-> Web UI CỔNG RA : http://%s/\n", WiFi.localIP().toString().c_str());
  Serial.printf("-> Stream CỔNG RA : http://%s:81/stream\n", WiFi.localIP().toString().c_str());
  Serial.printf("-> Capture CỔNG RA: http://%s/capture\n", WiFi.localIP().toString().c_str());
}

void loop() {
  delay(10000);
}
