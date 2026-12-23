import { z } from "zod";
import { desc, count, ilike, and, gte, lte } from "drizzle-orm";
import { router, adminProcedure } from "../../trpc/trpc.ts";
import { auditLogs, users } from "../../db/schema/index.ts";
import { usersRouter } from "../users/router.ts";

export const adminRouter = router({
    users: usersRouter.list,
    saveUser: usersRouter.saveUser,
    topUpWallet: usersRouter.topUpWallet,

    audit: adminProcedure
        .input(
            z.object({
                search: z.string().optional(),
                page: z.number().int().min(1).default(1),
                from: z.string().datetime({ offset: true }).optional(),
                to: z.string().datetime({ offset: true }).optional(),
            }),
        )
        .query(async ({ ctx, input }) => {
            const offset = (input.page - 1) * 20;
            const where = and(
                input.search ? ilike(auditLogs.action, `%${input.search}%`) : undefined,
                input.from ? gte(auditLogs.createdAt, new Date(input.from)) : undefined,
                input.to ? lte(auditLogs.createdAt, new Date(input.to)) : undefined,
            );
            const [items, totals] = await Promise.all([
                ctx.db
                    .select()
                    .from(auditLogs)
                    .where(where)
                    .orderBy(desc(auditLogs.createdAt))
                    .limit(20)
                    .offset(offset),
                ctx.db.select({ total: count() }).from(auditLogs).where(where),
            ]);
            return { items, total: Number(totals[0]?.total ?? 0) };
        }),
});
