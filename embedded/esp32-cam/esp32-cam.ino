/*
 * ============================================================================
 * HỆ THỐNG BÃI ĐỖ XE THÔNG MINH AI (PBL4-MIX)
 * FIRMWARE ARDUINO IDE — CAMERA #1: ESP32-CAM CỔNG VÀO (ENTRY) — FPS CAO 25-30 FPS
 * ============================================================================
 * - Luồng MJPEG tốc độ cao : http://<IP_CAM_VAO>:81/stream
 * - Ảnh chụp tức thời      : http://<IP_CAM_VAO>/capture
 * - Trạng thái & FPS       : http://<IP_CAM_VAO>/status
 * - Arduino IDE: Chọn Board "AI Thinker ESP32-CAM", Partition "Huge APP (3MB No OTA)"
 * ============================================================================
 */

#include "esp_camera.h"
#include <WiFi.h>
#include "esp_timer.h"
#include "img_converters.h"
#include "Arduino.h"
#include "fb_gfx.h"
#include "soc/soc.h"
#include "soc/rtc_cntl_reg.h"
#include "esp_http_server.h"
#include "lwip/sockets.h"
#include "lwip/tcp.h"

// ===================== CẤU HÌNH WIFI & IP =====================
const char* WIFI_SSID     = "TEN_WIFI_CUA_BAN";
const char* WIFI_PASSWORD = "MAT_KHAU_WIFI_CUA_BAN";

// Bật USE_STATIC_IP = 1 nếu muốn cố định IP 192.168.1.50 cho Camera Cổng Vào
#define USE_STATIC_IP 0
IPAddress STATIC_IP(192, 168, 1, 50);
IPAddress GATEWAY_IP(192, 168, 1, 1);
IPAddress SUBNET_MASK(255, 255, 255, 0);
IPAddress DNS_IP(8, 8, 8, 8);

#define CAMERA_ROLE "ENTRY"
#define CAMERA_ID   "40000000-0000-0000-0000-000000000001"
#define LED_FLASH_PIN 4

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

#define PART_BOUNDARY "123456789000000000000987654321"
static const char* _STREAM_CONTENT_TYPE = "multipart/x-mixed-replace;boundary=" PART_BOUNDARY;
static const char* _STREAM_PART = "%s--" PART_BOUNDARY "\r\nContent-Type: image/jpeg\r\nContent-Length: %u\r\n\r\n";

httpd_handle_t control_httpd = NULL;
httpd_handle_t stream_httpd = NULL;
SemaphoreHandle_t camera_mutex = NULL;
volatile float current_fps = 0.0f;

static esp_err_t capture_handler(httpd_req_t *req) {
  httpd_resp_set_hdr(req, "Access-Control-Allow-Origin", "*");
  httpd_resp_set_hdr(req, "Cache-Control", "no-store");
  if (xSemaphoreTake(camera_mutex, pdMS_TO_TICKS(1000)) != pdTRUE) {
    httpd_resp_send_500(req);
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
  char json_buf[256];
  snprintf(
    json_buf,
    sizeof(json_buf),
    "{\"camera_role\":\"%s\",\"camera_id\":\"%s\",\"ip\":\"%s\",\"fps\":%.1f,\"rssi\":%d}",
    CAMERA_ROLE,
    CAMERA_ID,
    WiFi.localIP().toString().c_str(),
    current_fps,
    WiFi.RSSI()
  );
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
  httpd_resp_set_hdr(req, "Cache-Control", "no-store");

  char part_buf[128];
  bool first_frame = true;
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
      res = ESP_FAIL;
      break;
    }
    int hlen = snprintf(part_buf, sizeof(part_buf), _STREAM_PART, first_frame ? "" : "\r\n", (unsigned)fb->len);
    res = httpd_resp_send_chunk(req, part_buf, hlen);
    if (res == ESP_OK) {
      res = httpd_resp_send_chunk(req, (const char *)fb->buf, fb->len);
    }
    first_frame = false;
    esp_camera_fb_return(fb);
    xSemaphoreGive(camera_mutex);

    if (res != ESP_OK) break;

    win_frames++;
    uint32_t now_ms = millis();
    if (now_ms - win_start >= 1000) {
      current_fps = (win_frames * 1000.0f) / (float)(now_ms - win_start);
      win_frames = 0;
      win_start = now_ms;
    }
    taskYIELD();
  }
  current_fps = 0.0f;
  return res;
}

void startCameraServers() {
  httpd_config_t ctrl_cfg = HTTPD_DEFAULT_CONFIG();
  ctrl_cfg.server_port = 80;
  ctrl_cfg.ctrl_port = 32768;
  ctrl_cfg.max_open_sockets = 4;

  httpd_uri_t capture_uri = { .uri = "/capture", .method = HTTP_GET, .handler = capture_handler, .user_ctx = NULL };
  httpd_uri_t status_uri  = { .uri = "/status",  .method = HTTP_GET, .handler = status_handler,  .user_ctx = NULL };
  if (httpd_start(&control_httpd, &ctrl_cfg) == ESP_OK) {
    httpd_register_uri_handler(control_httpd, &capture_uri);
    httpd_register_uri_handler(control_httpd, &status_uri);
  }

  httpd_config_t stream_cfg = HTTPD_DEFAULT_CONFIG();
  stream_cfg.server_port = 81;
  stream_cfg.ctrl_port = 32769;
  stream_cfg.max_open_sockets = 3;
  stream_cfg.lru_purge_enable = true;
  stream_cfg.send_wait_timeout = 2;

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

  camera_config_t config;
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
    config.frame_size = FRAMESIZE_VGA; // 640x480 cân bằng nét biển số & FPS ~25-30
    config.jpeg_quality = 10;
    config.fb_count = 3;
    config.fb_location = CAMERA_FB_IN_PSRAM;
    config.grab_mode = CAMERA_GRAB_LATEST;
  } else {
    config.frame_size = FRAMESIZE_QVGA;
    config.jpeg_quality = 12;
    config.fb_count = 1;
    config.fb_location = CAMERA_FB_IN_DRAM;
    config.grab_mode = CAMERA_GRAB_WHEN_EMPTY;
  }

  if (esp_camera_init(&config) != ESP_OK) {
    Serial.println("Loi khoi tao Camera!");
    return;
  }

  sensor_t *s = esp_camera_sensor_get();
  if (s && s->id.PID == OV3660_PID) {
    s->set_vflip(s, 1);
    s->set_saturation(s, -1);
  }

  WiFi.mode(WIFI_STA);
#if USE_STATIC_IP
  WiFi.config(STATIC_IP, GATEWAY_IP, SUBNET_MASK, DNS_IP);
#endif
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  WiFi.setSleep(false); // Tắt Power Save để chống lag MJPEG
  WiFi.setAutoReconnect(true);

  Serial.print("Dang ket noi WiFi (ESP32-CAM ENTRY)");
  while (WiFi.status() != WL_CONNECTED) {
    delay(400);
    Serial.print(".");
  }
  Serial.println("\nDa ket noi WiFi!");
  startCameraServers();
  Serial.printf("-> Stream CỔNG VÀO : http://%s:81/stream\n", WiFi.localIP().toString().c_str());
  Serial.printf("-> Capture CỔNG VÀO: http://%s/capture\n", WiFi.localIP().toString().c_str());
}

void loop() {
  delay(10000);
}
