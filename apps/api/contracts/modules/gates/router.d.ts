import { z } from "zod";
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
    }>;
    detections: import("@trpc/server").TRPCQueryProcedure<{
        input: {
            gateId?: string | undefined;
            from?: string | undefined;
            page?: number | undefined;
            to?: string | undefined;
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
    }>;
    save: import("@trpc/server").TRPCMutationProcedure<{
        input: {
            id: string;
            name: string;
            isActive: boolean;
            status: "MAINTENANCE" | "OPEN" | "CLOSED";
        };
        output: {
            id: string;
        };
        meta: object;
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
    }>;
    stream: import("@trpc/server").TRPCQueryProcedure<{
        input: {
            cameraId: string;
        };
        output: {
            mode: "mock";
            access: {
                protocol: "webrtc";
                playbackUrl: string;
                expiresAt?: string | undefined;
                metadata?: Record<string, unknown> | undefined;
            } | null;
            status: {
                status: "online" | "unknown" | "offline";
                lastSeenAt?: string | undefined;
            };
        };
        meta: object;
    }>;
    ingest: import("@trpc/server").TRPCMutationProcedure<{
        input: {
            cameraId: string;
            plateNumber: string | null;
            confidence: number;
            boundingBox: {
                x: number;
                y: number;
                width: number;
                height: number;
                coordinateSpace: "normalized";
            } | null;
            capturedAt: string;
            schemaVersion: 1;
            eventId: string;
            snapshotUrl?: string | undefined;
        };
        output: {
            id: string;
            duplicate: boolean;
        };
        meta: object;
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
    }>;
}>>;
