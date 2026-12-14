import { TRPCError } from "@trpc/server";
import { and, eq, sql } from "drizzle-orm";
import type { Context } from "../../trpc/context.ts";
import { auditLogs, parkingLots, parkingSpaces, parkingZones } from "../../db/schema/index.ts";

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
        await tx
            .insert(auditLogs)
            .values({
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
    return ctx.db.transaction(async (tx) => {
        const [zone] = await tx.select().from(parkingZones).where(eq(parkingZones.id, id)).for("update");
        if (!zone) throw new TRPCError({ code: "NOT_FOUND", message: "Không tìm thấy khu vực" });
        const [space] = await tx
            .select({ id: parkingSpaces.id })
            .from(parkingSpaces)
            .where(eq(parkingSpaces.zoneId, id))
            .limit(1);
        if (space)
            throw new TRPCError({
                code: "CONFLICT",
                message: "Khu vực còn chỗ đỗ. Hãy xóa hết chỗ đỗ trước khi xóa khu vực.",
            });
        await tx.delete(parkingZones).where(eq(parkingZones.id, id));
        await tx
            .insert(auditLogs)
            .values({
                actorId: ctx.user!.id,
                actorUsername: ctx.user!.username,
                action: "parking.zone.remove",
                resourceType: "parking_zone",
                resourceId: id,
                reason: `Xóa khu vực ${zone.name}`,
            });
        return { ok: true };
    });
}
