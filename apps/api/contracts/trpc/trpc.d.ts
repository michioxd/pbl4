import type { Context } from "./context.ts";
export declare const router: import("@trpc/server").TRPCRouterBuilder<{
    ctx: Context;
    meta: object;
    errorShape: {
        message: string;
        data: {
            stack: undefined;
            zodError: import("zod").typeToFlattenedError<any, string> | null;
            code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
            httpStatus: number;
            path?: string;
        };
        code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
    };
    transformer: false;
}>;
export declare const publicProcedure: import("@trpc/server").TRPCProcedureBuilder<Context, object, object, import("@trpc/server").TRPCUnsetMarker, import("@trpc/server").TRPCUnsetMarker, import("@trpc/server").TRPCUnsetMarker, import("@trpc/server").TRPCUnsetMarker, false, {
    message: string;
    data: {
        stack: undefined;
        zodError: import("zod").typeToFlattenedError<any, string> | null;
        code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
        httpStatus: number;
        path?: string;
    };
    code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
}>;
export declare const protectedProcedure: import("@trpc/server").TRPCProcedureBuilder<Context, object, {
    user: import("./context.ts").AuthUser;
    req: Request;
    resHeaders: Headers;
    db: import("drizzle-orm/postgres-js").PostgresJsDatabase<typeof import("../db/schema/index.ts")> & {
        $client: import("postgres").Sql<{}>;
    };
    sessionHash: string | null;
    clientIp: string | undefined;
}, import("@trpc/server").TRPCUnsetMarker, import("@trpc/server").TRPCUnsetMarker, import("@trpc/server").TRPCUnsetMarker, import("@trpc/server").TRPCUnsetMarker, false, {
    message: string;
    data: {
        stack: undefined;
        zodError: import("zod").typeToFlattenedError<any, string> | null;
        code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
        httpStatus: number;
        path?: string;
    };
    code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
}>;
export declare const adminProcedure: import("@trpc/server").TRPCProcedureBuilder<Context, object, {
    user: import("./context.ts").AuthUser;
    req: Request;
    resHeaders: Headers;
    db: import("drizzle-orm/postgres-js").PostgresJsDatabase<typeof import("../db/schema/index.ts")> & {
        $client: import("postgres").Sql<{}>;
    };
    sessionHash: string | null;
    clientIp: string | undefined;
}, import("@trpc/server").TRPCUnsetMarker, import("@trpc/server").TRPCUnsetMarker, import("@trpc/server").TRPCUnsetMarker, import("@trpc/server").TRPCUnsetMarker, false, {
    message: string;
    data: {
        stack: undefined;
        zodError: import("zod").typeToFlattenedError<any, string> | null;
        code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
        httpStatus: number;
        path?: string;
    };
    code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
}>;
export declare const staffProcedure: import("@trpc/server").TRPCProcedureBuilder<Context, object, {
    user: import("./context.ts").AuthUser;
    req: Request;
    resHeaders: Headers;
    db: import("drizzle-orm/postgres-js").PostgresJsDatabase<typeof import("../db/schema/index.ts")> & {
        $client: import("postgres").Sql<{}>;
    };
    sessionHash: string | null;
    clientIp: string | undefined;
}, import("@trpc/server").TRPCUnsetMarker, import("@trpc/server").TRPCUnsetMarker, import("@trpc/server").TRPCUnsetMarker, import("@trpc/server").TRPCUnsetMarker, false, {
    message: string;
    data: {
        stack: undefined;
        zodError: import("zod").typeToFlattenedError<any, string> | null;
        code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
        httpStatus: number;
        path?: string;
    };
    code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
}>;
export declare const operatorProcedure: import("@trpc/server").TRPCProcedureBuilder<Context, object, {
    user: import("./context.ts").AuthUser;
    req: Request;
    resHeaders: Headers;
    db: import("drizzle-orm/postgres-js").PostgresJsDatabase<typeof import("../db/schema/index.ts")> & {
        $client: import("postgres").Sql<{}>;
    };
    sessionHash: string | null;
    clientIp: string | undefined;
}, import("@trpc/server").TRPCUnsetMarker, import("@trpc/server").TRPCUnsetMarker, import("@trpc/server").TRPCUnsetMarker, import("@trpc/server").TRPCUnsetMarker, false, {
    message: string;
    data: {
        stack: undefined;
        zodError: import("zod").typeToFlattenedError<any, string> | null;
        code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
        httpStatus: number;
        path?: string;
    };
    code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
}>;
export declare const customerProcedure: import("@trpc/server").TRPCProcedureBuilder<Context, object, {
    user: import("./context.ts").AuthUser;
    req: Request;
    resHeaders: Headers;
    db: import("drizzle-orm/postgres-js").PostgresJsDatabase<typeof import("../db/schema/index.ts")> & {
        $client: import("postgres").Sql<{}>;
    };
    sessionHash: string | null;
    clientIp: string | undefined;
}, import("@trpc/server").TRPCUnsetMarker, import("@trpc/server").TRPCUnsetMarker, import("@trpc/server").TRPCUnsetMarker, import("@trpc/server").TRPCUnsetMarker, false, {
    message: string;
    data: {
        stack: undefined;
        zodError: import("zod").typeToFlattenedError<any, string> | null;
        code: import("@trpc/server").TRPC_ERROR_CODE_KEY;
        httpStatus: number;
        path?: string;
    };
    code: import("@trpc/server").TRPC_ERROR_CODE_NUMBER;
}>;
