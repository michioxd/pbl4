import { z } from "zod";
export declare const sessionsRouter: import("@trpc/server").TRPCBuiltRouter<{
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
            status?: "PARKED" | "AWAITING_PAYMENT" | "PAID" | "EXITING" | "COMPLETED" | "DISPUTED" | "CANCELLED" | undefined;
            from?: string | undefined;
            to?: string | undefined;
            page?: number | undefined;
            visitorOnly?: boolean | undefined;
        };
        output: {
            items: {
                paymentStatus: "PAID" | "UNPAID";
                id: string;
                lotId: string;
                vehicleId: string | null;
                licensePlate: string;
                vehicleType: "CAR" | "MOTORBIKE" | "TRUCK" | "BUS" | "OTHER";
                entryGateId: string | null;
                exitGateId: string | null;
                spaceId: string | null;
                entryDetectionId: string | null;
                exitDetectionId: string | null;
                entryTime: Date;
                exitTime: Date | null;
                status: "PARKED" | "AWAITING_PAYMENT" | "PAID" | "EXITING" | "COMPLETED" | "DISPUTED" | "CANCELLED";
                pricingRuleId: string | null;
                pricingSnapshot: unknown;
                calculatedFeeVnd: number | null;
                finalFeeVnd: number | null;
                notes: string | null;
                createdBy: string | null;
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
    get: import("@trpc/server").TRPCQueryProcedure<{
        input: {
            sessionId: string;
        };
        output: {
            payments: {
                id: string;
                sessionId: string;
                idempotencyKey: string | null;
                amountVnd: number;
                method: "CASH" | "CARD" | "TRANSFER" | "SIMULATED" | "WALLET";
                status: "PAID" | "PENDING" | "FAILED" | "REFUNDED";
                providerRef: string | null;
                processedBy: string | null;
                processedAt: Date | null;
                createdAt: Date;
            }[];
            auditLogs: {
                id: string;
                actorId: string | null;
                actorUsername: string | null;
                action: string;
                resourceType: string;
                resourceId: string | null;
                reason: string | null;
                before: unknown;
                after: unknown;
                ipAddress: string | null;
                createdAt: Date;
            }[];
            entryEvidence: {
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
            } | null;
            exitEvidence: {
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
            } | null;
            id: string;
            lotId: string;
            vehicleId: string | null;
            licensePlate: string;
            vehicleType: "CAR" | "MOTORBIKE" | "TRUCK" | "BUS" | "OTHER";
            entryGateId: string | null;
            exitGateId: string | null;
            spaceId: string | null;
            entryDetectionId: string | null;
            exitDetectionId: string | null;
            entryTime: Date;
            exitTime: Date | null;
            status: "PARKED" | "AWAITING_PAYMENT" | "PAID" | "EXITING" | "COMPLETED" | "DISPUTED" | "CANCELLED";
            pricingRuleId: string | null;
            pricingSnapshot: unknown;
            calculatedFeeVnd: number | null;
            finalFeeVnd: number | null;
            notes: string | null;
            createdBy: string | null;
            createdAt: Date;
            updatedAt: Date;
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
    create: import("@trpc/server").TRPCMutationProcedure<{
        input: {
            vehicleType: "CAR" | "MOTORBIKE" | "TRUCK" | "BUS" | "OTHER";
            licensePlate: string;
            entryGateId: string;
            spaceId?: string | undefined;
            entryDetectionId?: string | undefined;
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
    rfidProcess: import("@trpc/server").TRPCMutationProcedure<{
        input: {
            gateId: string;
            direction: "ENTRY" | "EXIT";
            uid: string;
        };
        output: import("./rfid-service.ts").HandleRfidScanResult;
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
    quote: import("@trpc/server").TRPCQueryProcedure<{
        input: {
            sessionId: string;
        };
        output: {
            sessionId: string;
            durationMinutes: number;
            feeVnd: number;
            calculatedAt: string;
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
    exit: import("@trpc/server").TRPCMutationProcedure<{
        input: {
            exitGateId: string;
            sessionId: string;
            exitDetectionId?: string | undefined;
            reason?: string | undefined;
        };
        output: {
            feeVnd: number;
            durationMinutes: number;
            walletCharged: boolean;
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
    pay: import("@trpc/server").TRPCMutationProcedure<{
        input: {
            sessionId: string;
            method: "CASH" | "CARD" | "TRANSFER" | "SIMULATED";
            amountVnd?: number | undefined;
        };
        output: {
            paymentId: string;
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
    complete: import("@trpc/server").TRPCMutationProcedure<{
        input: {
            sessionId: string;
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
    parked: import("@trpc/server").TRPCQueryProcedure<{
        input: {
            search?: string | undefined;
            page?: number | undefined;
        };
        output: {
            items: {
                spaceCode: string | null;
                zoneName: string | null;
                paymentStatus: "PAID" | "UNPAID";
                id: string;
                lotId: string;
                vehicleId: string | null;
                licensePlate: string;
                vehicleType: "CAR" | "MOTORBIKE" | "TRUCK" | "BUS" | "OTHER";
                entryGateId: string | null;
                exitGateId: string | null;
                spaceId: string | null;
                entryDetectionId: string | null;
                exitDetectionId: string | null;
                entryTime: Date;
                exitTime: Date | null;
                status: "PARKED" | "AWAITING_PAYMENT" | "PAID" | "EXITING" | "COMPLETED" | "DISPUTED" | "CANCELLED";
                pricingRuleId: string | null;
                pricingSnapshot: unknown;
                calculatedFeeVnd: number | null;
                finalFeeVnd: number | null;
                notes: string | null;
                createdBy: string | null;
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
    manualExit: import("@trpc/server").TRPCMutationProcedure<{
        input: {
            exitGateId: string;
            sessionId: string;
            reason: string;
            paymentStatus: "PAID" | "UNPAID";
        };
        output: {
            feeVnd: number;
            paymentStatus: "PAID" | "UNPAID";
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
