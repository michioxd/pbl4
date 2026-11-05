import { z } from "zod";
import { eq } from "drizzle-orm";
import { router, protectedProcedure, adminProcedure } from "../../trpc/trpc.ts";
import { systemSettings } from "../../db/schema/index.ts";

import { audit } from "../audit.ts";

export const settingsRouter = router({
    get: protectedProcedure.input(z.object({ key: z.literal("preferences") })).query(async ({ ctx, input }) => {
        const [row] = await ctx.db.select().from(systemSettings).where(eq(systemSettings.key, input.key)).limit(1);
        return row ?? null;
    }),

    save: adminProcedure
        .input(
            z.object({
                key: z.literal("preferences"),
                value: z.object({
                    siteName: z.string().trim().min(1).max(128),
                    contactPhone: z.string().max(20).optional(),
                    entryBarrierAutoCloseSeconds: z.number().int().min(0).max(600).optional(),
                    exitBarrierAutoCloseSeconds: z.number().int().min(0).max(600).optional(),
                }),
            }),
        )
        .mutation(async ({ ctx, input }) => {
            await ctx.db
                .insert(systemSettings)
                .values({ key: input.key, value: input.value as Record<string, unknown>, updatedBy: ctx.user.id })
                .onConflictDoUpdate({
                    target: systemSettings.key,
                    set: {
                        value: input.value as Record<string, unknown>,
                        updatedBy: ctx.user.id,
                        updatedAt: new Date(),
                    },
                });
            await audit(ctx, "settings.save", "settings", input.key);
            return { ok: true };
        }),
});
