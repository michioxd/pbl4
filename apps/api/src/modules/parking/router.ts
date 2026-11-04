import { z } from "zod";
import { and, eq, sql } from "drizzle-orm";
import { router, protectedProcedure, adminProcedure } from "../../trpc/trpc.ts";
import { parkingLots, parkingZones, parkingSpaces, pricingRules } from "../../db/schema/index.ts";
import { TRPCError } from "@trpc/server";

import { audit } from "../audit.ts";
import { addSpace, removeSpace } from "./spaces.ts";
import { saveZone, removeZone } from "./zones.ts";

export const parkingRouter = router({
    get: protectedProcedure.query(async ({ ctx }) => {
        const [site] = await ctx.db.select().from(parkingLots).limit(1);
        if (!site)
            throw new TRPCError({
                code: "NOT_FOUND",
                message: "Chưa cấu hình bãi đỗ xe. Vui lòng chạy dữ liệu khởi tạo.",
            });
        const zones = await ctx.db.select().from(parkingZones).where(eq(parkingZones.lotId, site.id));
        const spaces = await ctx.db
            .select()
            .from(parkingSpaces)
            .where(sql`zone_id IN (SELECT id FROM parking_zones WHERE lot_id = ${site.id})`);
        return {
            ...site,
            totalSpaces: spaces.length,
            zones,
            spaces,
            occupancy: {
                total: spaces.length,
                available: spaces.filter((s) => s.status === "AVAILABLE").length,
                occupied: spaces.filter((s) => s.status === "OCCUPIED").length,
                reserved: spaces.filter((s) => s.status === "RESERVED").length,
                maintenance: spaces.filter((s) => s.status === "MAINTENANCE").length,
            },
        };
    }),

    save: adminProcedure
        .input(
            z.object({
                name: z.string().trim().min(1).max(128),
                address: z.string().max(500).optional(),
                isActive: z.boolean().default(true),
            }),
        )
        .mutation(async ({ ctx, input }) => {
            const [site] = await ctx.db.select({ id: parkingLots.id }).from(parkingLots).limit(1);
            if (!site)
                throw new TRPCError({
                    code: "NOT_FOUND",
                    message: "Chưa cấu hình bãi đỗ xe. Vui lòng chạy dữ liệu khởi tạo.",
                });
            await ctx.db
                .update(parkingLots)
                .set({ ...input, updatedAt: new Date() })
                .where(eq(parkingLots.id, site.id));
            await audit(ctx, "parking.save", "parking_lot", site.id);
            return { id: site.id };
        }),

    addSpace: adminProcedure
        .input(
            z.object({
                zoneId: z.string().uuid(),
                code: z.string().trim().min(1).max(32),
                vehicleType: z.enum(["CAR", "MOTORBIKE", "TRUCK", "BUS", "OTHER"]),
            }),
        )
        .mutation(({ ctx, input }) => addSpace(ctx, input)),

    removeSpace: adminProcedure
        .input(z.object({ id: z.string().uuid() }))
        .mutation(({ ctx, input }) => removeSpace(ctx, input.id)),

    saveZone: adminProcedure
        .input(
            z.object({
                id: z.string().uuid().optional(),
                name: z.string().trim().min(1).max(64),
                floor: z.number().int().min(-20).max(200),
            }),
        )
        .mutation(({ ctx, input }) => saveZone(ctx, input)),

    removeZone: adminProcedure
        .input(z.object({ id: z.string().uuid() }))
        .mutation(({ ctx, input }) => removeZone(ctx, input.id)),

    pricingRules: protectedProcedure.query(async ({ ctx }) => {
        const [site] = await ctx.db.select({ id: parkingLots.id }).from(parkingLots).limit(1);
        return site
            ? ctx.db
                  .select()
                  .from(pricingRules)
                  .where(and(eq(pricingRules.lotId, site.id), eq(pricingRules.isActive, true)))
            : [];
    }),

    savePricingRule: adminProcedure
        .input(
            z.object({
                id: z.string().uuid().optional(),
                name: z.string().min(1),
                vehicleType: z.enum(["CAR", "MOTORBIKE", "TRUCK", "BUS", "OTHER"]),
                baseFeeVnd: z.number().int().nonnegative(),
                baseMinutes: z.number().int().positive(),
                additionalFeeVnd: z.number().int().nonnegative(),
                additionalMinutes: z.number().int().positive(),
                maxDailyFeeVnd: z.number().int().nonnegative().nullable(),
                isActive: z.boolean().default(true),
            }),
        )
        .mutation(async ({ ctx, input }) => {
            const { id, ...data } = input;
            const [site] = await ctx.db.select({ id: parkingLots.id }).from(parkingLots).limit(1);
            if (!site) throw new TRPCError({ code: "NOT_FOUND", message: "Chưa cấu hình bãi đỗ xe" });
            const row = await ctx.db.transaction(async (tx) => {
                if (id)
                    await tx
                        .update(pricingRules)
                        .set({ isActive: false, updatedAt: new Date() })
                        .where(eq(pricingRules.id, id));
                const [created] = await tx
                    .insert(pricingRules)
                    .values({ ...data, lotId: site.id })
                    .returning({ id: pricingRules.id });
                return created!;
            });
            await audit(ctx, "pricing.save", "pricing_rule", row!.id);
            return { id: row!.id };
        }),

    removePricingRule: adminProcedure
        .input(z.object({ id: z.string().uuid() }))
        .mutation(async ({ ctx, input }) => {
            const [deleted] = await ctx.db
                .delete(pricingRules)
                .where(eq(pricingRules.id, input.id))
                .returning({ id: pricingRules.id, name: pricingRules.name });
            if (!deleted) throw new TRPCError({ code: "NOT_FOUND", message: "Không tìm thấy biểu phí cần xóa" });
            await audit(ctx, "pricing.remove", "pricing_rule", deleted.id, `Xóa biểu phí ${deleted.name}`);
            return { ok: true, id: deleted.id };
        }),
});
