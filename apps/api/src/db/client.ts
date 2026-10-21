import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema/index.ts";
import { databaseUrl } from "../config.ts";

const sql = postgres(databaseUrl(), { max: 10 });
export const db = drizzle(sql, { schema });
export type DB = typeof db;
