import { z } from "zod";
export declare const authRouter: import("@trpc/server").TRPCBuiltRouter<{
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
    register: import("@trpc/server").TRPCMutationProcedure<{
        input: {
            username: string;
            fullName: string;
            email: string;
            phone: string;
            password: string;
        };
        output: {
            user: {
                id: string;
                username: string;
                fullName: string;
                role: "ADMIN" | "OPERATOR" | "VIEWER" | "CUSTOMER";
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
    login: import("@trpc/server").TRPCMutationProcedure<{
        input: {
            username: string;
            password: string;
        };
        output: {
            user: {
                id: string;
                username: string;
                fullName: string;
                role: "ADMIN" | "OPERATOR" | "VIEWER" | "CUSTOMER";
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
    logout: import("@trpc/server").TRPCMutationProcedure<{
        input: void;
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
    me: import("@trpc/server").TRPCQueryProcedure<{
        input: void;
        output: {
            id: string;
            username: string;
            fullName: string;
            role: "ADMIN" | "OPERATOR" | "VIEWER" | "CUSTOMER";
            balanceVnd: number | null;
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
