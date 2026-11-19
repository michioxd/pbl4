import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { eq, ilike, inArray, count, desc, and } from "drizzle-orm";
import { router, staffProcedure, operatorProcedure } from "../../trpc/trpc.ts";
import { vehicles, rfidTags } from "../../db/schema/index.ts";
import { hardwareController } from "../../integrations/devices/hardware-controller.ts";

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
                ctx.db.select().from(vehicles).where(where).orderBy(desc(vehicles.createdAt)).limit(20).offset(offset),
                ctx.db.select({ total: count() }).from(vehicles).where(where),
            ]);
            const tags = items.length
                ? await ctx.db
                      .select()
                      .from(rfidTags)
                      .where(inArray(rfidTags.vehicleId, items.map((v) => v.id)))
                : [];
            const tagsByVehicle = new Map<string, string[]>();
            for (const tag of tags) {
                if (!tag.isActive) continue;
                const list = tagsByVehicle.get(tag.vehicleId) ?? [];
                list.push(tag.tagCode);
                tagsByVehicle.set(tag.vehicleId, list);
            }
            return {
                items: items.map((v) => ({
                    ...v,
                    rfidTags: tagsByVehicle.get(v.id) ?? [],
                })),
                total: Number(totals[0]?.total ?? 0),
            };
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
                tagCode: z.string().trim().max(64).optional(),
            }),
        )
        .mutation(async ({ ctx, input }) => {
            const normalizedPlate = normalizePlate(input.licensePlate);
            const cleanTag = input.tagCode?.trim().toUpperCase() || "";
            const { id, tagCode: _rawTag, ...data } = input;
            const [duplicate] = await ctx.db
                .select({ id: vehicles.id })
                .from(vehicles)
                .where(eq(vehicles.normalizedPlate, normalizedPlate));
            if (duplicate && duplicate.id !== id)
                throw new TRPCError({ code: "CONFLICT", message: "Biển số xe đã tồn tại trong hệ thống" });

            if (cleanTag) {
                const [existingTag] = await ctx.db
                    .select()
                    .from(rfidTags)
                    .where(ilike(rfidTags.tagCode, cleanTag))
                    .limit(1);
                if (existingTag && existingTag.vehicleId !== id) {
                    throw new TRPCError({ code: "CONFLICT", message: "Thẻ RFID này đã được liên kết với xe khác" });
                }
            }

            let vehicleId = id;
            if (id) {
                await ctx.db
                    .update(vehicles)
                    .set({ ...data, normalizedPlate, updatedAt: new Date() })
                    .where(eq(vehicles.id, id));
                await audit(ctx, "vehicle.update", "vehicle", id);
            } else {
                const [row] = await ctx.db
                    .insert(vehicles)
                    .values({ ...data, normalizedPlate })
                    .returning({ id: vehicles.id });
                vehicleId = row!.id;
                await audit(ctx, "vehicle.create", "vehicle", vehicleId);
            }

            if (cleanTag && vehicleId) {
                const [existingTag] = await ctx.db
                    .select()
                    .from(rfidTags)
                    .where(ilike(rfidTags.tagCode, cleanTag))
                    .limit(1);
                if (existingTag && existingTag.vehicleId !== vehicleId) {
                    throw new TRPCError({ code: "CONFLICT", message: "Thẻ RFID này đã được liên kết với xe khác" });
                }
                if (id) {
                    const currentTags = await ctx.db
                        .select()
                        .from(rfidTags)
                        .where(eq(rfidTags.vehicleId, vehicleId));
                    if (!existingTag && currentTags.length === 1) {
                        await ctx.db
                            .update(rfidTags)
                            .set({ tagCode: cleanTag, isActive: true })
                            .where(eq(rfidTags.id, currentTags[0]!.id));
                    } else if (!existingTag) {
                        await ctx.db.insert(rfidTags).values({ vehicleId, tagCode: cleanTag, isActive: true });
                    } else if (!existingTag.isActive) {
                        await ctx.db.update(rfidTags).set({ isActive: true }).where(eq(rfidTags.id, existingTag.id));
                    }
                } else if (!existingTag) {
                    await ctx.db.insert(rfidTags).values({ vehicleId, tagCode: cleanTag, isActive: true });
                }
                await audit(ctx, "vehicle.tag", "vehicle", vehicleId);
            }

            return { id: vehicleId! };
        }),

    associateTag: operatorProcedure
        .input(z.object({ vehicleId: z.string().uuid(), tagCode: z.string().trim().min(1).max(64) }))
        .mutation(async ({ ctx, input }) => {
            const cleanTag = input.tagCode.trim().toUpperCase();
            const [vehicle] = await ctx.db
                .select({ id: vehicles.id })
                .from(vehicles)
                .where(eq(vehicles.id, input.vehicleId));
            if (!vehicle) throw new TRPCError({ code: "NOT_FOUND", message: "Không tìm thấy xe" });
            const [tag] = await ctx.db.select().from(rfidTags).where(ilike(rfidTags.tagCode, cleanTag));
            if (tag && tag.vehicleId !== input.vehicleId)
                throw new TRPCError({ code: "CONFLICT", message: "Thẻ đã được liên kết với xe khác" });
            if (!tag) await ctx.db.insert(rfidTags).values({ vehicleId: input.vehicleId, tagCode: cleanTag });
            else if (!tag.isActive) await ctx.db.update(rfidTags).set({ isActive: true }).where(eq(rfidTags.id, tag.id));
            await audit(ctx, "vehicle.tag", "vehicle", input.vehicleId);
            return { ok: true };
        }),

    startRfidScan: operatorProcedure.mutation(() => hardwareController.startRfidEnrollment(30000)),

    cancelRfidScan: operatorProcedure.mutation(() => hardwareController.cancelRfidEnrollment()),

    disable: operatorProcedure.input(z.object({ id: z.string().uuid() })).mutation(async ({ ctx, input }) => {
        await ctx.db
            .update(vehicles)
            .set({ status: "INACTIVE", updatedAt: new Date() })
            .where(eq(vehicles.id, input.id));
        await audit(ctx, "vehicle.disable", "vehicle", input.id);
        return { ok: true };
    }),
});
