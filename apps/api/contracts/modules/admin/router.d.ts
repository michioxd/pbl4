import { z } from "zod";
export declare const adminRouter: import("@trpc/server").TRPCBuiltRouter<{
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
    users: import("@trpc/server").TRPCQueryProcedure<{
        input: {
            search?: string | undefined;
            limit?: number | undefined;
            page?: number | undefined;
        };
        output: {
            items: {
                id: string;
                username: string;
                fullName: string;
                email: string | null;
                role: "ADMIN" | "OPERATOR" | "VIEWER" | "CUSTOMER";
                isActive: boolean;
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
    saveUser: import("@trpc/server").TRPCMutationProcedure<{
        input: {
            role: "ADMIN" | "OPERATOR" | "VIEWER" | "CUSTOMER";
            username: string;
            fullName: string;
            id?: string | undefined;
            email?: string | undefined;
            isActive?: boolean | undefined;
            password?: string | undefined;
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
    audit: import("@trpc/server").TRPCQueryProcedure<{
        input: {
            search?: string | undefined;
            from?: string | undefined;
            to?: string | undefined;
            page?: number | undefined;
        };
        output: {
            items: {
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
