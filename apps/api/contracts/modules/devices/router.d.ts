import { z } from "zod";
import { type DeviceRealtimeUpdate } from "../../integrations/devices/gateway.ts";
export declare const devicesRouter: import("@trpc/server").TRPCBuiltRouter<
    {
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
    },
    import("@trpc/server").TRPCDecorateCreateRouterOptions<{
        onUpdate: import("@trpc/server").TRPCSubscriptionProcedure<{
            input: void;
            output: AsyncIterable<DeviceRealtimeUpdate, void, any>;
            meta: object;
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
            };
            meta: object;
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
            };
            meta: object;
        }>;
        command: import("@trpc/server").TRPCMutationProcedure<{
            input: {
                deviceId: string;
                command:
                    | "rfid.read"
                    | "vehicle.presence"
                    | "barrier.open"
                    | "barrier.close"
                    | "barrier.status"
                    | "display.show_message"
                    | "buzzer.beep"
                    | "ping";
                payload?: Record<string, unknown> | undefined;
            };
            output: {
                commandId: string;
                status: "COMPLETED" | "FAILED" | "TIMEOUT";
                message: string | undefined;
                mode: string;
            };
            meta: object;
        }>;
    }>
>;
