import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { eq } from "drizzle-orm";
import bcrypt from "bcryptjs";
import { randomBytes } from "node:crypto";
import { router, publicProcedure, protectedProcedure } from "../../trpc/trpc.ts";
import { hashSessionToken, SESSION_COOKIE } from "../../trpc/context.ts";
import { config } from "../../config.ts";
import { users, sessions, auditLogs } from "../../db/schema/index.ts";

const SESSION_DURATION_SECONDS = 7 * 24 * 60 * 60;
const failures = new Map<string, { count: number; resetAt: number }>();

// ponytail: single-process account throttling; add a trusted-proxy IP limiter for multi-instance deployment.
function clientKey(username: string): string {
    return username.toLowerCase();
}

function checkRateLimit(key: string): void {
    const now = Date.now();
    const entry = failures.get(key);
    if (!entry || entry.resetAt <= now) return;
    if (entry.count >= 10)
        throw new TRPCError({
            code: "TOO_MANY_REQUESTS",
            message: "Thử đăng nhập quá nhiều lần, vui lòng thử lại sau",
        });
}

function failed(key: string): void {
    const now = Date.now();
    const entry = failures.get(key);
    failures.set(
        key,
        !entry || entry.resetAt <= now
            ? { count: 1, resetAt: now + 15 * 60_000 }
            : { ...entry, count: entry.count + 1 },
    );
    if (failures.size > 10_000) {
        for (const [k, value] of failures) if (value.resetAt <= now) failures.delete(k);
        while (failures.size > 10_000) failures.delete(failures.keys().next().value!);
    }
}

function setSessionCookie(headers: Headers, token: string, maxAge: number): void {
    headers.append(
        "Set-Cookie",
        `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${config.production ? "; Secure" : ""}`,
    );
}

export const authRouter = router({
    login: publicProcedure
        .input(z.object({ username: z.string().trim().min(1).max(64), password: z.string().min(1).max(256) }))
        .mutation(async ({ ctx, input }) => {
            const key = clientKey(input.username);
            checkRateLimit(key);
            const [user] = await ctx.db.select().from(users).where(eq(users.username, input.username)).limit(1);
            if (!user || !user.isActive || !(await bcrypt.compare(input.password, user.passwordHash))) {
                failed(key);
                throw new TRPCError({ code: "UNAUTHORIZED", message: "Tên đăng nhập hoặc mật khẩu không đúng" });
            }
            failures.delete(key);
            const token = randomBytes(32).toString("base64url");
            const expiresAt = new Date(Date.now() + SESSION_DURATION_SECONDS * 1000);
            await ctx.db.insert(sessions).values({ userId: user.id, token: hashSessionToken(token), expiresAt });
            await ctx.db.insert(auditLogs).values({
                actorId: user.id,
                actorUsername: user.username,
                action: "auth.login",
                resourceType: "user",
                resourceId: user.id,
            });
            setSessionCookie(ctx.resHeaders, token, SESSION_DURATION_SECONDS);
            return { user: { id: user.id, username: user.username, fullName: user.fullName, role: user.role } };
        }),
    logout: protectedProcedure.mutation(async ({ ctx }) => {
        if (ctx.sessionHash) await ctx.db.delete(sessions).where(eq(sessions.token, ctx.sessionHash));
        setSessionCookie(ctx.resHeaders, "", 0);
        return { ok: true };
    }),
    me: protectedProcedure.query(({ ctx }) => ({
        id: ctx.user.id,
        username: ctx.user.username,
        fullName: ctx.user.fullName,
        role: ctx.user.role,
    })),
});
