import { TRPCError } from "@trpc/server";
import { and, count, eq, sql } from "drizzle-orm";
import type { Context } from "../../trpc/context.ts";
import { auditLogs, parkingLots, parkingSpaces, parkingZones } from "../../db/schema/index.ts";
import { hardwareController } from "../../integrations/devices/hardware-controller.ts";

export async function saveZone(ctx: Context, input: { id?: string; name: string; floor: number }) {
    return ctx.db.transaction(async (tx) => {
        if (input.id) await tx.execute(sql`SELECT id FROM parking_zones WHERE id=${input.id} FOR UPDATE`);
        const [site] = await tx.select({ id: parkingLots.id }).from(parkingLots).limit(1).for("update");
        if (!site) throw new TRPCError({ code: "NOT_FOUND", message: "Chưa cấu hình bãi đỗ xe" });
        const [duplicate] = await tx
            .select({ id: parkingZones.id })
            .from(parkingZones)
            .where(and(eq(parkingZones.lotId, site.id), sql`lower(${parkingZones.name}) = lower(${input.name})`));
        if (duplicate && duplicate.id !== input.id)
            throw new TRPCError({ code: "CONFLICT", message: "Tên khu vực đã tồn tại" });
        const [zone] = input.id
            ? await tx
                  .update(parkingZones)
                  .set({ name: input.name, floor: input.floor })
                  .where(and(eq(parkingZones.id, input.id), eq(parkingZones.lotId, site.id)))
                  .returning({ id: parkingZones.id })
            : await tx
                  .insert(parkingZones)
                  .values({ lotId: site.id, name: input.name, floor: input.floor })
                  .returning({ id: parkingZones.id });
        if (!zone) throw new TRPCError({ code: "NOT_FOUND", message: "Không tìm thấy khu vực" });
        await tx.insert(auditLogs).values({
            actorId: ctx.user!.id,
            actorUsername: ctx.user!.username,
            action: input.id ? "parking.zone.update" : "parking.zone.add",
            resourceType: "parking_zone",
            resourceId: zone.id,
        });
        return zone;
    });
}

export async function removeZone(ctx: Context, id: string) {
    const result = await ctx.db.transaction(async (tx) => {
        const [zone] = await tx.select().from(parkingZones).where(eq(parkingZones.id, id)).for("update");
        if (!zone) throw new TRPCError({ code: "NOT_FOUND", message: "Không tìm thấy khu vực" });

        // Chỉ cho phép xóa khi bãi đỗ có nhiều hơn 1 khu vực
        const [zoneTotals] = await tx
            .select({ total: count() })
            .from(parkingZones)
            .where(eq(parkingZones.lotId, zone.lotId));
        if (Number(zoneTotals?.total ?? 0) <= 1) {
            throw new TRPCError({
                code: "CONFLICT",
                message: "Không thể xóa khu vực duy nhất còn lại của bãi đỗ xe.",
            });
        }

        // Xóa tất cả các chỗ đỗ thuộc khu vực này và xóa khu vực
        await tx.delete(parkingSpaces).where(eq(parkingSpaces.zoneId, id));
        await tx.delete(parkingZones).where(eq(parkingZones.id, id));

        // Cập nhật lại tổng số chỗ đỗ của bãi xe
        await tx
            .update(parkingLots)
            .set({
                totalSpaces: sql`(SELECT count(*)::int FROM parking_spaces s JOIN parking_zones z ON s.zone_id = z.id WHERE z.lot_id = ${zone.lotId})`,
                updatedAt: new Date(),
            })
            .where(eq(parkingLots.id, zone.lotId));

        await tx.insert(auditLogs).values({
            actorId: ctx.user!.id,
            actorUsername: ctx.user!.username,
            action: "parking.zone.remove",
            resourceType: "parking_zone",
            resourceId: id,
            reason: `Xóa khu vực ${zone.name}`,
        });
        return { ok: true };
    });

    await hardwareController.syncSlotSensorsFromDb().catch(() => {});
    await hardwareController.refreshIdleDisplays().catch(() => {});
    return result;
}
