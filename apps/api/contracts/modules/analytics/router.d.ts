import { z } from "zod";
export declare const analyticsRouter: import("@trpc/server").TRPCBuiltRouter<{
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
    report: import("@trpc/server").TRPCQueryProcedure<{
        input: {
            from: string;
            to: string;
        };
        output: {
            period: {
                from: string;
                to: string;
            };
            sessions: {
                total: number;
                completed: number;
                visitors: number;
                registered: number;
            };
            revenueVnd: number;
            daily: {
                date: string;
                sessions: number;
                exits: number;
                revenueVnd: number;
                occupancy: number;
            }[];
            peakHours: {
                hour: number;
                count: number;
            }[];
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
