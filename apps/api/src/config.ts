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
    integrationMode: process.env.INTEGRATION_MODE ?? "mqtt",
    mqttPort: Number(process.env.MQTT_PORT ?? Bun.env.MQTT_PORT ?? 1883),
    mqttHost: process.env.MQTT_HOST ?? Bun.env.MQTT_HOST ?? "0.0.0.0",
    detectorUrl: process.env.DETECTOR_URL ?? Bun.env.DETECTOR_URL ?? "http://localhost:8000",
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

if (!["mock", "mqtt", "live"].includes(config.integrationMode))
    throw new Error("INTEGRATION_MODE must be one of: mqtt, live, mock");
