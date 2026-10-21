import { pgTable, uuid, varchar, text, boolean, timestamp, pgEnum } from "drizzle-orm/pg-core";
import { vehicleTypeEnum } from "./parking.ts";

export const vehicleStatusEnum = pgEnum("vehicle_status", ["ACTIVE", "INACTIVE", "BLACKLISTED"]);

export const vehicles = pgTable("vehicles", {
    id: uuid("id").primaryKey().defaultRandom(),
    licensePlate: varchar("license_plate", { length: 20 }).notNull().unique(),
    normalizedPlate: varchar("normalized_plate", { length: 20 }).notNull().unique(),
    vehicleType: vehicleTypeEnum("vehicle_type").notNull().default("CAR"),
    ownerName: varchar("owner_name", { length: 128 }),
    ownerPhone: varchar("owner_phone", { length: 20 }),
    ownerEmail: varchar("owner_email", { length: 128 }),
    notes: text("notes"),
    status: vehicleStatusEnum("status").notNull().default("ACTIVE"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const rfidTags = pgTable("rfid_tags", {
    id: uuid("id").primaryKey().defaultRandom(),
    vehicleId: uuid("vehicle_id")
        .notNull()
        .references(() => vehicles.id, { onDelete: "cascade" }),
    tagCode: varchar("tag_code", { length: 64 }).notNull().unique(),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
