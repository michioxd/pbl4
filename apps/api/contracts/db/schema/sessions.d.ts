export declare const sessionStatusEnum: import("drizzle-orm/pg-core").PgEnum<
    ["PARKED", "AWAITING_PAYMENT", "PAID", "EXITING", "COMPLETED", "DISPUTED", "CANCELLED"]
>;
export declare const walletTransactionTypeEnum: import("drizzle-orm/pg-core").PgEnum<["TOPUP", "CHARGE", "REFUND"]>;
export declare const paymentStatusEnum: import("drizzle-orm/pg-core").PgEnum<["PENDING", "PAID", "FAILED", "REFUNDED"]>;
export declare const paymentMethodEnum: import("drizzle-orm/pg-core").PgEnum<
    ["CASH", "CARD", "TRANSFER", "SIMULATED", "WALLET"]
>;
export declare const parkingSessions: import("drizzle-orm/pg-core").PgTableWithColumns<{
    name: "parking_sessions";
    schema: undefined;
    columns: {
        id: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "id";
                tableName: "parking_sessions";
                dataType: "string";
                columnType: "PgUUID";
                data: string;
                driverParam: string;
                notNull: true;
                hasDefault: true;
                isPrimaryKey: true;
                isAutoincrement: false;
                hasRuntimeDefault: false;
                enumValues: undefined;
                baseColumn: never;
                identity: undefined;
                generated: undefined;
            },
            {},
            {}
        >;
        lotId: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "lot_id";
                tableName: "parking_sessions";
                dataType: "string";
                columnType: "PgUUID";
                data: string;
                driverParam: string;
                notNull: true;
                hasDefault: false;
                isPrimaryKey: false;
                isAutoincrement: false;
                hasRuntimeDefault: false;
                enumValues: undefined;
                baseColumn: never;
                identity: undefined;
                generated: undefined;
            },
            {},
            {}
        >;
        vehicleId: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "vehicle_id";
                tableName: "parking_sessions";
                dataType: "string";
                columnType: "PgUUID";
                data: string;
                driverParam: string;
                notNull: false;
                hasDefault: false;
                isPrimaryKey: false;
                isAutoincrement: false;
                hasRuntimeDefault: false;
                enumValues: undefined;
                baseColumn: never;
                identity: undefined;
                generated: undefined;
            },
            {},
            {}
        >;
        licensePlate: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "license_plate";
                tableName: "parking_sessions";
                dataType: "string";
                columnType: "PgVarchar";
                data: string;
                driverParam: string;
                notNull: true;
                hasDefault: false;
                isPrimaryKey: false;
                isAutoincrement: false;
                hasRuntimeDefault: false;
                enumValues: [string, ...string[]];
                baseColumn: never;
                identity: undefined;
                generated: undefined;
            },
            {},
            {
                length: 20;
            }
        >;
        vehicleType: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "vehicle_type";
                tableName: "parking_sessions";
                dataType: "string";
                columnType: "PgEnumColumn";
                data: "CAR" | "MOTORBIKE" | "TRUCK" | "BUS" | "OTHER";
                driverParam: string;
                notNull: true;
                hasDefault: true;
                isPrimaryKey: false;
                isAutoincrement: false;
                hasRuntimeDefault: false;
                enumValues: ["CAR", "MOTORBIKE", "TRUCK", "BUS", "OTHER"];
                baseColumn: never;
                identity: undefined;
                generated: undefined;
            },
            {},
            {}
        >;
        entryGateId: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "entry_gate_id";
                tableName: "parking_sessions";
                dataType: "string";
                columnType: "PgUUID";
                data: string;
                driverParam: string;
                notNull: false;
                hasDefault: false;
                isPrimaryKey: false;
                isAutoincrement: false;
                hasRuntimeDefault: false;
                enumValues: undefined;
                baseColumn: never;
                identity: undefined;
                generated: undefined;
            },
            {},
            {}
        >;
        exitGateId: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "exit_gate_id";
                tableName: "parking_sessions";
                dataType: "string";
                columnType: "PgUUID";
                data: string;
                driverParam: string;
                notNull: false;
                hasDefault: false;
                isPrimaryKey: false;
                isAutoincrement: false;
                hasRuntimeDefault: false;
                enumValues: undefined;
                baseColumn: never;
                identity: undefined;
                generated: undefined;
            },
            {},
            {}
        >;
        spaceId: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "space_id";
                tableName: "parking_sessions";
                dataType: "string";
                columnType: "PgUUID";
                data: string;
                driverParam: string;
                notNull: false;
                hasDefault: false;
                isPrimaryKey: false;
                isAutoincrement: false;
                hasRuntimeDefault: false;
                enumValues: undefined;
                baseColumn: never;
                identity: undefined;
                generated: undefined;
            },
            {},
            {}
        >;
        entryDetectionId: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "entry_detection_id";
                tableName: "parking_sessions";
                dataType: "string";
                columnType: "PgUUID";
                data: string;
                driverParam: string;
                notNull: false;
                hasDefault: false;
                isPrimaryKey: false;
                isAutoincrement: false;
                hasRuntimeDefault: false;
                enumValues: undefined;
                baseColumn: never;
                identity: undefined;
                generated: undefined;
            },
            {},
            {}
        >;
        exitDetectionId: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "exit_detection_id";
                tableName: "parking_sessions";
                dataType: "string";
                columnType: "PgUUID";
                data: string;
                driverParam: string;
                notNull: false;
                hasDefault: false;
                isPrimaryKey: false;
                isAutoincrement: false;
                hasRuntimeDefault: false;
                enumValues: undefined;
                baseColumn: never;
                identity: undefined;
                generated: undefined;
            },
            {},
            {}
        >;
        entryTime: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "entry_time";
                tableName: "parking_sessions";
                dataType: "date";
                columnType: "PgTimestamp";
                data: Date;
                driverParam: string;
                notNull: true;
                hasDefault: true;
                isPrimaryKey: false;
                isAutoincrement: false;
                hasRuntimeDefault: false;
                enumValues: undefined;
                baseColumn: never;
                identity: undefined;
                generated: undefined;
            },
            {},
            {}
        >;
        exitTime: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "exit_time";
                tableName: "parking_sessions";
                dataType: "date";
                columnType: "PgTimestamp";
                data: Date;
                driverParam: string;
                notNull: false;
                hasDefault: false;
                isPrimaryKey: false;
                isAutoincrement: false;
                hasRuntimeDefault: false;
                enumValues: undefined;
                baseColumn: never;
                identity: undefined;
                generated: undefined;
            },
            {},
            {}
        >;
        status: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "status";
                tableName: "parking_sessions";
                dataType: "string";
                columnType: "PgEnumColumn";
                data: "PARKED" | "AWAITING_PAYMENT" | "PAID" | "EXITING" | "COMPLETED" | "DISPUTED" | "CANCELLED";
                driverParam: string;
                notNull: true;
                hasDefault: true;
                isPrimaryKey: false;
                isAutoincrement: false;
                hasRuntimeDefault: false;
                enumValues: ["PARKED", "AWAITING_PAYMENT", "PAID", "EXITING", "COMPLETED", "DISPUTED", "CANCELLED"];
                baseColumn: never;
                identity: undefined;
                generated: undefined;
            },
            {},
            {}
        >;
        pricingRuleId: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "pricing_rule_id";
                tableName: "parking_sessions";
                dataType: "string";
                columnType: "PgUUID";
                data: string;
                driverParam: string;
                notNull: false;
                hasDefault: false;
                isPrimaryKey: false;
                isAutoincrement: false;
                hasRuntimeDefault: false;
                enumValues: undefined;
                baseColumn: never;
                identity: undefined;
                generated: undefined;
            },
            {},
            {}
        >;
        pricingSnapshot: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "pricing_snapshot";
                tableName: "parking_sessions";
                dataType: "json";
                columnType: "PgJsonb";
                data: unknown;
                driverParam: unknown;
                notNull: false;
                hasDefault: false;
                isPrimaryKey: false;
                isAutoincrement: false;
                hasRuntimeDefault: false;
                enumValues: undefined;
                baseColumn: never;
                identity: undefined;
                generated: undefined;
            },
            {},
            {}
        >;
        calculatedFeeVnd: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "calculated_fee_vnd";
                tableName: "parking_sessions";
                dataType: "number";
                columnType: "PgInteger";
                data: number;
                driverParam: string | number;
                notNull: false;
                hasDefault: false;
                isPrimaryKey: false;
                isAutoincrement: false;
                hasRuntimeDefault: false;
                enumValues: undefined;
                baseColumn: never;
                identity: undefined;
                generated: undefined;
            },
            {},
            {}
        >;
        finalFeeVnd: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "final_fee_vnd";
                tableName: "parking_sessions";
                dataType: "number";
                columnType: "PgInteger";
                data: number;
                driverParam: string | number;
                notNull: false;
                hasDefault: false;
                isPrimaryKey: false;
                isAutoincrement: false;
                hasRuntimeDefault: false;
                enumValues: undefined;
                baseColumn: never;
                identity: undefined;
                generated: undefined;
            },
            {},
            {}
        >;
        notes: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "notes";
                tableName: "parking_sessions";
                dataType: "string";
                columnType: "PgText";
                data: string;
                driverParam: string;
                notNull: false;
                hasDefault: false;
                isPrimaryKey: false;
                isAutoincrement: false;
                hasRuntimeDefault: false;
                enumValues: [string, ...string[]];
                baseColumn: never;
                identity: undefined;
                generated: undefined;
            },
            {},
            {}
        >;
        createdBy: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "created_by";
                tableName: "parking_sessions";
                dataType: "string";
                columnType: "PgUUID";
                data: string;
                driverParam: string;
                notNull: false;
                hasDefault: false;
                isPrimaryKey: false;
                isAutoincrement: false;
                hasRuntimeDefault: false;
                enumValues: undefined;
                baseColumn: never;
                identity: undefined;
                generated: undefined;
            },
            {},
            {}
        >;
        createdAt: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "created_at";
                tableName: "parking_sessions";
                dataType: "date";
                columnType: "PgTimestamp";
                data: Date;
                driverParam: string;
                notNull: true;
                hasDefault: true;
                isPrimaryKey: false;
                isAutoincrement: false;
                hasRuntimeDefault: false;
                enumValues: undefined;
                baseColumn: never;
                identity: undefined;
                generated: undefined;
            },
            {},
            {}
        >;
        updatedAt: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "updated_at";
                tableName: "parking_sessions";
                dataType: "date";
                columnType: "PgTimestamp";
                data: Date;
                driverParam: string;
                notNull: true;
                hasDefault: true;
                isPrimaryKey: false;
                isAutoincrement: false;
                hasRuntimeDefault: false;
                enumValues: undefined;
                baseColumn: never;
                identity: undefined;
                generated: undefined;
            },
            {},
            {}
        >;
    };
    dialect: "pg";
}>;
export declare const payments: import("drizzle-orm/pg-core").PgTableWithColumns<{
    name: "payments";
    schema: undefined;
    columns: {
        id: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "id";
                tableName: "payments";
                dataType: "string";
                columnType: "PgUUID";
                data: string;
                driverParam: string;
                notNull: true;
                hasDefault: true;
                isPrimaryKey: true;
                isAutoincrement: false;
                hasRuntimeDefault: false;
                enumValues: undefined;
                baseColumn: never;
                identity: undefined;
                generated: undefined;
            },
            {},
            {}
        >;
        sessionId: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "session_id";
                tableName: "payments";
                dataType: "string";
                columnType: "PgUUID";
                data: string;
                driverParam: string;
                notNull: true;
                hasDefault: false;
                isPrimaryKey: false;
                isAutoincrement: false;
                hasRuntimeDefault: false;
                enumValues: undefined;
                baseColumn: never;
                identity: undefined;
                generated: undefined;
            },
            {},
            {}
        >;
        idempotencyKey: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "idempotency_key";
                tableName: "payments";
                dataType: "string";
                columnType: "PgVarchar";
                data: string;
                driverParam: string;
                notNull: false;
                hasDefault: false;
                isPrimaryKey: false;
                isAutoincrement: false;
                hasRuntimeDefault: false;
                enumValues: [string, ...string[]];
                baseColumn: never;
                identity: undefined;
                generated: undefined;
            },
            {},
            {
                length: 128;
            }
        >;
        amountVnd: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "amount_vnd";
                tableName: "payments";
                dataType: "number";
                columnType: "PgInteger";
                data: number;
                driverParam: string | number;
                notNull: true;
                hasDefault: false;
                isPrimaryKey: false;
                isAutoincrement: false;
                hasRuntimeDefault: false;
                enumValues: undefined;
                baseColumn: never;
                identity: undefined;
                generated: undefined;
            },
            {},
            {}
        >;
        method: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "method";
                tableName: "payments";
                dataType: "string";
                columnType: "PgEnumColumn";
                data: "CASH" | "CARD" | "TRANSFER" | "SIMULATED" | "WALLET";
                driverParam: string;
                notNull: true;
                hasDefault: true;
                isPrimaryKey: false;
                isAutoincrement: false;
                hasRuntimeDefault: false;
                enumValues: ["CASH", "CARD", "TRANSFER", "SIMULATED", "WALLET"];
                baseColumn: never;
                identity: undefined;
                generated: undefined;
            },
            {},
            {}
        >;
        status: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "status";
                tableName: "payments";
                dataType: "string";
                columnType: "PgEnumColumn";
                data: "PAID" | "PENDING" | "FAILED" | "REFUNDED";
                driverParam: string;
                notNull: true;
                hasDefault: true;
                isPrimaryKey: false;
                isAutoincrement: false;
                hasRuntimeDefault: false;
                enumValues: ["PENDING", "PAID", "FAILED", "REFUNDED"];
                baseColumn: never;
                identity: undefined;
                generated: undefined;
            },
            {},
            {}
        >;
        providerRef: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "provider_ref";
                tableName: "payments";
                dataType: "string";
                columnType: "PgVarchar";
                data: string;
                driverParam: string;
                notNull: false;
                hasDefault: false;
                isPrimaryKey: false;
                isAutoincrement: false;
                hasRuntimeDefault: false;
                enumValues: [string, ...string[]];
                baseColumn: never;
                identity: undefined;
                generated: undefined;
            },
            {},
            {
                length: 256;
            }
        >;
        processedBy: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "processed_by";
                tableName: "payments";
                dataType: "string";
                columnType: "PgUUID";
                data: string;
                driverParam: string;
                notNull: false;
                hasDefault: false;
                isPrimaryKey: false;
                isAutoincrement: false;
                hasRuntimeDefault: false;
                enumValues: undefined;
                baseColumn: never;
                identity: undefined;
                generated: undefined;
            },
            {},
            {}
        >;
        processedAt: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "processed_at";
                tableName: "payments";
                dataType: "date";
                columnType: "PgTimestamp";
                data: Date;
                driverParam: string;
                notNull: false;
                hasDefault: false;
                isPrimaryKey: false;
                isAutoincrement: false;
                hasRuntimeDefault: false;
                enumValues: undefined;
                baseColumn: never;
                identity: undefined;
                generated: undefined;
            },
            {},
            {}
        >;
        createdAt: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "created_at";
                tableName: "payments";
                dataType: "date";
                columnType: "PgTimestamp";
                data: Date;
                driverParam: string;
                notNull: true;
                hasDefault: true;
                isPrimaryKey: false;
                isAutoincrement: false;
                hasRuntimeDefault: false;
                enumValues: undefined;
                baseColumn: never;
                identity: undefined;
                generated: undefined;
            },
            {},
            {}
        >;
    };
    dialect: "pg";
}>;
export declare const walletTransactions: import("drizzle-orm/pg-core").PgTableWithColumns<{
    name: "wallet_transactions";
    schema: undefined;
    columns: {
        id: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "id";
                tableName: "wallet_transactions";
                dataType: "string";
                columnType: "PgUUID";
                data: string;
                driverParam: string;
                notNull: true;
                hasDefault: true;
                isPrimaryKey: true;
                isAutoincrement: false;
                hasRuntimeDefault: false;
                enumValues: undefined;
                baseColumn: never;
                identity: undefined;
                generated: undefined;
            },
            {},
            {}
        >;
        userId: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "user_id";
                tableName: "wallet_transactions";
                dataType: "string";
                columnType: "PgUUID";
                data: string;
                driverParam: string;
                notNull: true;
                hasDefault: false;
                isPrimaryKey: false;
                isAutoincrement: false;
                hasRuntimeDefault: false;
                enumValues: undefined;
                baseColumn: never;
                identity: undefined;
                generated: undefined;
            },
            {},
            {}
        >;
        type: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "type";
                tableName: "wallet_transactions";
                dataType: "string";
                columnType: "PgEnumColumn";
                data: "TOPUP" | "CHARGE" | "REFUND";
                driverParam: string;
                notNull: true;
                hasDefault: false;
                isPrimaryKey: false;
                isAutoincrement: false;
                hasRuntimeDefault: false;
                enumValues: ["TOPUP", "CHARGE", "REFUND"];
                baseColumn: never;
                identity: undefined;
                generated: undefined;
            },
            {},
            {}
        >;
        amountVnd: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "amount_vnd";
                tableName: "wallet_transactions";
                dataType: "number";
                columnType: "PgInteger";
                data: number;
                driverParam: string | number;
                notNull: true;
                hasDefault: false;
                isPrimaryKey: false;
                isAutoincrement: false;
                hasRuntimeDefault: false;
                enumValues: undefined;
                baseColumn: never;
                identity: undefined;
                generated: undefined;
            },
            {},
            {}
        >;
        balanceAfterVnd: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "balance_after_vnd";
                tableName: "wallet_transactions";
                dataType: "number";
                columnType: "PgInteger";
                data: number;
                driverParam: string | number;
                notNull: true;
                hasDefault: false;
                isPrimaryKey: false;
                isAutoincrement: false;
                hasRuntimeDefault: false;
                enumValues: undefined;
                baseColumn: never;
                identity: undefined;
                generated: undefined;
            },
            {},
            {}
        >;
        sessionId: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "session_id";
                tableName: "wallet_transactions";
                dataType: "string";
                columnType: "PgUUID";
                data: string;
                driverParam: string;
                notNull: false;
                hasDefault: false;
                isPrimaryKey: false;
                isAutoincrement: false;
                hasRuntimeDefault: false;
                enumValues: undefined;
                baseColumn: never;
                identity: undefined;
                generated: undefined;
            },
            {},
            {}
        >;
        providerRef: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "provider_ref";
                tableName: "wallet_transactions";
                dataType: "string";
                columnType: "PgVarchar";
                data: string;
                driverParam: string;
                notNull: false;
                hasDefault: false;
                isPrimaryKey: false;
                isAutoincrement: false;
                hasRuntimeDefault: false;
                enumValues: [string, ...string[]];
                baseColumn: never;
                identity: undefined;
                generated: undefined;
            },
            {},
            {
                length: 256;
            }
        >;
        idempotencyKey: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "idempotency_key";
                tableName: "wallet_transactions";
                dataType: "string";
                columnType: "PgVarchar";
                data: string;
                driverParam: string;
                notNull: false;
                hasDefault: false;
                isPrimaryKey: false;
                isAutoincrement: false;
                hasRuntimeDefault: false;
                enumValues: [string, ...string[]];
                baseColumn: never;
                identity: undefined;
                generated: undefined;
            },
            {},
            {
                length: 128;
            }
        >;
        createdAt: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "created_at";
                tableName: "wallet_transactions";
                dataType: "date";
                columnType: "PgTimestamp";
                data: Date;
                driverParam: string;
                notNull: true;
                hasDefault: true;
                isPrimaryKey: false;
                isAutoincrement: false;
                hasRuntimeDefault: false;
                enumValues: undefined;
                baseColumn: never;
                identity: undefined;
                generated: undefined;
            },
            {},
            {}
        >;
    };
    dialect: "pg";
}>;
