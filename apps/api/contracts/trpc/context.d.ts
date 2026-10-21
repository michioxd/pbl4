import type { FetchCreateContextFnOptions } from "@trpc/server/adapters/fetch";
import { db } from "../db/client.ts";
export declare const SESSION_COOKIE = "session";
export declare const hashSessionToken: (token: string) => string;
export interface AuthUser {
    id: string;
    username: string;
    fullName: string;
    role: "ADMIN" | "OPERATOR" | "VIEWER";
}
export interface Context {
    db: typeof db;
    user: AuthUser | null;
    sessionHash: string | null;
    req: Request;
    resHeaders: Headers;
}
export declare function createContext({ req, resHeaders }: FetchCreateContextFnOptions): Promise<Context>;
