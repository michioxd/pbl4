import { TRPCError } from "@trpc/server";
import { and, eq, sql } from "drizzle-orm";
import type { Context } from "../../trpc/context.ts";
import { auditLogs, parkingLots, parkingSessions, parkingSpaces, parkingZones } from "../../db/schema/index.ts";

async function updateCounts(
    tx: Parameters<Parameters<Context["db"]["transaction"]>[0]>[0],
    zoneId: string,
    lotId: string,
) {
    await tx
        .update(parkingZones)
        .set({ totalSpaces: sql`(SELECT count(*)::int FROM parking_spaces WHERE zone_id = ${zoneId})` })
        .where(eq(parkingZones.id, zoneId));
    await tx
        .update(parkingLots)
        .set({
            totalSpaces: sql`(SELECT count(*)::int FROM parking_spaces s JOIN parking_zones z ON s.zone_id=z.id WHERE z.lot_id=${lotId})`,
            updatedAt: new Date(),
        })
        .where(eq(parkingLots.id, lotId));
}

export async function addSpace(
    ctx: Context,
    input: { zoneId: string; code: string; vehicleType: "CAR" | "MOTORBIKE" | "TRUCK" | "BUS" | "OTHER" },
) {
    return ctx.db.transaction(async (tx) => {
        const [zone] = await tx.select().from(parkingZones).where(eq(parkingZones.id, input.zoneId)).for("update");
        if (!zone) throw new TRPCError({ code: "NOT_FOUND", message: "Không tìm thấy khu vực đỗ xe" });
        await tx.execute(sql`SELECT id FROM parking_lots WHERE id=${zone.lotId} FOR UPDATE`);
        const code = input.code.trim().toUpperCase();
        const [duplicate] = await tx
            .select({ id: parkingSpaces.id })
            .from(parkingSpaces)
            .where(and(eq(parkingSpaces.zoneId, zone.id), sql`upper(${parkingSpaces.code}) = ${code}`));
        if (duplicate) throw new TRPCError({ code: "CONFLICT", message: "Mã chỗ đỗ đã tồn tại trong khu vực" });
        const [space] = await tx
            .insert(parkingSpaces)
            .values({ zoneId: zone.id, code, vehicleType: input.vehicleType, status: "AVAILABLE" })
            .returning();
        await updateCounts(tx, zone.id, zone.lotId);
        await tx
            .insert(auditLogs)
            .values({
                actorId: ctx.user!.id,
                actorUsername: ctx.user!.username,
                action: "parking.space.add",
                resourceType: "parking_space",
                resourceId: space!.id,
            });
        return { id: space!.id };
    });
}

export async function removeSpace(ctx: Context, id: string) {
    return ctx.db.transaction(async (tx) => {
        const [space] = await tx.select().from(parkingSpaces).where(eq(parkingSpaces.id, id)).for("update");
        if (!space) throw new TRPCError({ code: "NOT_FOUND", message: "Không tìm thấy chỗ đỗ" });
        const [active] = await tx
            .select({ id: parkingSessions.id })
            .from(parkingSessions)
            .where(
                and(eq(parkingSessions.spaceId, id), sql`${parkingSessions.status} NOT IN ('COMPLETED','CANCELLED')`),
            )
            .limit(1);
        if (space.status !== "AVAILABLE" || active)
            throw new TRPCError({
                code: "CONFLICT",
                message: "Chỉ được xóa chỗ trống không có phiên đỗ đang hoạt động",
            });
        const [zone] = await tx.select().from(parkingZones).where(eq(parkingZones.id, space.zoneId)).for("update");
        if (!zone) throw new TRPCError({ code: "NOT_FOUND", message: "Không tìm thấy khu vực đỗ xe" });
        await tx.execute(sql`SELECT id FROM parking_lots WHERE id=${zone.lotId} FOR UPDATE`);
        await tx.delete(parkingSpaces).where(eq(parkingSpaces.id, id));
        await updateCounts(tx, zone.id, zone.lotId);
        await tx
            .insert(auditLogs)
            .values({
                actorId: ctx.user!.id,
                actorUsername: ctx.user!.username,
                action: "parking.space.remove",
                resourceType: "parking_space",
                resourceId: id,
                reason: `Xóa chỗ đỗ ${space.code}`,
            });
        return { ok: true };
    });
}
