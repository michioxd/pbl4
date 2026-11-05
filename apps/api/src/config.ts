const production = (process.env.NODE_ENV ?? Bun.env.NODE_ENV) === "production";

function requiredInProduction(name: string, fallback?: string): string {
    const value = process.env[name] ?? Bun.env[name] ?? fallback;
    if (!value || (production && fallback && value === fallback)) {
        throw new Error(`Missing required configuration: ${name}`);
    }
    return value;
}

export const config = {
    production,
    integrationMode: process.env.INTEGRATION_MODE ?? "mock",
    mqttUrl: process.env.MQTT_URL ?? Bun.env.MQTT_URL ?? "mqtt://127.0.0.1:1883",
    mqttUsername: process.env.MQTT_USERNAME ?? Bun.env.MQTT_USERNAME,
    mqttPassword: process.env.MQTT_PASSWORD ?? Bun.env.MQTT_PASSWORD,
    mqttTopicPrefix: process.env.MQTT_TOPIC_PREFIX ?? Bun.env.MQTT_TOPIC_PREFIX ?? "pbl4",
    deviceHeartbeatMs: Number(process.env.DEVICE_HEARTBEAT_MS ?? Bun.env.DEVICE_HEARTBEAT_MS ?? 15_000),
    cameraMode: process.env.CAMERA_MODE ?? Bun.env.CAMERA_MODE ?? "mock",
    cameraRelayUrl: process.env.CAMERA_RELAY_URL ?? Bun.env.CAMERA_RELAY_URL ?? "http://127.0.0.1:8080",
    cameraRelayToken: process.env.CAMERA_RELAY_TOKEN ?? Bun.env.CAMERA_RELAY_TOKEN,
    detectorWsUrl: process.env.DETECTOR_WS_URL ?? Bun.env.DETECTOR_WS_URL,
    port: Number(process.env.PORT ?? Bun.env.PORT ?? 3000),
    frontendOrigin: requiredInProduction("FRONTEND_ORIGIN", "http://localhost:5173"),
};

if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535) {
    throw new Error("PORT must be an integer between 1 and 65535");
}

export function databaseUrl(): string {
    const value = requiredInProduction("DATABASE_URL");
    const url = new URL(value);
    if (!["postgres:", "postgresql:"].includes(url.protocol))
        throw new Error("DATABASE_URL must use the postgres or postgresql scheme");
    return value;
}

const origin = new URL(config.frontendOrigin);
if (
    !["http:", "https:"].includes(origin.protocol) ||
    origin.origin !== config.frontendOrigin ||
    (production && origin.protocol !== "https:")
)
    throw new Error("FRONTEND_ORIGIN must be a valid origin; production requires HTTPS");

if (!["mock", "mqtt"].includes(config.integrationMode)) throw new Error("INTEGRATION_MODE must be either mock or mqtt");

if (!["mock", "rust"].includes(config.cameraMode)) throw new Error("CAMERA_MODE must be either mock or rust");

if (config.detectorWsUrl) {
    const url = new URL(config.detectorWsUrl);
    if (!["ws:", "wss:"].includes(url.protocol) || url.username || url.password)
        throw new Error("DETECTOR_WS_URL must be a ws:// or wss:// URL without credentials");
}
