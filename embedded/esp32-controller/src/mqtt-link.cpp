#include "mqtt-link.h"
#include "barriers.h"
#include "board.h"
#include "clock-sync.h"
#include "commands.h"
#include "display.h"
#include "inputs.h"
#include "protocol.h"
#include <WiFi.h>
#include <esp_netif_sntp.h>
#include <mqtt_client.h>
#include <sys/time.h>

namespace
{
constexpr const char *FIRMWARE_VERSION = "3.0.0";
constexpr size_t MAX_COMMAND_BYTES = 2048;
esp_mqtt_client_handle_t mqtt = nullptr;
struct Incoming
{
  bool clockReply;
  char text[MAX_COMMAND_BYTES + 1];
};
QueueHandle_t incomingQueue;
EventGroupHandle_t connection;
bool mqttStarted = false, waitingForTlsClock = false, clockReady = false;
constexpr EventBits_t CONNECTED = BIT0, ANNOUNCE = BIT1, RESYNC = BIT2;
ClockSync clockSync;
char deviceId[37];
String baseTopic;
String commandTopic, clockResponseTopic;
bool stateDirty = true;
uint32_t lastStateAt = 0;

bool publish(const char *suffix, const char *payload, bool retained = false)
{
  if (!mqtt || !(xEventGroupGetBits(connection) & CONNECTED))
    return false;
  // Bound the native QoS 1 outbox rather than exhausting RAM during a broker outage.
  if (esp_mqtt_client_get_outbox_size(mqtt) > 32768)
  {
    Serial.println("MQTT outbox full");
    return false;
  }
  return esp_mqtt_client_enqueue(mqtt, (baseTopic + suffix).c_str(), payload, 0, 1, retained, true) >= 0;
}
bool publishJson(const char *suffix, cJSON *json, bool retained = false)
{
  char *text = cJSON_PrintUnformatted(json);
  bool ok = text && publish(suffix, text, retained);
  cJSON_free(text);
  cJSON_Delete(json);
  return ok;
}
cJSON *envelope()
{
  cJSON *json = cJSON_CreateObject();
  cJSON_AddStringToObject(json, "deviceId", deviceId);
  return json;
}

void registration()
{
  cJSON *json = envelope();
  cJSON_AddStringToObject(json, "firmwareVersion", FIRMWARE_VERSION);
  addSlots(json);
  cJSON_AddNumberToObject(json, "sensorCount", cJSON_GetArraySize(cJSON_GetObjectItem(json, "slots")));
  addBarriers(json, true);
  cJSON *readers = cJSON_AddArrayToObject(cJSON_AddObjectToObject(json, "rfid"), "readers");
  cJSON_AddItemToArray(readers, cJSON_CreateString(BARRIER_PINS[0].direction));
  cJSON_AddItemToArray(readers, cJSON_CreateString(BARRIER_PINS[1].direction));
  cJSON_AddStringToObject(cJSON_AddObjectToObject(json, "display"), "type", "LCD1602");
  if (!publishJson("registration", json, true))
    xEventGroupSetBits(connection, ANNOUNCE);
}
void state()
{
  cJSON *json = envelope();
  cJSON_AddBoolToObject(json, "online", true);
  cJSON_AddStringToObject(json, "firmwareVersion", FIRMWARE_VERSION);
  addSlots(json);
  addBarriers(json, false);
  stateDirty = !publishJson("state", json, true);
}

void handleClockReply(const char *text)
{
  cJSON *json = cJSON_ParseWithOpts(text, nullptr, true);
  const cJSON *epoch = cJSON_GetObjectItemCaseSensitive(json, "epochMs");
  const uint32_t tick = millis();
  const int64_t estimate = cJSON_IsNumber(epoch) ? clockSync.estimate(stringValue(json, "nonce"), epoch->valuedouble, tick) : 0;
  cJSON_Delete(json);
  if (!estimate)
    return;

  const int64_t delta = estimate - nowMs();
  // Bootstrap before admitting commands. Once ready, never step backwards.
  const bool stepClock = !clockReady || delta > 1000;
  const int64_t adjustment = stepClock ? estimate : delta;
  const timeval time{time_t(adjustment / 1000), suseconds_t(adjustment % 1000 * 1000)};
  if ((stepClock ? settimeofday(&time, nullptr) : adjtime(&time, nullptr)) != 0)
  {
    Serial.println("Cannot apply time from MQTT server");
    return;
  }
  if (!clockReady)
    Serial.println("Clock synchronized with MQTT server");
  clockReady = true;
  clockSync.synced(tick);
}

bool matchesTopic(const esp_mqtt_event_t &e, const String &topic)
{
  return e.topic_len == int(topic.length()) && !memcmp(e.topic, topic.c_str(), e.topic_len);
}

void mqttEvent(void *, esp_event_base_t, int32_t eventId, void *data)
{
  auto e = static_cast<esp_mqtt_event_handle_t>(data);
  if (eventId == MQTT_EVENT_CONNECTED)
  {
    const esp_mqtt_topic_t topics[] = {{commandTopic.c_str(), 1}, {clockResponseTopic.c_str(), 1}};
    if (esp_mqtt_client_subscribe_multiple(mqtt, topics, 2) < 0)
      Serial.println("Cannot subscribe to MQTT controller topics");
  }
  else if (eventId == MQTT_EVENT_SUBSCRIBED)
  {
    if (e->error_handle && e->error_handle->error_type == MQTT_ERROR_TYPE_SUBSCRIBE_FAILED)
      Serial.println("Broker rejected MQTT controller subscription; check topic permissions");
    else
      xEventGroupSetBits(connection, CONNECTED | ANNOUNCE | RESYNC);
  }
  else if (eventId == MQTT_EVENT_DISCONNECTED)
  {
    xEventGroupClearBits(connection, CONNECTED | ANNOUNCE | RESYNC);
  }
  else if (eventId == MQTT_EVENT_DATA)
  {
    // MQTT callbacks run on another task: only assemble and queue, never touch hardware.
    static Incoming incoming;
    static int received = 0, total = 0;
    if (!e->current_data_offset)
    {
      received = 0;
      total = 0;
      if (e->retain || e->total_data_len < 1 || e->total_data_len > int(MAX_COMMAND_BYTES))
        return;
      incoming.clockReply = matchesTopic(*e, clockResponseTopic);
      if (incoming.clockReply ? e->total_data_len > 128 : !matchesTopic(*e, commandTopic))
        return;
      total = e->total_data_len;
    }
    if (!total || e->current_data_offset != received || e->data_len < 0 || received + e->data_len > total)
    {
      total = 0;
      return;
    }
    if (memchr(e->data, '\0', e->data_len))
    {
      total = 0;
      return;
    }
    memcpy(incoming.text + received, e->data, e->data_len);
    received += e->data_len;
    if (received == total)
    {
      incoming.text[received] = '\0';
      if (xQueueSend(incomingQueue, &incoming, 0) != pdTRUE)
        Serial.println("MQTT input queue full");
      total = 0;
    }
  }
}

void startMqttClient()
{
  mqttStarted = mqtt && esp_mqtt_client_register_event(mqtt, MQTT_EVENT_ANY, mqttEvent, nullptr) == ESP_OK && esp_mqtt_client_start(mqtt) == ESP_OK;
  if (!mqttStarted)
    Serial.println("MQTT initialization failed");
}
}

void event(const char *type, cJSON *payload)
{
  // Do not publish events until their UTC timestamps are usable by the server.
  const int64_t occurredAt = nowMs();
  if (!clockReady || occurredAt < MIN_VALID_UTC_MS)
  {
    cJSON_Delete(payload);
    Serial.println("Event skipped: clock unsynchronized");
    return;
  }
  cJSON *json = envelope();
  char id[37];
  uint8_t bytes[16];
  esp_fill_random(bytes, sizeof(bytes));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  snprintf(id, sizeof(id), "%02x%02x%02x%02x-%02x%02x-%02x%02x-%02x%02x-%02x%02x%02x%02x%02x%02x",
           bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5], bytes[6], bytes[7], bytes[8], bytes[9], bytes[10], bytes[11], bytes[12], bytes[13], bytes[14], bytes[15]);
  cJSON_AddStringToObject(json, "eventId", id);
  cJSON_AddStringToObject(json, "type", type);
  time_t seconds = occurredAt / 1000;
  tm utc;
  gmtime_r(&seconds, &utc);
  char timestamp[25];
  strftime(timestamp, sizeof(timestamp), "%Y-%m-%dT%H:%M:%S", &utc);
  snprintf(timestamp + 19, sizeof(timestamp) - 19, ".%03uZ", unsigned(occurredAt % 1000));
  cJSON_AddStringToObject(json, "occurredAt", timestamp);
  cJSON_AddItemToObject(json, "payload", payload);
  if (!publishJson("events", json))
    Serial.println("Event not queued (offline/outbox full)");
}
void publishCommandAck(const char *id, const char *status, const char *message)
{
  cJSON *json = envelope();
  cJSON_AddStringToObject(json, "commandId", id);
  cJSON_AddStringToObject(json, "status", status);
  cJSON_AddStringToObject(json, "message", message);
  if (!publishJson("command-ack", json))
    Serial.println("ACK not queued; retry command to replay");
}

void initMqttLink()
{
  if (strlen(MQTT_DEVICE_ID))
  {
    if (!uuid(MQTT_DEVICE_ID))
    {
      Serial.println("Invalid configured device UUID; MQTT disabled");
      return;
    }
    strlcpy(deviceId, MQTT_DEVICE_ID, sizeof(deviceId));
  }
  else
  {
    uint64_t mac = ESP.getEfuseMac();
    snprintf(deviceId, sizeof(deviceId), "00000000-0000-4000-8000-%012llx", mac & 0xffffffffffffULL);
  }
  if (!uuid(deviceId))
  {
    Serial.println("Invalid device UUID; MQTT disabled");
    return;
  }
  Serial.printf("Device UUID: %s\n", deviceId);
  if (!initCommandJournal())
    return;
  incomingQueue = xQueueCreate(4, sizeof(Incoming));
  connection = xEventGroupCreate();
  if (!incomingQueue || !connection)
  {
    Serial.println("Cannot allocate MQTT queue");
    return;
  }
  baseTopic = String(MQTT_TOPIC_PREFIX) + "/device/" + deviceId + "/";
  commandTopic = baseTopic + "commands";
  clockResponseTopic = baseTopic + "time-response";
  static String willTopic = baseTopic + "availability";
  esp_mqtt_client_config_t config = {};
  config.broker.address.uri = MQTT_URL;
  config.credentials.client_id = deviceId;
  config.credentials.username = MQTT_USERNAME;
  config.credentials.authentication.password = MQTT_PASSWORD;
  config.session.last_will.topic = willTopic.c_str();
  config.session.last_will.msg = "offline";
  config.session.last_will.qos = 1;
  config.session.last_will.retain = 1;
  if (String(MQTT_URL).startsWith("mqtts://"))
  {
    if (!strlen(MQTT_CA_CERT))
    {
      Serial.println("TLS requires MQTT_CA_CERT; MQTT disabled");
      return;
    }
    config.broker.verification.certificate = MQTT_CA_CERT;
    waitingForTlsClock = true;
  }
  else if (!String(MQTT_URL).startsWith("mqtt://"))
  {
    Serial.println("Unsupported MQTT URL");
    return;
  }
  config.network.reconnect_timeout_ms = 5000;
  config.buffer.size = MAX_COMMAND_BYTES;
  config.task.stack_size = 6144;
  mqtt = esp_mqtt_client_init(&config);
  WiFi.onEvent([](WiFiEvent_t event, WiFiEventInfo_t info)
  {
    if (event == ARDUINO_EVENT_WIFI_STA_CONNECTED)
      Serial.println("WiFi: connected to access point, waiting for IP");
    else if (event == ARDUINO_EVENT_WIFI_STA_GOT_IP)
      Serial.printf("WiFi: connected, IP: %s\n", IPAddress(info.got_ip.ip_info.ip.addr).toString().c_str());
    else if (event == ARDUINO_EVENT_WIFI_STA_DISCONNECTED)
      Serial.printf("WiFi: disconnected (reason %u), reconnecting\n", info.wifi_sta_disconnected.reason);
  });
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  Serial.printf("WiFi: connecting to %s\n", WIFI_SSID);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  if (!waitingForTlsClock)
    startMqttClient();
}

bool mqttConnected()
{
  return connection && (xEventGroupGetBits(connection) & CONNECTED);
}

bool mqttHasStarted()
{
  return mqttStarted;
}

bool mqttClockReady() { return clockReady; }

bool mqttWaitingForTlsClock() { return waitingForTlsClock; }

void markDeviceStateDirty()
{
  stateDirty = true;
}

void pollMqttCommands()
{
  if (waitingForTlsClock)
  {
    static bool ntpStarted = false;
    if (nowMs() >= MIN_VALID_UTC_MS)
    {
      esp_netif_sntp_deinit();
      waitingForTlsClock = false;
      startMqttClient();
    }
    else if (WiFi.status() == WL_CONNECTED && !ntpStarted)
    {
      esp_sntp_config_t bootstrap = ESP_NETIF_SNTP_DEFAULT_CONFIG(MQTT_TLS_NTP_SERVER);
      bootstrap.wait_for_sync = false;
      ntpStarted = esp_netif_sntp_init(&bootstrap) == ESP_OK;
      if (!ntpStarted)
      {
        waitingForTlsClock = false;
        Serial.println("Cannot initialize NTP for MQTT TLS");
      }
    }
    else if (WiFi.status() != WL_CONNECTED && ntpStarted)
    {
      esp_netif_sntp_deinit();
      ntpStarted = false;
    }
  }
  if (connection && (xEventGroupClearBits(connection, RESYNC) & RESYNC))
    clockSync.reset();

  static Incoming incoming;
  if (incomingQueue && xQueueReceive(incomingQueue, &incoming, 0) == pdTRUE && mqttConnected())
  {
    if (incoming.clockReply)
      handleClockReply(incoming.text);
    else
      handleCommand(incoming.text, deviceId);
  }

  if (!mqttConnected())
    return;
  const uint32_t tick = millis();
  if (clockSync.requestDue(tick))
  {
    uint8_t random[16];
    esp_fill_random(random, sizeof(random));
    publish("time-request", clockSync.startRequest(tick, random));
  }
  if (clockReady && (xEventGroupClearBits(connection, ANNOUNCE) & ANNOUNCE))
  {
    resetDisplays();
    if (!publish("availability", "online", true))
      xEventGroupSetBits(connection, ANNOUNCE);
    registration();
    stateDirty = true;
    replayCommandResults();
  }
}

void pollMqttState()
{
  if (clockReady && mqttConnected() && (stateDirty || uint32_t(millis() - lastStateAt) >= 10000))
  {
    lastStateAt = millis();
    state();
  }
}
