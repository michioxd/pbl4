import { z } from "zod";
export declare const manualSessionProcedures: {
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
};
