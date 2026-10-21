import { sql } from "drizzle-orm";
import { pgTable, uuid, varchar, text, integer, boolean, timestamp, pgEnum, uniqueIndex } from "drizzle-orm/pg-core";

export const spaceStatusEnum = pgEnum("space_status", ["AVAILABLE", "OCCUPIED", "RESERVED", "MAINTENANCE"]);
export const vehicleTypeEnum = pgEnum("vehicle_type", ["CAR", "MOTORBIKE", "TRUCK", "BUS", "OTHER"]);

// Keep existing foreign keys and data; the database permits only one parking site.
export const parkingLots = pgTable(
    "parking_lots",
    {
        id: uuid("id").primaryKey().defaultRandom(),
        name: varchar("name", { length: 128 }).notNull(),
        address: text("address"),
        totalSpaces: integer("total_spaces").notNull().default(0),
        isActive: boolean("is_active").notNull().default(true),
        createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
        updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    },
    () => [uniqueIndex("parking_single_site").on(sql`(true)`)],
);

export const parkingZones = pgTable("parking_zones", {
    id: uuid("id").primaryKey().defaultRandom(),
    lotId: uuid("lot_id")
        .notNull()
        .references(() => parkingLots.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 64 }).notNull(),
    floor: integer("floor").notNull().default(1),
    totalSpaces: integer("total_spaces").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const parkingSpaces = pgTable("parking_spaces", {
    id: uuid("id").primaryKey().defaultRandom(),
    zoneId: uuid("zone_id")
        .notNull()
        .references(() => parkingZones.id, { onDelete: "cascade" }),
    code: varchar("code", { length: 32 }).notNull(),
    status: spaceStatusEnum("status").notNull().default("AVAILABLE"),
    vehicleType: vehicleTypeEnum("vehicle_type").notNull().default("CAR"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const pricingRules = pgTable("pricing_rules", {
    id: uuid("id").primaryKey().defaultRandom(),
    lotId: uuid("lot_id")
        .notNull()
        .references(() => parkingLots.id, { onDelete: "cascade" }),
    vehicleType: vehicleTypeEnum("vehicle_type").notNull().default("CAR"),
    name: varchar("name", { length: 128 }).notNull(),
    baseFeeVnd: integer("base_fee_vnd").notNull(), // first period fee in VND integer
    baseMinutes: integer("base_minutes").notNull().default(60),
    additionalFeeVnd: integer("additional_fee_vnd").notNull().default(0), // per additional period
    additionalMinutes: integer("additional_minutes").notNull().default(60),
    maxDailyFeeVnd: integer("max_daily_fee_vnd"), // null = no cap
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
