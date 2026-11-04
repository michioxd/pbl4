import { z } from "zod";
import { type RfidProcessStatus } from "../sessions/rfid-events.ts";
export declare const gatesRouter: import("@trpc/server").TRPCBuiltRouter<{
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
    rfidStatus: import("@trpc/server").TRPCSubscriptionProcedure<{
        input: {
            gateId: string;
        };
        output: AsyncIterable<RfidProcessStatus, void, any>;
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
    preview: import("@trpc/server").TRPCSubscriptionProcedure<{
        input: void;
        output: AsyncIterable<{
            cameraId: string;
            plateNumber: string | null;
            confidence: number;
            boundingBox: {
                width: number;
                height: number;
                x: number;
                y: number;
                coordinateSpace: "normalized";
            };
            capturedAt: string;
            schemaVersion: 1;
            eventId: string;
            snapshotUrl?: string | undefined;
            rawPayload?: Record<string, unknown> | undefined;
        }, void, any>;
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
            page?: number | undefined;
        };
        output: {
            items: {
                id: string;
                lotId: string;
                name: string;
                type: "ENTRY" | "EXIT" | "BOTH";
                status: "MAINTENANCE" | "OPEN" | "CLOSED";
                isActive: boolean;
                createdAt: Date;
                updatedAt: Date;
            }[];
            total: number;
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
    detections: import("@trpc/server").TRPCQueryProcedure<{
        input: {
            gateId?: string | undefined;
            from?: string | undefined;
            to?: string | undefined;
            page?: number | undefined;
        };
        output: {
            items: {
                id: string;
                verified: boolean | null;
                verifiedBy: string | null;
                verifiedAt: Date | null;
                verificationReason: string | null;
                externalEventId: string | null;
                cameraId: string | null;
                gateId: string | null;
                plateNumber: string | null;
                confidence: string | null;
                boundingBox: unknown;
                snapshotUrl: string | null;
                capturedAt: Date;
                createdAt: Date;
            }[];
            total: number;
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
    save: import("@trpc/server").TRPCMutationProcedure<{
        input: {
            name: string;
            isActive: boolean;
            status: "MAINTENANCE" | "OPEN" | "CLOSED";
            id?: string | undefined;
            type?: "ENTRY" | "EXIT" | "BOTH" | undefined;
        };
        output: {
            id: string;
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
    remove: import("@trpc/server").TRPCMutationProcedure<{
        input: {
            id: string;
        };
        output: {
            ok: boolean;
            id: string;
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
    cameras: import("@trpc/server").TRPCQueryProcedure<{
        input: {
            gateId?: string | undefined;
        };
        output: {
            id: string;
            gateId: string | null;
            name: string;
            providerCameraId: string | null;
            isActive: boolean;
            createdAt: Date;
        }[];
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
    stream: import("@trpc/server").TRPCQueryProcedure<{
        input: {
            cameraId: string;
        };
        output: {
            mode: "live";
            access: {
                protocol: "websocket";
                streamUrl: string;
                expiresAt?: string | undefined;
                metadata?: Record<string, unknown> | undefined;
            } | null;
            status: {
                status: "unknown" | "online" | "offline" | "degraded";
                message?: string | undefined;
                lastHeartbeatAt?: string | undefined;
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
    ingest: import("@trpc/server").TRPCMutationProcedure<{
        input: {
            cameraId: string;
            plateNumber: string | null;
            confidence: number;
            boundingBox: {
                width: number;
                height: number;
                x: number;
                y: number;
                coordinateSpace?: "normalized" | undefined;
            };
            capturedAt: string;
            eventId: string;
            snapshotUrl?: string | undefined;
            schemaVersion?: 1 | undefined;
            rawPayload?: Record<string, unknown> | undefined;
        };
        output: {
            id: string;
            duplicate: boolean;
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
    verify: import("@trpc/server").TRPCMutationProcedure<{
        input: {
            verified: boolean;
            reason: string;
            detectionId: string;
        };
        output: {
            ok: boolean;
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
