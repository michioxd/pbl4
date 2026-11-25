#include "commands.h"
#include "barriers.h"
#include "board.h"
#include "display.h"
#include "mqtt-link.h"
#include "protocol.h"
#include <Preferences.h>

namespace
{
constexpr size_t CACHE_SIZE = 32;
struct Result
{
  char id[37] = {}, status[10] = {}, message[96] = {};
  int64_t expires = 0;
};
Result results[CACHE_SIZE];
Preferences preferences;
uint32_t beepSince = 0;
unsigned beepRemaining = 0, beepDuration = 0;
bool beepOn = false;
int beepCommand = -1;

bool remember()
{
  return preferences.putBytes("results", results, sizeof(results)) == sizeof(results);
}

bool numberOption(cJSON *payload, const char *key, unsigned fallback, unsigned maximum, unsigned &out)
{
  cJSON *value = cJSON_GetObjectItemCaseSensitive(payload, key);
  if (!value)
  {
    out = fallback;
    return true;
  }
  if (!cJSON_IsNumber(value) || value->valuedouble < 1 || value->valuedouble > maximum || value->valuedouble != value->valueint)
    return false;
  out = value->valueint;
  return true;
}
}

bool initCommandJournal()
{
  if (!preferences.begin("mqtt-protocol", false))
  {
    Serial.println("Cannot open command journal; MQTT disabled");
    return false;
  }
  if (preferences.getBytesLength("results") == sizeof(results))
    preferences.getBytes("results", results, sizeof(results));
  for (Result &r : results)
    if (!strcmp(r.status, "ACCEPTED"))
    {
      strlcpy(r.status, "ERROR", sizeof(r.status));
      strlcpy(r.message, "Reboot interrupted command; inspect hardware", sizeof(r.message));
    }
  if (!remember())
  {
    Serial.println("Cannot initialize command journal; MQTT disabled");
    return false;
  }
  return true;
}

void replayCommandResults()
{
  for (const Result &r : results)
    if (r.id[0])
      publishCommandAck(r.id, r.status, r.message);
}

void finish(int index, const char *status, const char *message)
{
  Result &r = results[index];
  strlcpy(r.status, status, sizeof(r.status));
  strlcpy(r.message, message, sizeof(r.message));
  if (!remember())
  {
    strlcpy(r.status, "ERROR", sizeof(r.status));
    strlcpy(r.message, "Cannot persist command result", sizeof(r.message));
  }
  publishCommandAck(r.id, r.status, r.message);
}

void handleCommand(const char *text, const char *deviceId)
{
  const char *end = nullptr;
  cJSON *json = cJSON_ParseWithOpts(text, &end, true);
  if (!json || !cJSON_IsObject(json))
  {
    cJSON_Delete(json);
    return;
  }
  const char *id = stringValue(json, "commandId"), *device = stringValue(json, "deviceId");
  if (!uuid(id) || !device || strcmp(device, deviceId))
  {
    cJSON_Delete(json);
    return;
  }
  for (const Result &r : results)
  {
    if (!strcmp(r.id, id))
    {
      publishCommandAck(r.id, r.status, r.message);
      cJSON_Delete(json);
      return;
    }
  }
  int index = -1;
  int64_t now = nowMs();
  for (size_t i = 0; i < CACHE_SIZE; ++i)
  {
    if (!results[i].id[0] || (results[i].expires < now && strcmp(results[i].status, "ACCEPTED")))
    {
      index = i;
      break;
    }
  }
  if (index < 0)
  {
    Result full;
    strlcpy(full.id, id, sizeof(full.id));
    strlcpy(full.status, "REJECTED", sizeof(full.status));
    strlcpy(full.message, "Command cache full; retry after expiry", sizeof(full.message));
    publishCommandAck(full.id, full.status, full.message);
    cJSON_Delete(json);
    return;
  }
  Result &r = results[index];
  r = Result{};
  strlcpy(r.id, id, sizeof(r.id));
  r.expires = parseExpiry(stringValue(json, "expiresAt"));
  const char *type = stringValue(json, "type");
  cJSON *payload = cJSON_GetObjectItemCaseSensitive(json, "payload");
  auto reject = [&](const char *message)
  { finish(index, "REJECTED", message); cJSON_Delete(json); };
  if (now < 1700000000000LL || !r.expires || r.expires <= now)
  {
    reject("Clock unsynchronized, invalid expiry, or expired command");
    return;
  }
  if (!type || !cJSON_IsObject(payload))
  {
    reject("Expected type and object payload");
    return;
  }
  if (!strcmp(type, "barrier.open") || !strcmp(type, "barrier.close") || !strcmp(type, "barrier.status"))
  {
    const char *gate = stringValue(payload, "barrier");
    bool query = !strcmp(type, "barrier.status");
    if ((!gate && (!query || cJSON_HasObjectItem(payload, "barrier"))) || (gate && strcmp(gate, "ENTRY") && strcmp(gate, "EXIT")))
    {
      reject("Invalid barrier");
      return;
    }
    if (query)
    {
      markDeviceStateDirty();
      finish(index, "COMPLETED", gate ? barrierStatus(!strcmp(gate, "EXIT")) : "State requested");
      cJSON_Delete(json);
      return;
    }

    const int lane = !strcmp(gate, "EXIT");
    if (!canMoveBarrier(lane))
    {
      reject("Barrier unavailable, busy, or unsafe");
      return;
    }
    const bool open = !strcmp(type, "barrier.open");
    if (atBarrierLimit(lane, open))
    {
      finish(index, "COMPLETED", "Already at requested limit");
      cJSON_Delete(json);
      return;
    }
    strlcpy(r.status, "ACCEPTED", sizeof(r.status));
    strlcpy(r.message, "Movement started", sizeof(r.message));
    if (!remember())
    {
      finish(index, "ERROR", "Cannot persist command before movement");
      cJSON_Delete(json);
      return;
    }

    if (const char *error = startBarrierMove(lane, open, index))
    {
      finish(index, "ERROR", error);
      cJSON_Delete(json);
      return;
    }
    publishCommandAck(r.id, r.status, r.message);
  }
  else if (!strcmp(type, "display.show_message"))
  {
    const char *line1 = stringValue(payload, "line1"), *line2 = stringValue(payload, "line2");
    unsigned duration;
    int target = displayTarget(payload);
    const cJSON *idleOption = cJSON_GetObjectItemCaseSensitive(payload, "idle");
    bool idle = cJSON_IsTrue(idleOption);
    if (!line1 || !line2 || target < 0 || (idleOption && !cJSON_IsBool(idleOption)) || !numberOption(payload, "durationMs", 5000, 60000, duration))
    {
      reject("Invalid display payload (barrier, idle, duration 1..60000)");
      return;
    }
    strlcpy(r.status, "ACCEPTED", sizeof(r.status));
    if (!remember())
    {
      finish(index, "ERROR", "Cannot persist display command");
      cJSON_Delete(json);
      return;
    }

    applyDisplayMessage(target, line1, line2, idle, duration);
    finish(index, "COMPLETED", "LCD updated");
  }
  else if (!strcmp(type, "buzzer.beep"))
  {
    unsigned count, duration;
    if (BUZZER_PIN < 0 || beepRemaining || !numberOption(payload, "count", 1, 10, count) || !numberOption(payload, "durationMs", 100, 2000, duration))
    {
      reject("Buzzer unavailable, busy, or invalid payload");
      return;
    }
    strlcpy(r.status, "ACCEPTED", sizeof(r.status));
    if (!remember())
    {
      finish(index, "ERROR", "Cannot persist buzzer command");
      cJSON_Delete(json);
      return;
    }
    beepRemaining = count * 2 - 1;
    beepCommand = index;
    beepDuration = duration;
    beepSince = millis();
    beepOn = true;
    digitalWrite(BUZZER_PIN, HIGH);
    finish(index, "ACCEPTED", "Buzzer started");
    // Completion is recorded by the non-blocking buzzer poll.
  }
  else if (!strcmp(type, "ping"))
  {
    // Liveness probe: answer immediately so the server can confirm this device is reachable.
    finish(index, "COMPLETED", "pong");
  }
  else
  {
    reject("Unsupported command");
    return;
  }
  cJSON_Delete(json);
}

void pollBuzzer()
{
  if (beepRemaining && uint32_t(millis() - beepSince) >= beepDuration)
  {
    beepSince = millis();
    --beepRemaining;
    beepOn = !beepOn;
    digitalWrite(BUZZER_PIN, beepOn ? HIGH : LOW);
    if (!beepRemaining)
    {
      finish(beepCommand, "COMPLETED", "Buzzer finished");
      beepCommand = -1;
    }
  }
}
