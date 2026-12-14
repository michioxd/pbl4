import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { eq, or, sql } from "drizzle-orm";
import bcrypt from "bcryptjs";
import { randomBytes } from "node:crypto";
import { router, publicProcedure, protectedProcedure } from "../../trpc/trpc.ts";
import { hashSessionToken, SESSION_COOKIE } from "../../trpc/context.ts";
import { config } from "../../config.ts";
import { users, sessions, auditLogs } from "../../db/schema/index.ts";

const SESSION_DURATION_SECONDS = 7 * 24 * 60 * 60;
const failures = new Map<string, { count: number; resetAt: number }>();
const registrations = new Map<string, { count: number; resetAt: number }>();

// ponytail: single-process account throttling; add a trusted-proxy IP limiter for multi-instance deployment.
function clientKey(username: string): string {
    return username.toLowerCase();
}

function checkRateLimit(
    key: string,
    store = failures,
    message = "Thử đăng nhập quá nhiều lần, vui lòng thử lại sau",
): void {
    const now = Date.now();
    const entry = store.get(key);
    if (!entry || entry.resetAt <= now) return;
    if (entry.count >= 10) throw new TRPCError({ code: "TOO_MANY_REQUESTS", message });
}

function failed(key: string, store = failures): void {
    const now = Date.now();
    const entry = store.get(key);
    store.set(
        key,
        !entry || entry.resetAt <= now
            ? { count: 1, resetAt: now + 15 * 60_000 }
            : { ...entry, count: entry.count + 1 },
    );
    if (store.size > 10_000) {
        for (const [k, value] of store) if (value.resetAt <= now) store.delete(k);
        while (store.size > 10_000) store.delete(store.keys().next().value!);
    }
}

function setSessionCookie(headers: Headers, token: string, maxAge: number): void {
    headers.append(
        "Set-Cookie",
        `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${config.production ? "; Secure" : ""}`,
    );
}

const duplicateAccount = (field: "username" | "email") =>
    new TRPCError({
        code: "CONFLICT",
        message: field === "username" ? "Tên đăng nhập đã được sử dụng" : "Email đã được sử dụng",
    });

const registerInput = z.object({
    username: z
        .string()
        .trim()
        .min(3, "Tên đăng nhập phải có ít nhất 3 ký tự")
        .max(64, "Tên đăng nhập tối đa 64 ký tự")
        .regex(/^[a-zA-Z0-9._-]+$/, "Tên đăng nhập chỉ gồm chữ không dấu, số và các ký tự . _ -"),
    password: z.string().min(8, "Mật khẩu phải có ít nhất 8 ký tự").max(256, "Mật khẩu tối đa 256 ký tự"),
    fullName: z.string().trim().min(1, "Vui lòng nhập họ tên").max(128, "Họ tên tối đa 128 ký tự"),
    email: z.string().trim().toLowerCase().email("Email không hợp lệ").max(128, "Email tối đa 128 ký tự"),
    phone: z
        .string()
        .trim()
        .regex(/^\+?[0-9]{9,15}$/, "Số điện thoại không hợp lệ"),
});

export const authRouter = router({
    // The role is fixed server-side; the input schema has no role field and zod strips unknown keys.
    register: publicProcedure.input(registerInput).mutation(async ({ ctx, input }) => {
        const key = ctx.clientIp ?? "unknown";
        checkRateLimit(key, registrations, "Đăng ký quá nhiều lần, vui lòng thử lại sau");
        failed(key, registrations);
        const [taken] = await ctx.db
            .select({ username: users.username })
            .from(users)
            .where(
                or(
                    sql`lower(${users.username}) = ${input.username.toLowerCase()}`,
                    sql`lower(${users.email}) = ${input.email}`,
                ),
            )
            .limit(1);
        if (taken)
            throw duplicateAccount(
                taken.username.toLowerCase() === input.username.toLowerCase() ? "username" : "email",
            );
        const passwordHash = await bcrypt.hash(input.password, 12);
        const token = randomBytes(32).toString("base64url");
        const expiresAt = new Date(Date.now() + SESSION_DURATION_SECONDS * 1000);
        let user;
        try {
            user = await ctx.db.transaction(async (tx) => {
                const [created] = await tx
                    .insert(users)
                    .values({
                        username: input.username,
                        passwordHash,
                        fullName: input.fullName,
                        email: input.email,
                        phone: input.phone,
                        role: "CUSTOMER",
                    })
                    .returning({ id: users.id, username: users.username, fullName: users.fullName, role: users.role });
                await tx.insert(sessions).values({ userId: created!.id, token: hashSessionToken(token), expiresAt });
                await tx.insert(auditLogs).values({
                    actorId: created!.id,
                    actorUsername: created!.username,
                    action: "auth.register",
                    resourceType: "user",
                    resourceId: created!.id,
                });
                return created!;
            });
        } catch (error) {
            const { code, constraint_name: constraint } = error as { code?: string; constraint_name?: string };
            if (code === "23505") throw duplicateAccount(constraint?.includes("email") ? "email" : "username");
            throw error;
        }
        setSessionCookie(ctx.resHeaders, token, SESSION_DURATION_SECONDS);
        return { user };
    }),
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
    me: protectedProcedure.query(async ({ ctx }) => {
        const [wallet] =
            ctx.user.role === "CUSTOMER"
                ? await ctx.db.select({ balanceVnd: users.balanceVnd }).from(users).where(eq(users.id, ctx.user.id))
                : [];
        return {
            id: ctx.user.id,
            username: ctx.user.username,
            fullName: ctx.user.fullName,
            role: ctx.user.role,
            balanceVnd: wallet?.balanceVnd ?? null,
        };
    }),
});
