try {
    (process as any).loadEnvFile?.();
} catch {}

const production = process.env.NODE_ENV === "production";

const env = (name: string): string | undefined =>
    process.env[name] ?? (typeof Bun !== "undefined" ? Bun.env[name] : undefined);

function requiredInProduction(name: string, fallback?: string): string {
    const value = env(name) ?? (production ? undefined : fallback);
    if (!value) throw new Error(`${name} is required in production`);
    return value;
}

export function databaseUrl(): string {
    return requiredInProduction("DATABASE_URL", "postgresql://parking:CHANGE_ME@localhost:5432/parking");
}

export const config = {
    production,
    integrationMode: env("INTEGRATION_MODE") ?? "mock",
    mqttUrl: env("MQTT_URL") ?? "mqtt://127.0.0.1:1883",
    mqttUsername: env("MQTT_USERNAME"),
    mqttPassword: env("MQTT_PASSWORD"),
    mqttTopicPrefix: env("MQTT_TOPIC_PREFIX") ?? "pbl4",
    mqttPort: Number(env("MQTT_PORT") ?? 1883),
    mqttHost: env("MQTT_HOST") ?? "0.0.0.0",
    cameraMode: env("CAMERA_MODE") ?? "mock",
    cameraRelayUrl: env("CAMERA_RELAY_URL") ?? "http://127.0.0.1:8080",
    cameraRelayToken: env("CAMERA_RELAY_TOKEN"),
    detectorWsUrl: env("DETECTOR_WS_URL"),
    detectorUrl: env("DETECTOR_URL") ?? "http://localhost:8000",
    port: Number(env("PORT") ?? 3000),
    frontendOrigin: requiredInProduction("FRONTEND_ORIGIN", "http://localhost:5173"),
};

function validOrigin(value: string): boolean {
    try {
        const url = new URL(value);
        return url.origin === value && ["http:", "https:"].includes(url.protocol);
    } catch {
        return false;
    }
}

if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535)
    throw new Error("PORT must be an integer between 1 and 65535");

if (
    !validOrigin(config.frontendOrigin) ||
    (config.production && new URL(config.frontendOrigin).protocol !== "https:")
)
    throw new Error("FRONTEND_ORIGIN must be a valid origin; production requires HTTPS");

if (!["mock", "mqtt", "live"].includes(config.integrationMode))
    throw new Error("INTEGRATION_MODE must be either mock, mqtt, or live");

if (!["mock", "rust"].includes(config.cameraMode))
    throw new Error("CAMERA_MODE must be either mock or rust");

if (config.detectorWsUrl) {
    const url = new URL(config.detectorWsUrl);
    if (!["ws:", "wss:"].includes(url.protocol) || url.username || url.password)
        throw new Error("DETECTOR_WS_URL must be a ws:// or wss:// URL without credentials");
}
