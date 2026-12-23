const production = (process.env.NODE_ENV ?? Bun.env.NODE_ENV) === "production";

function requiredInProduction(name: string, fallback?: string): string {
    const value = process.env[name] ?? Bun.env[name] ?? fallback;
    if (!value || (production && fallback && value === fallback)) {
        throw new Error(`Missing required configuration: ${name}`);
    }
    return value;
}

const sepayBankCode = (process.env.SEPAY_BANK_CODE ?? Bun.env.SEPAY_BANK_CODE)?.trim() || undefined;
const rawSepayPrefix = (process.env.SEPAY_TRANSFER_PREFIX ?? Bun.env.SEPAY_TRANSFER_PREFIX)?.trim();
const defaultSepayPrefix =
    sepayBankCode && ["VIETINBANK", "ICB"].includes(sepayBankCode.toUpperCase()) ? "SEVQR" : undefined;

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
    sepayApiToken: (process.env.SEPAY_API_TOKEN ?? Bun.env.SEPAY_API_TOKEN)?.trim() || undefined,
    sepayBankCode,
    sepayAccountNumber: (process.env.SEPAY_ACCOUNT_NUMBER ?? Bun.env.SEPAY_ACCOUNT_NUMBER)?.trim() || undefined,
    sepayAccountName: (process.env.SEPAY_ACCOUNT_NAME ?? Bun.env.SEPAY_ACCOUNT_NAME)?.trim() || undefined,
    sepayTransferPrefix: rawSepayPrefix || defaultSepayPrefix,
    sepayApiBaseUrl: (process.env.SEPAY_API_BASE_URL ?? Bun.env.SEPAY_API_BASE_URL ?? "https://userapi.sepay.vn/v2")
        .trim()
        .replace(/\/+$/, ""),
    sepayPollIntervalMs: Math.min(
        60_000,
        Math.max(1_000, Number(process.env.SEPAY_POLL_INTERVAL_MS ?? Bun.env.SEPAY_POLL_INTERVAL_MS ?? 2_500) || 2_500),
    ),
    port: Number(process.env.PORT ?? Bun.env.PORT ?? 3000),
    frontendOrigin: requiredInProduction("FRONTEND_ORIGIN", "http://localhost:5173"),
};

export const isSepayConfigured = () =>
    Boolean(config.sepayApiToken && config.sepayBankCode && config.sepayAccountNumber);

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
