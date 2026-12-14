import { sql } from "drizzle-orm";
import {
    pgTable,
    uuid,
    varchar,
    text,
    integer,
    boolean,
    timestamp,
    pgEnum,
    jsonb,
    check,
    uniqueIndex,
} from "drizzle-orm/pg-core";
import { vehicles } from "./vehicles.ts";
import { gates } from "./gates.ts";
import { parkingLots, parkingSpaces, pricingRules, vehicleTypeEnum } from "./parking.ts";
import { users } from "./users.ts";

export const sessionStatusEnum = pgEnum("session_status", [
    "PARKED",
    "AWAITING_PAYMENT",
    "PAID",
    "EXITING",
    "COMPLETED",
    "DISPUTED",
    "CANCELLED",
]);

export const walletTransactionTypeEnum = pgEnum("wallet_transaction_type", ["TOPUP", "CHARGE", "REFUND"]);
export const paymentStatusEnum = pgEnum("payment_status", ["PENDING", "PAID", "FAILED", "REFUNDED"]);
export const paymentMethodEnum = pgEnum("payment_method", ["CASH", "CARD", "TRANSFER", "SIMULATED", "WALLET"]);

export const parkingSessions = pgTable("parking_sessions", {
    id: uuid("id").primaryKey().defaultRandom(),
    lotId: uuid("lot_id")
        .notNull()
        .references(() => parkingLots.id),
    vehicleId: uuid("vehicle_id").references(() => vehicles.id, { onDelete: "set null" }), // null = visitor
    licensePlate: varchar("license_plate", { length: 20 }).notNull(),
    vehicleType: vehicleTypeEnum("vehicle_type").notNull().default("CAR"),
    entryGateId: uuid("entry_gate_id").references(() => gates.id, { onDelete: "set null" }),
    exitGateId: uuid("exit_gate_id").references(() => gates.id, { onDelete: "set null" }),
    spaceId: uuid("space_id").references(() => parkingSpaces.id, { onDelete: "set null" }),
    entryDetectionId: uuid("entry_detection_id"),
    exitDetectionId: uuid("exit_detection_id"),
    entryTime: timestamp("entry_time", { withTimezone: true }).notNull().defaultNow(),
    exitTime: timestamp("exit_time", { withTimezone: true }),
    status: sessionStatusEnum("status").notNull().default("PARKED"),
    // Fee snapshot - integer VND, taken at calculation time
    pricingRuleId: uuid("pricing_rule_id").references(() => pricingRules.id, { onDelete: "set null" }),
    pricingSnapshot: jsonb("pricing_snapshot"), // immutable snapshot of pricing rule at calc time
    calculatedFeeVnd: integer("calculated_fee_vnd"),
    finalFeeVnd: integer("final_fee_vnd"),
    notes: text("notes"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const payments = pgTable("payments", {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id")
        .notNull()
        .references(() => parkingSessions.id, { onDelete: "cascade" }),
    idempotencyKey: varchar("idempotency_key", { length: 128 }).unique(), // prevents duplicate payment
    amountVnd: integer("amount_vnd").notNull(),
    method: paymentMethodEnum("method").notNull().default("CASH"),
    status: paymentStatusEnum("status").notNull().default("PENDING"),
    providerRef: varchar("provider_ref", { length: 256 }),
    processedBy: uuid("processed_by").references(() => users.id, { onDelete: "set null" }),
    processedAt: timestamp("processed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const walletTransactions = pgTable(
    "wallet_transactions",
    {
        id: uuid("id").primaryKey().defaultRandom(),
        userId: uuid("user_id")
            .notNull()
            .references(() => users.id),
        type: walletTransactionTypeEnum("type").notNull(),
        amountVnd: integer("amount_vnd").notNull(),
        balanceAfterVnd: integer("balance_after_vnd").notNull(),
        sessionId: uuid("session_id").references(() => parkingSessions.id, { onDelete: "set null" }),
        providerRef: varchar("provider_ref", { length: 256 }),
        idempotencyKey: varchar("idempotency_key", { length: 128 }),
        createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    },
    (table) => [
        check("wallet_transactions_amount_positive", sql`${table.amountVnd} > 0`),
        check("wallet_transactions_balance_non_negative", sql`${table.balanceAfterVnd} >= 0`),
        uniqueIndex("wallet_transactions_user_idempotency").on(table.userId, table.idempotencyKey),
        // Last line of defence against charging one session twice.
        uniqueIndex("wallet_transactions_one_charge_per_session")
            .on(table.sessionId)
            .where(sql`${table.type} = 'CHARGE'`),
    ],
);
