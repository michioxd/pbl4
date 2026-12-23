#pragma once

#include <IPAddress.h>

namespace networkConfig
{
    constexpr char ssid[] = "NORMIENEKO";
    constexpr char password[] = "876543211";
    constexpr bool useStaticIp = true;

    // Defaults match the relay example. Pick an unused address on your subnet.
    const IPAddress address(192, 168, 137, 234);
    const IPAddress gateway(192, 168, 137, 1);
    const IPAddress subnet(255, 255, 255, 0);
    const IPAddress dns(192, 168, 137, 1);
}
