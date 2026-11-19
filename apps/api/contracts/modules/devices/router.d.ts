import { z } from "zod";
import { type DeviceRealtimeUpdate } from "../../integrations/devices/gateway.ts";
export declare const devicesRouter: import("@trpc/server").TRPCBuiltRouter<{
    ctx: import("../../trpc/context.ts").Context;
    meta: object;
    errorShape: {
        message: string;
        data: {
            stack: undefined;
            zodError: z.typeToFlattenedError<any, string> | null;
            code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
            httpStatus: number;
            path?: string;
        };
        code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
    };
    transformer: false;
}, import("@trpc/server").TRPCDecorateCreateRouterOptions<{
    onUpdate: import("@trpc/server").TRPCSubscriptionProcedure<{
        input: void;
        output: AsyncIterable<DeviceRealtimeUpdate, void, any>;
        meta: object;
        errorShape: {
            message: string;
            data: {
                stack: undefined;
                zodError: z.typeToFlattenedError<any, string> | null;
                code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                httpStatus: number;
                path?: string;
            };
            code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
        };
    }>;
    list: import("@trpc/server").TRPCQueryProcedure<{
        input: {
            search?: string | undefined;
            status?: "MAINTENANCE" | "ONLINE" | "OFFLINE" | "UNKNOWN" | undefined;
            page?: number | undefined;
        };
        output: {
            items: {
                reportedSlots: {
                    id: string;
                    sensorId: string;
                    occupied?: boolean | undefined;
                }[];
                id: string;
                gateId: string | null;
                name: string;
                type: "RFID_READER" | "BARRIER" | "SENSOR" | "DISPLAY" | "CAMERA_CONTROLLER" | "ESP32";
                serialNumber: string | null;
                firmwareVersion: string | null;
                capabilities: string[];
                status: "MAINTENANCE" | "ONLINE" | "OFFLINE" | "UNKNOWN";
                lastSeenAt: Date | null;
                metadata: unknown;
                isActive: boolean;
                createdAt: Date;
                updatedAt: Date;
            }[];
            total: number;
            mode: string;
            live: {
                mqtt: {
                    mode: "embedded-broker" | "external-broker" | "starting";
                    port: number;
                    lanIps: string[];
                    connectedCount: number;
                    clients: {
                        clientId: string;
                        remoteAddress: string;
                        connectedAt: string;
                        lastSeenAt: string;
                        subscriptions: string[];
                    }[];
                };
                online: boolean;
                lastSeenAt: string | null;
                ip: string | null;
                rssi: number | null;
                firmwareVersion: string;
                barrierEntry: "OPEN" | "CLOSED";
                barrierExit: "OPEN" | "CLOSED";
                irEntryTrigger: boolean;
                irEntrySafety: boolean;
                irExitTrigger: boolean;
                irExitSafety: boolean;
                lastRfidUid: string | null;
                lastRfidAt: string | null;
                lastActionMessage: string | null;
                entryScreenMessage: string;
                exitScreenMessage: string;
                lcd1Lines: [string, string, string, string];
                lcd2Lines: [string, string, string, string];
                slotSensors: import("../../integrations/devices/hardware-controller.ts").SlotSensorState[];
            };
        };
        meta: object;
        errorShape: {
            message: string;
            data: {
                stack: undefined;
                zodError: z.typeToFlattenedError<any, string> | null;
                code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                httpStatus: number;
                path?: string;
            };
            code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
        };
    }>;
    liveState: import("@trpc/server").TRPCQueryProcedure<{
        input: void;
        output: {
            counts: {
                total: number;
                available: number;
                availableCar: number;
                availableBike: number;
            };
            mqtt: {
                mode: "embedded-broker" | "external-broker" | "starting";
                port: number;
                lanIps: string[];
                connectedCount: number;
                clients: {
                    clientId: string;
                    remoteAddress: string;
                    connectedAt: string;
                    lastSeenAt: string;
                    subscriptions: string[];
                }[];
            };
            online: boolean;
            lastSeenAt: string | null;
            ip: string | null;
            rssi: number | null;
            firmwareVersion: string;
            barrierEntry: "OPEN" | "CLOSED";
            barrierExit: "OPEN" | "CLOSED";
            irEntryTrigger: boolean;
            irEntrySafety: boolean;
            irExitTrigger: boolean;
            irExitSafety: boolean;
            lastRfidUid: string | null;
            lastRfidAt: string | null;
            lastActionMessage: string | null;
            entryScreenMessage: string;
            exitScreenMessage: string;
            lcd1Lines: [string, string, string, string];
            lcd2Lines: [string, string, string, string];
            slotSensors: import("../../integrations/devices/hardware-controller.ts").SlotSensorState[];
        };
        meta: object;
        errorShape: {
            message: string;
            data: {
                stack: undefined;
                zodError: z.typeToFlattenedError<any, string> | null;
                code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                httpStatus: number;
                path?: string;
            };
            code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
        };
    }>;
    updateSlotSensor: import("@trpc/server").TRPCMutationProcedure<{
        input: {
            slotIndex: number;
            occupied?: boolean | undefined;
            forceConfirm?: boolean | undefined;
            distanceCm?: number | undefined;
        };
        output: import("../../integrations/devices/hardware-controller.ts").SlotSensorState | undefined;
        meta: object;
        errorShape: {
            message: string;
            data: {
                stack: undefined;
                zodError: z.typeToFlattenedError<any, string> | null;
                code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                httpStatus: number;
                path?: string;
            };
            code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
        };
    }>;
    history: import("@trpc/server").TRPCQueryProcedure<{
        input: {
            deviceId: string;
            page?: number | undefined;
        };
        output: {
            commands: {
                id: string;
                deviceId: string;
                command: string;
                payload: unknown;
                status: "COMPLETED" | "PENDING" | "FAILED" | "SENT" | "ACKNOWLEDGED" | "TIMEOUT";
                requestedBy: string | null;
                sentAt: Date | null;
                acknowledgedAt: Date | null;
                completedAt: Date | null;
                expiresAt: Date | null;
                result: unknown;
                createdAt: Date;
            }[];
            events: {
                id: string;
                deviceId: string;
                eventType: string;
                payload: unknown;
                recordedAt: Date;
            }[];
            mode: string;
            live: {
                mqtt: {
                    mode: "embedded-broker" | "external-broker" | "starting";
                    port: number;
                    lanIps: string[];
                    connectedCount: number;
                    clients: {
                        clientId: string;
                        remoteAddress: string;
                        connectedAt: string;
                        lastSeenAt: string;
                        subscriptions: string[];
                    }[];
                };
                online: boolean;
                lastSeenAt: string | null;
                ip: string | null;
                rssi: number | null;
                firmwareVersion: string;
                barrierEntry: "OPEN" | "CLOSED";
                barrierExit: "OPEN" | "CLOSED";
                irEntryTrigger: boolean;
                irEntrySafety: boolean;
                irExitTrigger: boolean;
                irExitSafety: boolean;
                lastRfidUid: string | null;
                lastRfidAt: string | null;
                lastActionMessage: string | null;
                entryScreenMessage: string;
                exitScreenMessage: string;
                lcd1Lines: [string, string, string, string];
                lcd2Lines: [string, string, string, string];
                slotSensors: import("../../integrations/devices/hardware-controller.ts").SlotSensorState[];
            };
        };
        meta: object;
        errorShape: {
            message: string;
            data: {
                stack: undefined;
                zodError: z.typeToFlattenedError<any, string> | null;
                code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                httpStatus: number;
                path?: string;
            };
            code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
        };
    }>;
    command: import("@trpc/server").TRPCMutationProcedure<{
        input: {
            deviceId: string;
            command: "display.show_message" | "rfid.read" | "vehicle.presence" | "barrier.open" | "barrier.close" | "barrier.status" | "buzzer.beep";
            payload?: Record<string, unknown> | undefined;
        };
        output: {
            commandId: string;
            status: "COMPLETED" | "FAILED" | "TIMEOUT";
            message: string | undefined;
            mode: string;
        };
        meta: object;
        errorShape: {
            message: string;
            data: {
                stack: undefined;
                zodError: z.typeToFlattenedError<any, string> | null;
                code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
                httpStatus: number;
                path?: string;
            };
            code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
        };
    }>;
}>>;
