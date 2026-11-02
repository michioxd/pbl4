import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

try {
    // Auto-load .env if running on Node >= 20.6
    (process as any).loadEnvFile?.();
} catch {}

const connectionString =
    (typeof Bun !== "undefined" ? Bun.env["DATABASE_URL"] : undefined) ??
    process.env["DATABASE_URL"] ??
    "postgresql://parking:CHANGE_ME@localhost:5432/parking";
if (!connectionString) {
    console.error("DATABASE_URL is not configured");
    process.exit(1);
}

const sql = postgres(connectionString, { max: 1 });
const db = drizzle(sql);

console.log("Running database migrations...");
await migrate(db, { migrationsFolder: "./drizzle" });
console.log("Database migrations completed.");
await sql.end();
