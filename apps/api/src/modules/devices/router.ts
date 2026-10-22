import { z } from "zod";
import { eq, ilike, count, desc, and } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { router, protectedProcedure, operatorProcedure } from "../../trpc/trpc.ts";
import { devices, deviceCommands, deviceEvents } from "../../db/schema/index.ts";
import { deviceGateway, deviceCapabilitySchema } from "../../integrations/devices/gateway.ts";
import { hardwareController } from "../../integrations/devices/hardware-controller.ts";
import { audit } from "../audit.ts";

export const devicesRouter = router({
    list: protectedProcedure
        .input(
            z.object({
                search: z.string().max(128).optional(),
                page: z.number().int().min(1).max(100000).default(1),
                status: z.enum(["ONLINE", "OFFLINE", "UNKNOWN", "MAINTENANCE"]).optional(),
            }),
        )
        .query(async ({ ctx, input }) => {
            const where = and(
                input.search ? ilike(devices.name, `%${input.search}%`) : undefined,
                input.status ? eq(devices.status, input.status) : undefined,
            );
            const [items, totals] = await Promise.all([
                ctx.db
                    .select()
                    .from(devices)
                    .where(where)
                    .orderBy(desc(devices.createdAt))
                    .limit(20)
                    .offset((input.page - 1) * 20),
                ctx.db.select({ total: count() }).from(devices).where(where),
            ]);
            return {
                items,
                total: Number(totals[0]?.total ?? 0),
                live: hardwareController.getLiveState(),
            };
        }),

    liveState: protectedProcedure.query(async () => {
        const counts = await hardwareController.getParkingCounts();
        return {
            ...hardwareController.getLiveState(),
            counts,
        };
    }),

    history: protectedProcedure
        .input(z.object({ deviceId: z.string().uuid(), page: z.number().int().positive().default(1) }))
        .query(async ({ ctx, input }) => {
            const [commands, events] = await Promise.all([
                ctx.db
                    .select()
                    .from(deviceCommands)
                    .where(eq(deviceCommands.deviceId, input.deviceId))
                    .orderBy(desc(deviceCommands.createdAt))
                    .limit(20)
                    .offset((input.page - 1) * 20),
                ctx.db
                    .select()
                    .from(deviceEvents)
                    .where(eq(deviceEvents.deviceId, input.deviceId))
                    .orderBy(desc(deviceEvents.recordedAt))
                    .limit(20),
            ]);
            return {
                commands,
                events,
                mode: "mqtt" as const,
                live: hardwareController.getLiveState(),
            };
        }),

    command: operatorProcedure
        .input(
            z.object({
                deviceId: z.string().uuid(),
                command: deviceCapabilitySchema,
                payload: z.record(z.unknown()).optional(),
            }),
        )
        .mutation(async ({ ctx, input }) => {
            const [device] = await ctx.db.select().from(devices).where(eq(devices.id, input.deviceId));
            if (!device || !device.isActive)
                throw new TRPCError({ code: "NOT_FOUND", message: "Thiết bị không tồn tại hoặc đã ngừng hoạt động" });
            if (!device.capabilities.includes(input.command))
                throw new TRPCError({ code: "BAD_REQUEST", message: "Thiết bị không hỗ trợ lệnh này" });
            const id = crypto.randomUUID();
            const [row] = await ctx.db
                .insert(deviceCommands)
                .values({
                    id,
                    deviceId: device.id,
                    command: input.command,
                    payload: input.payload,
                    requestedBy: ctx.user.id,
                    expiresAt: new Date(Date.now() + 30000),
                    status: "PENDING",
                })
                .returning();
            const result = await deviceGateway.requestCommand({
                deviceId: device.id,
                capability: input.command,
                payload: input.payload,
                idempotencyKey: id,
                timeoutMs: 30000,
            });
            const status =
                result.status === "ACCEPTED"
                    ? ("COMPLETED" as const)
                    : result.status === "TIMEOUT"
                      ? ("TIMEOUT" as const)
                      : ("FAILED" as const);
            await ctx.db.transaction(async (tx) => {
                await tx
                    .update(deviceCommands)
                    .set({ status, sentAt: new Date(), completedAt: new Date(), result: { ...result, mode: "mqtt" } })
                    .where(eq(deviceCommands.id, id));
                await tx.insert(deviceEvents).values({
                    deviceId: device.id,
                    eventType: "MQTT_COMMAND",
                    payload: { command: input.command, payload: input.payload, status, message: result.message },
                });
            });
            await audit(ctx, "device.command", "device", device.id, `Điều khiển phần cứng MQTT: ${input.command}`);
            return { commandId: row!.id, status, message: result.message, mode: "mqtt" as const };
        }),
});
