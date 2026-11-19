import { z } from "zod";
export declare const customerRouter: import("@trpc/server").TRPCBuiltRouter<{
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
    wallet: import("@trpc/server").TRPCQueryProcedure<{
        input: {
            page?: number | undefined;
        };
        output: {
            balanceVnd: number;
            items: {
                id: string;
                type: "TOPUP" | "CHARGE" | "REFUND";
                amountVnd: number;
                balanceAfterVnd: number;
                sessionId: string | null;
                licensePlate: string | null;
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
    topUp: import("@trpc/server").TRPCMutationProcedure<{
        input: {
            idempotencyKey: string;
            amountVnd: number;
        };
        output: {
            transactionId: string;
            balanceVnd: number;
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
    myVehicles: import("@trpc/server").TRPCQueryProcedure<{
        input: void;
        output: {
            id: string;
            licensePlate: string;
            vehicleType: "CAR" | "MOTORBIKE" | "TRUCK" | "BUS" | "OTHER";
            status: "ACTIVE" | "INACTIVE" | "BLACKLISTED";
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
    addVehicle: import("@trpc/server").TRPCMutationProcedure<{
        input: {
            vehicleType: "CAR" | "MOTORBIKE" | "TRUCK" | "BUS" | "OTHER";
            licensePlate: string;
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
    updateVehicle: import("@trpc/server").TRPCMutationProcedure<{
        input: {
            id: string;
            vehicleType: "CAR" | "MOTORBIKE" | "TRUCK" | "BUS" | "OTHER";
            licensePlate: string;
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
    removeVehicle: import("@trpc/server").TRPCMutationProcedure<{
        input: {
            id: string;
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
    mySessions: import("@trpc/server").TRPCQueryProcedure<{
        input: {
            page?: number | undefined;
            activeOnly?: boolean | undefined;
        };
        output: {
            items: {
                id: string;
                licensePlate: string;
                vehicleType: "CAR" | "MOTORBIKE" | "TRUCK" | "BUS" | "OTHER";
                entryTime: Date;
                exitTime: Date | null;
                status: "PARKED" | "AWAITING_PAYMENT" | "PAID" | "EXITING" | "COMPLETED" | "DISPUTED" | "CANCELLED";
                finalFeeVnd: number | null;
                spaceCode: string | null;
                zoneName: string | null;
                paymentStatus: "PAID" | "UNPAID";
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
}>>;
