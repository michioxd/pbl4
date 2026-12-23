import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { eq, ilike, count, desc } from "drizzle-orm";
import bcrypt from "bcryptjs";
import { router, adminProcedure } from "../../trpc/trpc.ts";
import { users } from "../../db/schema/index.ts";
import { MAX_BALANCE_VND, topUpWallet } from "../customer/wallet.ts";

const paginationInput = z.object({
    search: z.string().optional(),
    page: z.number().int().min(1).default(1),
    limit: z.number().int().min(1).max(100).default(20),
});

import { audit } from "../audit.ts";

export const usersRouter = router({
    list: adminProcedure.input(paginationInput).query(async ({ ctx, input }) => {
        const offset = (input.page - 1) * input.limit;
        const where = input.search ? ilike(users.username, `%${input.search}%`) : undefined;
        const [items, totals] = await Promise.all([
            ctx.db
                .select({
                    id: users.id,
                    username: users.username,
                    fullName: users.fullName,
                    email: users.email,
                    role: users.role,
                    isActive: users.isActive,
                    balanceVnd: users.balanceVnd,
                    createdAt: users.createdAt,
                })
                .from(users)
                .where(where)
                .orderBy(desc(users.createdAt))
                .limit(input.limit)
                .offset(offset),
            ctx.db.select({ total: count() }).from(users).where(where),
        ]);
        return { items, total: Number(totals[0]?.total ?? 0) };
    }),

    topUpWallet: adminProcedure
        .input(
            z.object({
                userId: z.string().uuid(),
                amountVnd: z.number().int().min(1000).max(MAX_BALANCE_VND),
                idempotencyKey: z.string().regex(/^[a-f0-9]{32}$/),
            }),
        )
        .mutation(({ ctx, input }) =>
            topUpWallet(ctx.db, input.userId, input.amountVnd, input.idempotencyKey, ctx.user),
        ),

    saveUser: adminProcedure
        .input(
            z.object({
                id: z.string().uuid().optional(),
                username: z.string().min(3).max(64),
                fullName: z.string().min(1).max(128),
                email: z.string().email().optional(),
                role: z.enum(["ADMIN", "OPERATOR", "VIEWER", "CUSTOMER"]),
                password: z.string().min(8).optional(),
                isActive: z.boolean().default(true),
            }),
        )
        .mutation(async ({ ctx, input }) => {
            if (input.id) {
                if (input.id === ctx.user.id && (!input.isActive || input.role !== "ADMIN"))
                    throw new TRPCError({ code: "BAD_REQUEST", message: "Không thể tự thu hồi quyền quản trị" });
                const [current] = await ctx.db.select({ role: users.role }).from(users).where(eq(users.id, input.id));
                if (!current) throw new TRPCError({ code: "NOT_FOUND", message: "Không tìm thấy người dùng" });
                if ((current.role === "CUSTOMER") !== (input.role === "CUSTOMER"))
                    throw new TRPCError({
                        code: "BAD_REQUEST",
                        message: "Không thể chuyển đổi giữa tài khoản khách hàng và nhân viên",
                    });
                const [row] = await ctx.db
                    .update(users)
                    .set({
                        fullName: input.fullName,
                        email: input.email,
                        role: input.role,
                        isActive: input.isActive,
                        updatedAt: new Date(),
                        ...(input.password ? { passwordHash: await bcrypt.hash(input.password, 12) } : {}),
                    })
                    .where(eq(users.id, input.id))
                    .returning({ id: users.id });
                if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Không tìm thấy người dùng" });
                await audit(ctx, "user.update", "user", row.id);
                return row;
            }
            if (input.role === "CUSTOMER")
                throw new TRPCError({ code: "BAD_REQUEST", message: "Tài khoản khách hàng do khách tự đăng ký" });
            if (!input.password)
                throw new TRPCError({ code: "BAD_REQUEST", message: "Mật khẩu bắt buộc khi tạo người dùng" });
            const [existing] = await ctx.db
                .select({ id: users.id })
                .from(users)
                .where(eq(users.username, input.username));
            if (existing) throw new TRPCError({ code: "CONFLICT", message: "Tên đăng nhập đã tồn tại" });
            const passwordHash = await bcrypt.hash(input.password, 12);
            const [row] = await ctx.db
                .insert(users)
                .values({
                    username: input.username,
                    passwordHash,
                    fullName: input.fullName,
                    email: input.email,
                    role: input.role,
                    isActive: input.isActive,
                })
                .returning({ id: users.id });
            await audit(ctx, "user.create", "user", row!.id);
            return { id: row!.id };
        }),
});
