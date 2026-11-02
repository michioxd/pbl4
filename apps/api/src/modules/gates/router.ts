import { z } from "zod";
import { eq, ilike, count, desc, and, gte, lte, or } from "drizzle-orm";
import { router, protectedProcedure, operatorProcedure, adminProcedure } from "../../trpc/trpc.ts";
import { gates, cameras, parkingLots, plateDetections } from "../../db/schema/index.ts";

import { TRPCError } from "@trpc/server";
import { cameraProvider } from "../../integrations/camera/provider.ts";
import {
    detectionProvider,
    emitPlatePreview,
    plateDetectionEventSchema,
    subscribePlatePreviews,
    type PlateDetectionEvent,
} from "../../integrations/ai/provider.ts";
import { hardwareController } from "../../integrations/devices/hardware-controller.ts";
import { audit } from "../audit.ts";
import { subscribeRfidProcess, type RfidProcessStatus } from "../sessions/rfid-events.ts";

export const gatesRouter = router({
    rfidStatus: protectedProcedure
        .input(z.object({ gateId: z.string().uuid() }))
        .subscription(async function* ({ input, signal }) {
            const abortSignal = signal ?? new AbortController().signal;
            const queue: RfidProcessStatus[] = [];
            let wake: (() => void) | undefined;
            const unsubscribe = subscribeRfidProcess((event) => {
                if (event.gateId === input.gateId) {
                    queue.push(event);
                    wake?.();
                }
            });
            const onAbort = () => wake?.();
            abortSignal.addEventListener("abort", onAbort, { once: true });
            try {
                while (!abortSignal.aborted) {
                    if (!queue.length) await new Promise<void>((resolve) => (wake = resolve));
                    while (queue.length) {
                        const event = queue.shift();
                        if (event) yield event;
                    }
                }
            } finally {
                abortSignal.removeEventListener("abort", onAbort);
                unsubscribe();
                wake?.();
            }
        }),

    preview: protectedProcedure.subscription(async function* ({ signal }) {
        const abortSignal = signal ?? new AbortController().signal;
        const queue: PlateDetectionEvent[] = [];
        let wake: (() => void) | undefined;
        const unsubscribe = subscribePlatePreviews((event) => {
            queue.push(event);
            wake?.();
        });
        const onAbort = () => wake?.();
        abortSignal.addEventListener("abort", onAbort, { once: true });
        try {
            while (!abortSignal.aborted) {
                if (!queue.length) await new Promise<void>((resolve) => (wake = resolve));
                while (queue.length) {
                    const event = queue.shift();
                    if (event) yield event;
                }
            }
        } finally {
            abortSignal.removeEventListener("abort", onAbort);
            unsubscribe();
            wake?.();
        }
    }),

    list: protectedProcedure
        .input(z.object({ search: z.string().optional(), page: z.number().int().min(1).default(1) }))
        .query(async ({ ctx, input }) => {
            const offset = (input.page - 1) * 20;
            const where = input.search ? ilike(gates.name, `%${input.search}%`) : undefined;
            const [items, totals] = await Promise.all([
                ctx.db.select().from(gates).where(where).orderBy(desc(gates.createdAt)).limit(20).offset(offset),
                ctx.db.select({ total: count() }).from(gates).where(where),
            ]);
            return { items, total: Number(totals[0]?.total ?? 0) };
        }),

    detections: protectedProcedure
        .input(
            z.object({
                gateId: z.string().uuid().optional(),
                page: z.number().int().min(1).default(1),
                from: z.string().datetime({ offset: true }).optional(),
                to: z.string().datetime({ offset: true }).optional(),
            }),
        )
        .query(async ({ ctx, input }) => {
            const offset = (input.page - 1) * 20;
            const where = and(
                input.gateId ? eq(plateDetections.gateId, input.gateId) : undefined,
                input.from ? gte(plateDetections.capturedAt, new Date(input.from)) : undefined,
                input.to ? lte(plateDetections.capturedAt, new Date(input.to)) : undefined,
            );
            const [items, totals] = await Promise.all([
                ctx.db
                    .select()
                    .from(plateDetections)
                    .where(where)
                    .orderBy(desc(plateDetections.capturedAt))
                    .limit(20)
                    .offset(offset),
                ctx.db.select({ total: count() }).from(plateDetections).where(where),
            ]);
            return { items, total: Number(totals[0]?.total ?? 0) };
        }),

    save: adminProcedure
        .input(
            z.object({
                id: z.string().uuid().optional(),
                name: z.string().trim().min(1).max(64),
                type: z.enum(["ENTRY", "EXIT", "BOTH"]).optional(),
                isActive: z.boolean(),
                status: z.enum(["OPEN", "CLOSED", "MAINTENANCE"]),
            }),
        )
        .mutation(async ({ ctx, input }) => {
            if (input.id) {
                const [gate] = await ctx.db
                    .update(gates)
                    .set({
                        name: input.name,
                        ...(input.type ? { type: input.type } : {}),
                        isActive: input.isActive,
                        status: input.status,
                        updatedAt: new Date(),
                    })
                    .where(eq(gates.id, input.id))
                    .returning({ id: gates.id });
                if (!gate) throw new TRPCError({ code: "NOT_FOUND", message: "Không tìm thấy cổng" });
                await audit(ctx, "gate.save", "gate", gate.id);
                return gate;
            }
            const [site] = await ctx.db.select({ id: parkingLots.id }).from(parkingLots).limit(1);
            if (!site) throw new TRPCError({ code: "NOT_FOUND", message: "Chưa cấu hình bãi đỗ xe" });
            const [created] = await ctx.db
                .insert(gates)
                .values({
                    lotId: site.id,
                    name: input.name,
                    type: input.type ?? "BOTH",
                    isActive: input.isActive,
                    status: input.status,
                })
                .returning({ id: gates.id });
            await audit(ctx, "gate.create", "gate", created!.id);
            return created!;
        }),

    remove: adminProcedure
        .input(z.object({ id: z.string().uuid() }))
        .mutation(async ({ ctx, input }) => {
            const [gate] = await ctx.db
                .delete(gates)
                .where(eq(gates.id, input.id))
                .returning({ id: gates.id, name: gates.name });
            if (!gate) throw new TRPCError({ code: "NOT_FOUND", message: "Không tìm thấy cổng cần xóa" });
            await audit(ctx, "gate.remove", "gate", gate.id, `Xóa cổng ${gate.name}`);
            return { ok: true, id: gate.id };
        }),

    cameras: protectedProcedure
        .input(z.object({ gateId: z.string().uuid().optional() }))
        .query(async ({ ctx, input }) => {
            if (input.gateId) {
                const [gate] = await ctx.db.select({ type: gates.type }).from(gates).where(eq(gates.id, input.gateId));
                const defaults = {
                    ENTRY: {
                        id: "40000000-0000-0000-0000-000000000001",
                        name: "Camera cổng vào",
                        providerCameraId: "camera-entry",
                    },
                    EXIT: {
                        id: "40000000-0000-0000-0000-000000000002",
                        name: "Camera cổng ra",
                        providerCameraId: "camera-exit",
                    },
                } as const;
                const fallback = gate?.type === "ENTRY" || gate?.type === "EXIT" ? defaults[gate.type] : undefined;
                if (fallback) {
                    await ctx.db
                        .insert(cameras)
                        .values({ ...fallback, gateId: input.gateId, isActive: true })
                        .onConflictDoNothing({ target: cameras.id });
                }
            }
            return ctx.db
                .select()
                .from(cameras)
                .where(input.gateId ? eq(cameras.gateId, input.gateId) : undefined)
                .limit(100);
        }),

    stream: protectedProcedure.input(z.object({ cameraId: z.string().uuid() })).query(async ({ ctx, input }) => {
        const [camera] = await ctx.db.select().from(cameras).where(eq(cameras.id, input.cameraId));
        if (!camera?.isActive) throw new TRPCError({ code: "NOT_FOUND", message: "Không tìm thấy camera hoạt động" });
        return {
            mode: "live" as const,
            access: await cameraProvider.getStreamAccess(camera.providerCameraId ?? camera.id),
            status: await cameraProvider.getCameraStatus(camera.providerCameraId ?? camera.id),
        };
    }),

    ingest: operatorProcedure.input(plateDetectionEventSchema).mutation(async ({ ctx, input }) => {
        const event = detectionProvider.normalizeExternalEvent(input);
        let [camera] = await ctx.db.select().from(cameras).where(eq(cameras.id, event.cameraId));
        if (!camera) {
            const [fallback] = await ctx.db
                .select()
                .from(cameras)
                .where(
                    or(
                        eq(cameras.providerCameraId, event.cameraId),
                        eq(cameras.id, "40000000-0000-0000-0000-000000000001"),
                    ),
                )
                .limit(1);
            camera = fallback;
        }

        emitPlatePreview(event);
        const [created] = await ctx.db
            .insert(plateDetections)
            .values({
                externalEventId: event.eventId,
                cameraId: camera?.id ?? event.cameraId,
                gateId: camera?.gateId,
                plateNumber: event.plateNumber,
                confidence: String(event.confidence),
                boundingBox: event.boundingBox,
                snapshotUrl: event.snapshotUrl,
                capturedAt: new Date(event.capturedAt),
            })
            .onConflictDoNothing({ target: plateDetections.externalEventId })
            .returning({ id: plateDetections.id });

        let direction: "ENTRY" | "EXIT" = "ENTRY";
        if (camera?.gateId) {
            const [gateRow] = await ctx.db.select({ type: gates.type }).from(gates).where(eq(gates.id, camera.gateId));
            if (gateRow?.type === "EXIT") direction = "EXIT";
        } else if (
            camera?.providerCameraId === "camera-exit" ||
            event.cameraId === "40000000-0000-0000-0000-000000000002"
        ) {
            direction = "EXIT";
        }

        if (event.plateNumber) {
            await hardwareController.onPlateDetected({
                direction,
                plateNumber: event.plateNumber,
                confidence: event.confidence,
                detectionId: created?.id,
            });
        }

        if (created) {
            return { id: created.id, duplicate: false };
        }
        const [existing] = await ctx.db
            .select({ id: plateDetections.id })
            .from(plateDetections)
            .where(eq(plateDetections.externalEventId, event.eventId));
        return { id: existing?.id ?? event.eventId, duplicate: true };
    }),

    verify: operatorProcedure
        .input(
            z.object({
                detectionId: z.string().uuid(),
                verified: z.boolean(),
                reason: z.string().trim().min(3).max(500),
            }),
        )
        .mutation(async ({ ctx, input }) => {
            const [event] = await ctx.db
                .select()
                .from(plateDetections)
                .where(eq(plateDetections.id, input.detectionId));
            if (!event) throw new TRPCError({ code: "NOT_FOUND", message: "Không tìm thấy nhận diện" });
            await ctx.db
                .update(plateDetections)
                .set({
                    verified: input.verified,
                    verifiedBy: ctx.user.id,
                    verifiedAt: new Date(),
                    verificationReason: input.reason,
                })
                .where(eq(plateDetections.id, event.id));
            await audit(ctx, "detection.verify", "detection", event.id, input.reason);
            return { ok: true };
        }),
});
