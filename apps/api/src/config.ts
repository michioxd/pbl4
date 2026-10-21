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

if (config.integrationMode !== "mock")
    throw new Error(
        "INTEGRATION_MODE currently supports only mock; implement a real adapter before enabling another mode",
    );
