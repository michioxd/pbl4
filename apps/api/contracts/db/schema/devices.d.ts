export declare const deviceTypeEnum: import("drizzle-orm/pg-core").PgEnum<
    ["RFID_READER", "BARRIER", "SENSOR", "DISPLAY", "CAMERA_CONTROLLER", "ESP32"]
>;
export declare const deviceStatusEnum: import("drizzle-orm/pg-core").PgEnum<
    ["ONLINE", "OFFLINE", "UNKNOWN", "MAINTENANCE"]
>;
export declare const commandStatusEnum: import("drizzle-orm/pg-core").PgEnum<
    ["PENDING", "SENT", "ACKNOWLEDGED", "COMPLETED", "FAILED", "TIMEOUT"]
>;
export declare const devices: import("drizzle-orm/pg-core").PgTableWithColumns<{
    name: "devices";
    schema: undefined;
    columns: {
        id: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "id";
                tableName: "devices";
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
        gateId: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "gate_id";
                tableName: "devices";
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
        name: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "name";
                tableName: "devices";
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
                length: 128;
            }
        >;
        type: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "type";
                tableName: "devices";
                dataType: "string";
                columnType: "PgEnumColumn";
                data: "RFID_READER" | "BARRIER" | "SENSOR" | "DISPLAY" | "CAMERA_CONTROLLER" | "ESP32";
                driverParam: string;
                notNull: true;
                hasDefault: false;
                isPrimaryKey: false;
                isAutoincrement: false;
                hasRuntimeDefault: false;
                enumValues: ["RFID_READER", "BARRIER", "SENSOR", "DISPLAY", "CAMERA_CONTROLLER", "ESP32"];
                baseColumn: never;
                identity: undefined;
                generated: undefined;
            },
            {},
            {}
        >;
        serialNumber: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "serial_number";
                tableName: "devices";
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
        firmwareVersion: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "firmware_version";
                tableName: "devices";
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
                length: 64;
            }
        >;
        capabilities: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "capabilities";
                tableName: "devices";
                dataType: "json";
                columnType: "PgJsonb";
                data: string[];
                driverParam: unknown;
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
            {
                $type: string[];
            }
        >;
        status: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "status";
                tableName: "devices";
                dataType: "string";
                columnType: "PgEnumColumn";
                data: "MAINTENANCE" | "ONLINE" | "OFFLINE" | "UNKNOWN";
                driverParam: string;
                notNull: true;
                hasDefault: true;
                isPrimaryKey: false;
                isAutoincrement: false;
                hasRuntimeDefault: false;
                enumValues: ["ONLINE", "OFFLINE", "UNKNOWN", "MAINTENANCE"];
                baseColumn: never;
                identity: undefined;
                generated: undefined;
            },
            {},
            {}
        >;
        lastSeenAt: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "last_seen_at";
                tableName: "devices";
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
        metadata: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "metadata";
                tableName: "devices";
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
        isActive: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "is_active";
                tableName: "devices";
                dataType: "boolean";
                columnType: "PgBoolean";
                data: boolean;
                driverParam: boolean;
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
        createdAt: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "created_at";
                tableName: "devices";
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
                tableName: "devices";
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
export declare const deviceCommands: import("drizzle-orm/pg-core").PgTableWithColumns<{
    name: "device_commands";
    schema: undefined;
    columns: {
        id: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "id";
                tableName: "device_commands";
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
        deviceId: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "device_id";
                tableName: "device_commands";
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
        command: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "command";
                tableName: "device_commands";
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
                length: 128;
            }
        >;
        payload: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "payload";
                tableName: "device_commands";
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
        status: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "status";
                tableName: "device_commands";
                dataType: "string";
                columnType: "PgEnumColumn";
                data: "COMPLETED" | "PENDING" | "FAILED" | "SENT" | "ACKNOWLEDGED" | "TIMEOUT";
                driverParam: string;
                notNull: true;
                hasDefault: true;
                isPrimaryKey: false;
                isAutoincrement: false;
                hasRuntimeDefault: false;
                enumValues: ["PENDING", "SENT", "ACKNOWLEDGED", "COMPLETED", "FAILED", "TIMEOUT"];
                baseColumn: never;
                identity: undefined;
                generated: undefined;
            },
            {},
            {}
        >;
        requestedBy: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "requested_by";
                tableName: "device_commands";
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
        sentAt: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "sent_at";
                tableName: "device_commands";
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
        acknowledgedAt: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "acknowledged_at";
                tableName: "device_commands";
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
        completedAt: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "completed_at";
                tableName: "device_commands";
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
        expiresAt: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "expires_at";
                tableName: "device_commands";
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
        result: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "result";
                tableName: "device_commands";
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
        createdAt: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "created_at";
                tableName: "device_commands";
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
export declare const deviceEvents: import("drizzle-orm/pg-core").PgTableWithColumns<{
    name: "device_events";
    schema: undefined;
    columns: {
        id: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "id";
                tableName: "device_events";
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
        deviceId: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "device_id";
                tableName: "device_events";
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
        eventType: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "event_type";
                tableName: "device_events";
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
                length: 64;
            }
        >;
        payload: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "payload";
                tableName: "device_events";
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
        recordedAt: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "recorded_at";
                tableName: "device_events";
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
