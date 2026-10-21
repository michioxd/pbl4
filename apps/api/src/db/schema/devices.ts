import { pgTable, uuid, varchar, text, boolean, timestamp, pgEnum, jsonb } from "drizzle-orm/pg-core";
import { gates } from "./gates.ts";

export const deviceTypeEnum = pgEnum("device_type", [
    "RFID_READER",
    "BARRIER",
    "SENSOR",
    "DISPLAY",
    "CAMERA_CONTROLLER",
    "ESP32",
]);
export const deviceStatusEnum = pgEnum("device_status", ["ONLINE", "OFFLINE", "UNKNOWN", "MAINTENANCE"]);
export const commandStatusEnum = pgEnum("command_status", [
    "PENDING",
    "SENT",
    "ACKNOWLEDGED",
    "COMPLETED",
    "FAILED",
    "TIMEOUT",
]);

export const devices = pgTable("devices", {
    id: uuid("id").primaryKey().defaultRandom(),
    gateId: uuid("gate_id").references(() => gates.id, { onDelete: "set null" }),
    name: varchar("name", { length: 128 }).notNull(),
    type: deviceTypeEnum("type").notNull(),
    serialNumber: varchar("serial_number", { length: 128 }).unique(),
    firmwareVersion: varchar("firmware_version", { length: 64 }),
    capabilities: jsonb("capabilities").$type<string[]>().notNull().default([]),
    status: deviceStatusEnum("status").notNull().default("UNKNOWN"),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
    metadata: jsonb("metadata"),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const deviceCommands = pgTable("device_commands", {
    id: uuid("id").primaryKey().defaultRandom(),
    deviceId: uuid("device_id")
        .notNull()
        .references(() => devices.id, { onDelete: "cascade" }),
    command: varchar("command", { length: 128 }).notNull(),
    payload: jsonb("payload"),
    status: commandStatusEnum("status").notNull().default("PENDING"),
    requestedBy: uuid("requested_by"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    acknowledgedAt: timestamp("acknowledged_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    result: jsonb("result"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const deviceEvents = pgTable("device_events", {
    id: uuid("id").primaryKey().defaultRandom(),
    deviceId: uuid("device_id")
        .notNull()
        .references(() => devices.id, { onDelete: "cascade" }),
    eventType: varchar("event_type", { length: 64 }).notNull(),
    payload: jsonb("payload"),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
});
