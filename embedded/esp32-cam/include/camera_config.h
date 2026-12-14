#pragma once

#include <esp_camera.h>

namespace cameraConfig
{
    constexpr framesize_t frameSize = FRAMESIZE_SVGA; // 800 x 600
    constexpr int jpegQuality = 24;                  // 0–63; lower means larger, higher-quality JPEGs
    constexpr size_t jpegBufferBytes = 256 * 1024;   // Per PSRAM buffer; 0 uses the driver default
    constexpr int xclkHz = 20000000;

    struct Profile
    {
        int brightness; // -2..2
        int contrast;   // -2..2
        int saturation; // -2..2
        int aeLevel;    // -2..2; auto-exposure target
        bool hmirror;
        bool vflip;
    };

    constexpr Profile ov2640{1, 0, 0, 1, false, false};
    constexpr Profile ov3660{1, 0, -1, 1, false, true};
    constexpr gainceiling_t ov2640GainCeiling = GAINCEILING_8X;
    constexpr int ov3660Sharpness = 1;      // -3..3; not supported by the OV2640 driver
    constexpr bool ov3660NightMode = false; // Longer exposure can blur moving plates
}
