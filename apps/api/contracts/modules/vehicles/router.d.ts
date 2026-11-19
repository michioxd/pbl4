import { z } from "zod";
export declare function normalizePlate(plate: string): string;
export declare const vehiclesRouter: import("@trpc/server").TRPCBuiltRouter<{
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
            status?: "ACTIVE" | "INACTIVE" | "BLACKLISTED" | undefined;
            page?: number | undefined;
        };
        output: {
            items: {
                id: string;
                licensePlate: string;
                normalizedPlate: string;
                vehicleType: "CAR" | "MOTORBIKE" | "TRUCK" | "BUS" | "OTHER";
                ownerName: string | null;
                ownerPhone: string | null;
                ownerEmail: string | null;
                ownerUserId: string | null;
                ownerRemovedAt: Date | null;
                notes: string | null;
                status: "ACTIVE" | "INACTIVE" | "BLACKLISTED";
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
            id: string;
        };
        output: {
            rfidTags: {
                id: string;
                vehicleId: string;
                tagCode: string;
                isActive: boolean;
                createdAt: Date;
            }[];
            id: string;
            licensePlate: string;
            normalizedPlate: string;
            vehicleType: "CAR" | "MOTORBIKE" | "TRUCK" | "BUS" | "OTHER";
            ownerName: string | null;
            ownerPhone: string | null;
            ownerEmail: string | null;
            ownerUserId: string | null;
            ownerRemovedAt: Date | null;
            notes: string | null;
            status: "ACTIVE" | "INACTIVE" | "BLACKLISTED";
            createdAt: Date;
            updatedAt: Date;
        } | null;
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
            vehicleType: "CAR" | "MOTORBIKE" | "TRUCK" | "BUS" | "OTHER";
            licensePlate: string;
            id?: string | undefined;
            ownerName?: string | undefined;
            ownerPhone?: string | undefined;
            ownerEmail?: string | undefined;
            notes?: string | undefined;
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
    associateTag: import("@trpc/server").TRPCMutationProcedure<{
        input: {
            vehicleId: string;
            tagCode: string;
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
    disable: import("@trpc/server").TRPCMutationProcedure<{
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
}>>;
