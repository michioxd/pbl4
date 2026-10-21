import type { FetchCreateContextFnOptions } from "@trpc/server/adapters/fetch";
import { and, eq, gt } from "drizzle-orm";
import { createHash } from "node:crypto";
import { db } from "../db/client.ts";
import { sessions, users } from "../db/schema/index.ts";

export const SESSION_COOKIE = "session";
export const hashSessionToken = (token: string) => createHash("sha256").update(token).digest("hex");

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

function cookieValue(header: string, name: string): string | null {
    for (const part of header.split(";")) {
        const [key, ...value] = part.trim().split("=");
        if (key === name) {
            try {
                return decodeURIComponent(value.join("="));
            } catch {
                return null;
            }
        }
    }
    return null;
}

export async function createContext({ req, resHeaders }: FetchCreateContextFnOptions): Promise<Context> {
    let user: AuthUser | null = null;
    const token = cookieValue(req.headers.get("cookie") ?? "", SESSION_COOKIE);
    const sessionHash = token ? hashSessionToken(token) : null;

    if (sessionHash) {
        const [row] = await db
            .select({ userId: sessions.userId, username: users.username, fullName: users.fullName, role: users.role })
            .from(sessions)
            .innerJoin(users, eq(sessions.userId, users.id))
            .where(and(eq(sessions.token, sessionHash), gt(sessions.expiresAt, new Date()), eq(users.isActive, true)))
            .limit(1);
        if (row)
            user = {
                id: row.userId,
                username: row.username,
                fullName: row.fullName,
                role: row.role as AuthUser["role"],
            };
    }

    return { db, user, sessionHash, req, resHeaders };
}
