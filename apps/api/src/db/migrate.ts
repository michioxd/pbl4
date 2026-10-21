import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

const connectionString = Bun.env["DATABASE_URL"] ?? process.env["DATABASE_URL"];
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
