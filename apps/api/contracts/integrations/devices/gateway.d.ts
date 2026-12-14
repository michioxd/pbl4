import { z } from "zod";
export declare const deviceCapabilitySchema: z.ZodEnum<
    [
        "rfid.read",
        "vehicle.presence",
        "barrier.open",
        "barrier.close",
        "barrier.status",
        "display.show_message",
        "buzzer.beep",
        "ping",
    ]
>;
export type DeviceCapability = z.infer<typeof deviceCapabilitySchema>;
export declare const deviceStatusSchema: z.ZodObject<
    {
        deviceId: z.ZodString;
        online: z.ZodBoolean;
        lastSeenAt: z.ZodOptional<z.ZodString>;
        firmwareVersion: z.ZodOptional<z.ZodString>;
    },
    "strip",
    z.ZodTypeAny,
    {
        deviceId: string;
        online: boolean;
        firmwareVersion?: string | undefined;
        lastSeenAt?: string | undefined;
    },
    {
        deviceId: string;
        online: boolean;
        firmwareVersion?: string | undefined;
        lastSeenAt?: string | undefined;
    }
>;
export declare const deviceCommandRequestSchema: z.ZodObject<
    {
        deviceId: z.ZodString;
        capability: z.ZodEnum<
            [
                "rfid.read",
                "vehicle.presence",
                "barrier.open",
                "barrier.close",
                "barrier.status",
                "display.show_message",
                "buzzer.beep",
                "ping",
            ]
        >;
        payload: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodUnknown>>;
        idempotencyKey: z.ZodOptional<z.ZodString>;
        timeoutMs: z.ZodDefault<z.ZodNumber>;
    },
    "strip",
    z.ZodTypeAny,
    {
        deviceId: string;
        capability:
            | "rfid.read"
            | "vehicle.presence"
            | "barrier.open"
            | "barrier.close"
            | "barrier.status"
            | "display.show_message"
            | "buzzer.beep"
            | "ping";
        timeoutMs: number;
        idempotencyKey?: string | undefined;
        payload?: Record<string, unknown> | undefined;
    },
    {
        deviceId: string;
        capability:
            | "rfid.read"
            | "vehicle.presence"
            | "barrier.open"
            | "barrier.close"
            | "barrier.status"
            | "display.show_message"
            | "buzzer.beep"
            | "ping";
        idempotencyKey?: string | undefined;
        payload?: Record<string, unknown> | undefined;
        timeoutMs?: number | undefined;
    }
>;
export declare const deviceCommandResultSchema: z.ZodObject<
    {
        commandId: z.ZodString;
        status: z.ZodEnum<["ACCEPTED", "REJECTED", "TIMEOUT", "ERROR"]>;
        message: z.ZodOptional<z.ZodString>;
    },
    "strip",
    z.ZodTypeAny,
    {
        status: "TIMEOUT" | "ACCEPTED" | "REJECTED" | "ERROR";
        commandId: string;
        message?: string | undefined;
    },
    {
        status: "TIMEOUT" | "ACCEPTED" | "REJECTED" | "ERROR";
        commandId: string;
        message?: string | undefined;
    }
>;
export type DeviceStatus = z.infer<typeof deviceStatusSchema>;
export type DeviceCommandRequest = z.infer<typeof deviceCommandRequestSchema>;
export type DeviceCommandResult = z.infer<typeof deviceCommandResultSchema>;
declare const deviceRegistrationSchema: z.ZodObject<
    {
        deviceId: z.ZodString;
        firmwareVersion: z.ZodOptional<z.ZodString>;
        sensorCount: z.ZodNumber;
        slots: z.ZodArray<
            z.ZodObject<
                {
                    id: z.ZodString;
                    sensorId: z.ZodString;
                    occupied: z.ZodOptional<z.ZodBoolean>;
                },
                "strip",
                z.ZodTypeAny,
                {
                    id: string;
                    sensorId: string;
                    occupied?: boolean | undefined;
                },
                {
                    id: string;
                    sensorId: string;
                    occupied?: boolean | undefined;
                }
            >,
            "many"
        >;
        barriers: z.ZodDefault<z.ZodArray<z.ZodEnum<["ENTRY", "EXIT"]>, "many">>;
        rfid: z.ZodOptional<
            z.ZodObject<
                {
                    readers: z.ZodArray<z.ZodEnum<["ENTRY", "EXIT"]>, "many">;
                },
                "strip",
                z.ZodTypeAny,
                {
                    readers: ("ENTRY" | "EXIT")[];
                },
                {
                    readers: ("ENTRY" | "EXIT")[];
                }
            >
        >;
        display: z.ZodOptional<
            z.ZodObject<
                {
                    type: z.ZodLiteral<"LCD1602">;
                },
                "strip",
                z.ZodTypeAny,
                {
                    type: "LCD1602";
                },
                {
                    type: "LCD1602";
                }
            >
        >;
    },
    "strip",
    z.ZodTypeAny,
    {
        deviceId: string;
        sensorCount: number;
        slots: {
            id: string;
            sensorId: string;
            occupied?: boolean | undefined;
        }[];
        barriers: ("ENTRY" | "EXIT")[];
        firmwareVersion?: string | undefined;
        rfid?:
            | {
                  readers: ("ENTRY" | "EXIT")[];
              }
            | undefined;
        display?:
            | {
                  type: "LCD1602";
              }
            | undefined;
    },
    {
        deviceId: string;
        sensorCount: number;
        slots: {
            id: string;
            sensorId: string;
            occupied?: boolean | undefined;
        }[];
        firmwareVersion?: string | undefined;
        barriers?: ("ENTRY" | "EXIT")[] | undefined;
        rfid?:
            | {
                  readers: ("ENTRY" | "EXIT")[];
              }
            | undefined;
        display?:
            | {
                  type: "LCD1602";
              }
            | undefined;
    }
>;
export declare const deviceStateSchema: z.ZodObject<
    {
        deviceId: z.ZodString;
        online: z.ZodOptional<z.ZodBoolean>;
        firmwareVersion: z.ZodOptional<z.ZodString>;
        slots: z.ZodOptional<
            z.ZodArray<
                z.ZodObject<
                    {
                        id: z.ZodString;
                        occupied: z.ZodBoolean;
                        sensorId: z.ZodOptional<z.ZodString>;
                    },
                    "strip",
                    z.ZodTypeAny,
                    {
                        id: string;
                        occupied: boolean;
                        sensorId?: string | undefined;
                    },
                    {
                        id: string;
                        occupied: boolean;
                        sensorId?: string | undefined;
                    }
                >,
                "many"
            >
        >;
        barriers: z.ZodOptional<
            z.ZodArray<
                z.ZodObject<
                    {
                        type: z.ZodEnum<["ENTRY", "EXIT"]>;
                        status: z.ZodEnum<["UNKNOWN", "OPEN", "CLOSED", "MOVING", "FAULT"]>;
                    },
                    "strip",
                    z.ZodTypeAny,
                    {
                        status: "OPEN" | "CLOSED" | "UNKNOWN" | "MOVING" | "FAULT";
                        type: "ENTRY" | "EXIT";
                    },
                    {
                        status: "OPEN" | "CLOSED" | "UNKNOWN" | "MOVING" | "FAULT";
                        type: "ENTRY" | "EXIT";
                    }
                >,
                "many"
            >
        >;
    },
    "strip",
    z.ZodTypeAny,
    {
        deviceId: string;
        firmwareVersion?: string | undefined;
        online?: boolean | undefined;
        slots?:
            | {
                  id: string;
                  occupied: boolean;
                  sensorId?: string | undefined;
              }[]
            | undefined;
        barriers?:
            | {
                  status: "OPEN" | "CLOSED" | "UNKNOWN" | "MOVING" | "FAULT";
                  type: "ENTRY" | "EXIT";
              }[]
            | undefined;
    },
    {
        deviceId: string;
        firmwareVersion?: string | undefined;
        online?: boolean | undefined;
        slots?:
            | {
                  id: string;
                  occupied: boolean;
                  sensorId?: string | undefined;
              }[]
            | undefined;
        barriers?:
            | {
                  status: "OPEN" | "CLOSED" | "UNKNOWN" | "MOVING" | "FAULT";
                  type: "ENTRY" | "EXIT";
              }[]
            | undefined;
    }
>;
export interface DeviceGateway {
    getDeviceStatus(deviceId: string): Promise<DeviceStatus>;
    requestCommand(command: DeviceCommandRequest): Promise<DeviceCommandResult>;
    /** IDs of devices that have actually registered/sent state over MQTT (live snapshot), not stale DB rows. */
    listOnlineDeviceIds(): string[];
}
export type DeviceSnapshot = z.infer<typeof deviceRegistrationSchema> & {
    online: boolean;
    lastSeenAt: string;
};
export type DeviceRealtimeUpdate = {
    deviceId: string;
    status: "ONLINE" | "OFFLINE";
    snapshot?: DeviceSnapshot;
    reason: "registration" | "state" | "event" | "availability";
};
export declare function subscribeDeviceUpdates(listener: (update: DeviceRealtimeUpdate) => void): () => void;
export declare class MqttDeviceGateway implements DeviceGateway {
    private readonly client;
    private readonly snapshots;
    private readonly pending;
    private readonly welcomed;
    private readonly rfidEvents;
    private readonly prefix;
    private readonly heartbeatTimer;
    constructor();
    private heartbeat;
    private markOffline;
    getDeviceStatus(deviceId: string): Promise<DeviceStatus>;
    listOnlineDeviceIds(): string[];
    requestCommand(command: DeviceCommandRequest): Promise<DeviceCommandResult>;
    private syncSlots;
    private welcomeDevice;
    private handleMessage;
    private publishUpdate;
}
export declare class MockDeviceGateway implements DeviceGateway {
    getDeviceStatus(deviceId: string): Promise<DeviceStatus>;
    listOnlineDeviceIds(): string[];
    requestCommand(command: DeviceCommandRequest): Promise<DeviceCommandResult>;
}
export declare const deviceGateway: DeviceGateway;
export {};
