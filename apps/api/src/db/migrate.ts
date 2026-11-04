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

const sql = postgres(connectionString, { max: 1, connect_timeout: 5 });
const db = drizzle(sql);

for (let attempt = 1; attempt <= 20; attempt++) {
    try {
        await sql`SELECT 1`;
        break;
    } catch (err) {
        if (attempt === 20) {
            console.error("PostgreSQL is not reachable on port 5432 after 20 attempts:", err);
            await sql.end();
            process.exit(1);
        }
        await new Promise((resolve) => setTimeout(resolve, 1000));
    }
}

console.log("Running database migrations...");
await migrate(db, { migrationsFolder: "./drizzle" });
console.log("Database migrations completed.");
await sql.end();
