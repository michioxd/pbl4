export declare const gateTypeEnum: import("drizzle-orm/pg-core").PgEnum<["ENTRY", "EXIT", "BOTH"]>;
export declare const gateStatusEnum: import("drizzle-orm/pg-core").PgEnum<["OPEN", "CLOSED", "MAINTENANCE"]>;
export declare const gates: import("drizzle-orm/pg-core").PgTableWithColumns<{
    name: "gates";
    schema: undefined;
    columns: {
        id: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "id";
                tableName: "gates";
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
                tableName: "gates";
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
        name: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "name";
                tableName: "gates";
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
        type: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "type";
                tableName: "gates";
                dataType: "string";
                columnType: "PgEnumColumn";
                data: "ENTRY" | "EXIT" | "BOTH";
                driverParam: string;
                notNull: true;
                hasDefault: true;
                isPrimaryKey: false;
                isAutoincrement: false;
                hasRuntimeDefault: false;
                enumValues: ["ENTRY", "EXIT", "BOTH"];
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
                tableName: "gates";
                dataType: "string";
                columnType: "PgEnumColumn";
                data: "MAINTENANCE" | "OPEN" | "CLOSED";
                driverParam: string;
                notNull: true;
                hasDefault: true;
                isPrimaryKey: false;
                isAutoincrement: false;
                hasRuntimeDefault: false;
                enumValues: ["OPEN", "CLOSED", "MAINTENANCE"];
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
                tableName: "gates";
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
                tableName: "gates";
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
                tableName: "gates";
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
export declare const cameras: import("drizzle-orm/pg-core").PgTableWithColumns<{
    name: "cameras";
    schema: undefined;
    columns: {
        id: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "id";
                tableName: "cameras";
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
                tableName: "cameras";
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
                tableName: "cameras";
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
        providerCameraId: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "provider_camera_id";
                tableName: "cameras";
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
        isActive: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "is_active";
                tableName: "cameras";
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
                tableName: "cameras";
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
export declare const plateDetections: import("drizzle-orm/pg-core").PgTableWithColumns<{
    name: "plate_detections";
    schema: undefined;
    columns: {
        id: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "id";
                tableName: "plate_detections";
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
        verified: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "verified";
                tableName: "plate_detections";
                dataType: "boolean";
                columnType: "PgBoolean";
                data: boolean;
                driverParam: boolean;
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
        verifiedBy: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "verified_by";
                tableName: "plate_detections";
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
        verifiedAt: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "verified_at";
                tableName: "plate_detections";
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
        verificationReason: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "verification_reason";
                tableName: "plate_detections";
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
        externalEventId: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "external_event_id";
                tableName: "plate_detections";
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
        cameraId: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "camera_id";
                tableName: "plate_detections";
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
        gateId: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "gate_id";
                tableName: "plate_detections";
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
        plateNumber: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "plate_number";
                tableName: "plate_detections";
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
                length: 20;
            }
        >;
        confidence: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "confidence";
                tableName: "plate_detections";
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
        boundingBox: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "bounding_box";
                tableName: "plate_detections";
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
        snapshotUrl: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "snapshot_url";
                tableName: "plate_detections";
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
        capturedAt: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "captured_at";
                tableName: "plate_detections";
                dataType: "date";
                columnType: "PgTimestamp";
                data: Date;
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
        createdAt: import("drizzle-orm/pg-core").PgColumn<
            {
                name: "created_at";
                tableName: "plate_detections";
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
