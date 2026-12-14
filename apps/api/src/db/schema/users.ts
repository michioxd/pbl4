import { sql } from "drizzle-orm";
import { pgTable, uuid, varchar, text, boolean, integer, timestamp, pgEnum, check } from "drizzle-orm/pg-core";

export const roleEnum = pgEnum("role", ["ADMIN", "OPERATOR", "VIEWER", "CUSTOMER"]);

export const users = pgTable(
    "users",
    {
        id: uuid("id").primaryKey().defaultRandom(),
        username: varchar("username", { length: 64 }).notNull().unique(),
        passwordHash: text("password_hash").notNull(),
        fullName: varchar("full_name", { length: 128 }).notNull(),
        email: varchar("email", { length: 128 }).unique(),
        phone: varchar("phone", { length: 20 }),
        role: roleEnum("role").notNull().default("OPERATOR"),
        isActive: boolean("is_active").notNull().default(true),
        balanceVnd: integer("balance_vnd").notNull().default(0),
        createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
        updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    },
    (table) => [check("users_balance_non_negative", sql`${table.balanceVnd} >= 0`)],
);

export const sessions = pgTable("user_sessions", {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
        .notNull()
        .references(() => users.id, { onDelete: "cascade" }),
    token: text("token").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
