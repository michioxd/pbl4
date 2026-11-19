import type { FetchCreateContextFnOptions } from "@trpc/server/adapters/fetch";
import { and, eq, gt } from "drizzle-orm";
import { createHash } from "node:crypto";
import { db } from "../db/client.ts";
import { sessions, users } from "../db/schema/index.ts";
import type { IncomingMessage } from "node:http";
import type { CreateExpressContextOptions } from "@trpc/server/adapters/express";

export const SESSION_COOKIE = "session";
export const hashSessionToken = (token: string) => createHash("sha256").update(token).digest("hex");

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

function readCookie(header: string | null, name: string): string | null {
    if (!header) return null;
    for (const part of header.split(";")) {
        const [rawKey, ...rest] = part.trim().split("=");
        if (rawKey === name) {
            try {
                return decodeURIComponent(rest.join("="));
            } catch {
                return null;
            }
        }
    }
    return null;
}

export async function createContext({ req, resHeaders }: FetchCreateContextFnOptions): Promise<Context> {
    const token = readCookie(req.headers.get("cookie"), SESSION_COOKIE);
    if (!token) return { db, user: null, sessionHash: null, req, resHeaders };
    const sessionHash = hashSessionToken(token);
    const [row] = await db
        .select({
            id: users.id,
            username: users.username,
            fullName: users.fullName,
            role: users.role,
            isActive: users.isActive,
        })
        .from(sessions)
        .innerJoin(users, eq(sessions.userId, users.id))
        .where(and(eq(sessions.token, sessionHash), gt(sessions.expiresAt, new Date())))
        .limit(1);

    const user =
        row && row.isActive ? { id: row.id, username: row.username, fullName: row.fullName, role: row.role } : null;

    return { db, user, sessionHash, req, resHeaders };
}

export async function createWebSocketContext(req: IncomingMessage): Promise<Context> {
    const headers = new Headers();
    if (req.headers.cookie) headers.set("cookie", req.headers.cookie);
    return createContext({
        req: new Request("http://localhost/trpc", { headers }),
        resHeaders: headers,
        info: {} as FetchCreateContextFnOptions["info"],
    });
}

export function expressResponseMeta({ ctx }: { ctx?: Context }) {
    return { headers: ctx?.resHeaders };
}

export async function createExpressContext({ req }: CreateExpressContextOptions): Promise<Context> {
    const headers = new Headers();
    for (const [key, value] of Object.entries(req.headers)) {
        if (typeof value === "string") headers.set(key, value);
        else if (Array.isArray(value)) headers.set(key, value.join(", "));
    }
    const context = await createContext({
        req: new Request(`${req.protocol}://${req.get("host")}${req.originalUrl}`, {
            method: req.method,
            headers,
        }),
        resHeaders: new Headers(),
        info: {} as FetchCreateContextFnOptions["info"],
    });
    // The socket address, never X-Forwarded-For: clients can forge that header without a trusted proxy.
    return { ...context, clientIp: req.socket.remoteAddress };
}
