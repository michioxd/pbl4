#pragma once

#include <stdint.h>
#include <string.h>

constexpr int64_t MIN_VALID_UTC_MS = 1700000000000LL;

class ClockSync
{
public:
  void reset()
  {
    nonce[0] = '\0';
    interval = 0;
  }

  bool requestDue(uint32_t now) const { return uint32_t(now - sentAt) >= interval; }

  const char *startRequest(uint32_t now, const uint8_t (&random)[16])
  {
    constexpr char hex[] = "0123456789abcdef";
    for (size_t i = 0; i < sizeof(random); ++i)
    {
      nonce[i * 2] = hex[random[i] >> 4];
      nonce[i * 2 + 1] = hex[random[i] & 15];
    }
    sentAt = now;
    interval = REPLY_TIMEOUT_MS;
    return nonce;
  }

  int64_t estimate(const char *replyNonce, double utcMs, uint32_t receivedAt) const
  {
    const uint32_t roundTrip = receivedAt - sentAt;
    if (!nonce[0] || !replyNonce || strcmp(nonce, replyNonce) || roundTrip >= REPLY_TIMEOUT_MS ||
        !(utcMs >= MIN_VALID_UTC_MS && utcMs < 4102444800000LL)) // Before 2100.
      return 0;
    const auto epoch = static_cast<int64_t>(utcMs);
    return epoch == utcMs ? epoch + roundTrip / 2 : 0;
  }

  void synced(uint32_t now)
  {
    nonce[0] = '\0';
    sentAt = now;
    interval = 60000;
  }

private:
  static constexpr uint32_t REPLY_TIMEOUT_MS = 1500;
  uint32_t sentAt = 0, interval = 0;
  char nonce[33] = {};
};
