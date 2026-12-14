#include "protocol.h"
#include <Arduino.h>
#include <assert.h>
#include <sys/time.h>
#include <time.h>

const char *stringValue(const cJSON *object, const char *key)
{
  const cJSON *value = cJSON_GetObjectItemCaseSensitive(object, key);
  return cJSON_IsString(value) ? value->valuestring : nullptr;
}
bool uuid(const char *value)
{
  if (!value || strlen(value) != 36)
    return false;
  for (int i = 0; i < 36; ++i)
  {
    if (i == 8 || i == 13 || i == 18 || i == 23)
    {
      if (value[i] != '-')
        return false;
    }
    else if (!isxdigit(static_cast<unsigned char>(value[i])))
      return false;
  }
  return true;
}
int64_t nowMs()
{
  timeval tv;
  gettimeofday(&tv, nullptr);
  return int64_t(tv.tv_sec) * 1000 + tv.tv_usec / 1000;
}
int64_t parseExpiry(const char *text)
{
  if (!text || (strlen(text) != 24 && strlen(text) != 20))
    return 0;
  tm parsed = {};
  char *end = strptime(text, "%Y-%m-%dT%H:%M:%S", &parsed);
  if (!end)
    return 0;
  int ms = 0;
  if (*end == '.')
  {
    for (int i = 1; i <= 3; ++i)
    {
      if (end[i] < '0' || end[i] > '9')
        return 0;
      ms = ms * 10 + end[i] - '0';
    }
    end += 4;
  }
  if (strcmp(end, "Z"))
    return 0;
  time_t seconds = mktime(&parsed);
  tm normalized;
  gmtime_r(&seconds, &normalized);
  char roundtrip[21];
  strftime(roundtrip, sizeof(roundtrip), "%Y-%m-%dT%H:%M:%S", &normalized);
  if (strncmp(text, roundtrip, 19))
    return 0;
  return int64_t(seconds) * 1000 + ms;
}

void checkProtocolHelpers()
{
  assert(uuid("11111111-1111-4111-8111-111111111111"));
  assert(!uuid("ESP32-CTRL-01"));
  assert(parseExpiry("2026-10-22T15:30:10.123Z") == 1792683010123LL);
  assert(!parseExpiry("2026-02-30T15:30:10.000Z"));
  assert(!parseExpiry("2026-10-22T15:30:10.abcZ"));
}
