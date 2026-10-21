import { pgTable, uuid, varchar, text, boolean, timestamp, pgEnum, jsonb } from "drizzle-orm/pg-core";
import { parkingLots } from "./parking.ts";

export const gateTypeEnum = pgEnum("gate_type", ["ENTRY", "EXIT", "BOTH"]);
export const gateStatusEnum = pgEnum("gate_status", ["OPEN", "CLOSED", "MAINTENANCE"]);

export const gates = pgTable("gates", {
    id: uuid("id").primaryKey().defaultRandom(),
    lotId: uuid("lot_id")
        .notNull()
        .references(() => parkingLots.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 64 }).notNull(),
    type: gateTypeEnum("type").notNull().default("BOTH"),
    status: gateStatusEnum("status").notNull().default("CLOSED"),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const cameras = pgTable("cameras", {
    id: uuid("id").primaryKey().defaultRandom(),
    gateId: uuid("gate_id").references(() => gates.id, { onDelete: "set null" }),
    name: varchar("name", { length: 64 }).notNull(),
    providerCameraId: varchar("provider_camera_id", { length: 128 }),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const plateDetections = pgTable("plate_detections", {
    id: uuid("id").primaryKey().defaultRandom(),
    verified: boolean("verified"),
    verifiedBy: uuid("verified_by"),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    verificationReason: text("verification_reason"),
    externalEventId: varchar("external_event_id", { length: 128 }).unique(), // idempotency key
    cameraId: uuid("camera_id").references(() => cameras.id, { onDelete: "set null" }),
    gateId: uuid("gate_id").references(() => gates.id, { onDelete: "set null" }),
    plateNumber: varchar("plate_number", { length: 20 }),
    confidence: text("confidence"), // stored as text to avoid float issues
    boundingBox: jsonb("bounding_box"),
    snapshotUrl: text("snapshot_url"),
    capturedAt: timestamp("captured_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
