import type { FetchCreateContextFnOptions } from "@trpc/server/adapters/fetch";
import { db } from "../db/client.ts";
import type { IncomingMessage } from "node:http";
import type { CreateExpressContextOptions } from "@trpc/server/adapters/express";
export declare const SESSION_COOKIE = "session";
export declare const hashSessionToken: (token: string) => string;
export interface AuthUser {
    id: string;
    username: string;
    fullName: string;
    role: "ADMIN" | "OPERATOR" | "VIEWER" | "CUSTOMER";
}
export type SessionUser = AuthUser;
export interface Context {
    db: typeof db;
    user: AuthUser | null;
    sessionHash: string | null;
    clientIp?: string;
    req: Request;
    resHeaders: Headers;
}
export declare function createContext({ req, resHeaders }: FetchCreateContextFnOptions): Promise<Context>;
export declare function createWebSocketContext(req: IncomingMessage): Promise<Context>;
export declare function expressResponseMeta({ ctx }: {
    ctx?: Context;
}): {
    headers: Headers | undefined;
};
export declare function createExpressContext({ req }: CreateExpressContextOptions): Promise<Context>;
