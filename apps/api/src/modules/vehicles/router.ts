import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { eq, ilike, count, desc, and, getTableColumns } from "drizzle-orm";
import { router, staffProcedure, operatorProcedure } from "../../trpc/trpc.ts";
import { vehicles, rfidTags, users, parkingSessions } from "../../db/schema/index.ts";

export function normalizePlate(plate: string): string {
    return plate
        .toUpperCase()
        .replace(/[\s.\-]/g, "")
        .trim();
}

import { audit } from "../audit.ts";

export const vehiclesRouter = router({
    list: staffProcedure
        .input(
            z.object({
                search: z.string().optional(),
                page: z.number().int().min(1).default(1),
                status: z.enum(["ACTIVE", "INACTIVE", "BLACKLISTED"]).optional(),
            }),
        )
        .query(async ({ ctx, input }) => {
            const offset = (input.page - 1) * 20;
            const conditions = [];
            if (input.search) conditions.push(ilike(vehicles.licensePlate, `%${input.search}%`));
            if (input.status) conditions.push(eq(vehicles.status, input.status));
            const where = conditions.length ? and(...conditions) : undefined;
            const [items, totals] = await Promise.all([
                ctx.db
                    .select({
                        ...getTableColumns(vehicles),
                        ownerAccount: { username: users.username, fullName: users.fullName },
                    })
                    .from(vehicles)
                    .leftJoin(users, eq(vehicles.ownerUserId, users.id))
                    .where(where)
                    .orderBy(desc(vehicles.createdAt))
                    .limit(20)
                    .offset(offset),
                ctx.db.select({ total: count() }).from(vehicles).where(where),
            ]);
            return { items, total: Number(totals[0]?.total ?? 0) };
        }),

    get: staffProcedure.input(z.object({ id: z.string().uuid() })).query(async ({ ctx, input }) => {
        const [vehicle] = await ctx.db.select().from(vehicles).where(eq(vehicles.id, input.id)).limit(1);
        if (!vehicle) return null;
        const tags = await ctx.db.select().from(rfidTags).where(eq(rfidTags.vehicleId, input.id));
        return { ...vehicle, rfidTags: tags };
    }),

    save: operatorProcedure
        .input(
            z.object({
                id: z.string().uuid().optional(),
                licensePlate: z
                    .string()
                    .trim()
                    .min(3)
                    .max(20)
                    .regex(/^[a-zA-Z0-9.\-\s]+$/, "Biển số xe không hợp lệ"),
                vehicleType: z.enum(["CAR", "MOTORBIKE", "TRUCK", "BUS", "OTHER"]),
                ownerName: z.string().max(128).optional(),
                ownerPhone: z.string().max(20).optional(),
                ownerEmail: z.string().email().optional(),
                notes: z.string().optional(),
            }),
        )
        .mutation(async ({ ctx, input }) => {
            const normalizedPlate = normalizePlate(input.licensePlate);
            const { id, ...data } = input;
            const [duplicate] = await ctx.db
                .select({ id: vehicles.id })
                .from(vehicles)
                .where(eq(vehicles.normalizedPlate, normalizedPlate));
            if (duplicate && duplicate.id !== id)
                throw new TRPCError({ code: "CONFLICT", message: "Biển số xe đã tồn tại trong hệ thống" });
            if (id) {
                await ctx.db
                    .update(vehicles)
                    .set({ ...data, normalizedPlate, updatedAt: new Date() })
                    .where(eq(vehicles.id, id));
                await audit(ctx, "vehicle.update", "vehicle", id);
                return { id };
            }
            // Check duplicate
            const [existing] = await ctx.db
                .select({ id: vehicles.id })
                .from(vehicles)
                .where(eq(vehicles.normalizedPlate, normalizedPlate))
                .limit(1);
            if (existing) throw new TRPCError({ code: "CONFLICT", message: "Biển số xe đã tồn tại trong hệ thống" });
            const [row] = await ctx.db
                .insert(vehicles)
                .values({ ...data, normalizedPlate })
                .returning({ id: vehicles.id });
            await audit(ctx, "vehicle.create", "vehicle", row!.id);
            return { id: row!.id };
        }),

    associateTag: operatorProcedure
        .input(z.object({ vehicleId: z.string().uuid(), tagCode: z.string().trim().min(1).max(64) }))
        .mutation(async ({ ctx, input }) => {
            const [vehicle] = await ctx.db
                .select({ id: vehicles.id })
                .from(vehicles)
                .where(eq(vehicles.id, input.vehicleId));
            if (!vehicle) throw new TRPCError({ code: "NOT_FOUND", message: "Không tìm thấy xe" });
            const [tag] = await ctx.db.select().from(rfidTags).where(eq(rfidTags.tagCode, input.tagCode));
            if (tag && tag.vehicleId !== input.vehicleId)
                throw new TRPCError({ code: "CONFLICT", message: "Thẻ đã được liên kết với xe khác" });
            if (!tag) await ctx.db.insert(rfidTags).values(input);
            await audit(ctx, "vehicle.tag", "vehicle", input.vehicleId);
            return { ok: true };
        }),
    dissociateTag: operatorProcedure
        .input(z.object({ vehicleId: z.string().uuid(), tagId: z.string().uuid() }))
        .mutation(async ({ ctx, input }) => {
            const [tag] = await ctx.db
                .delete(rfidTags)
                .where(and(eq(rfidTags.id, input.tagId), eq(rfidTags.vehicleId, input.vehicleId)))
                .returning({ tagCode: rfidTags.tagCode });
            if (!tag) throw new TRPCError({ code: "NOT_FOUND", message: "Thẻ không còn liên kết với xe này" });
            await audit(ctx, "vehicle.untag", "vehicle", input.vehicleId, tag.tagCode);
            return { ok: true };
        }),
    remove: operatorProcedure.input(z.object({ id: z.string().uuid() })).mutation(async ({ ctx, input }) => {
        await ctx.db.transaction(async (tx) => {
            const [vehicle] = await tx
                .select({ id: vehicles.id })
                .from(vehicles)
                .where(eq(vehicles.id, input.id))
                .for("update");
            if (!vehicle) throw new TRPCError({ code: "NOT_FOUND", message: "Không tìm thấy xe" });
            const [session] = await tx
                .select({ id: parkingSessions.id })
                .from(parkingSessions)
                .where(eq(parkingSessions.vehicleId, input.id))
                .limit(1);
            if (session)
                throw new TRPCError({
                    code: "CONFLICT",
                    message: "Xe đã có phiên gửi xe nên không thể xóa. Bạn có thể vô hiệu hóa xe.",
                });
            await tx.delete(vehicles).where(eq(vehicles.id, input.id));
        });
        await audit(ctx, "vehicle.delete", "vehicle", input.id);
        return { ok: true };
    }),
    disable: operatorProcedure.input(z.object({ id: z.string().uuid() })).mutation(async ({ ctx, input }) => {
        await ctx.db
            .update(vehicles)
            .set({ status: "INACTIVE", updatedAt: new Date() })
            .where(eq(vehicles.id, input.id));
        await audit(ctx, "vehicle.disable", "vehicle", input.id);
        return { ok: true };
    }),
});
