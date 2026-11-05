import { z } from "zod";
import { eq, ilike, count, desc, and, gte, lte } from "drizzle-orm";
import { router, protectedProcedure, operatorProcedure, adminProcedure } from "../../trpc/trpc.ts";
import { gates, cameras, plateDetections } from "../../db/schema/index.ts";

import { TRPCError } from "@trpc/server";
import { cameraProvider } from "../../integrations/camera/provider.ts";
import { detectionProvider, plateDetectionEventSchema, subscribePlatePreviews, type PlateDetectionEvent } from "../../integrations/ai/provider.ts";
import { audit } from "../audit.ts";
import { subscribeRfidProcess, type RfidProcessStatus } from "../sessions/rfid-events.ts";

import { getGateWorkflow, handleVisitorButton } from "../sessions/gate-workflow.ts";

export const gatesRouter = router({
    visitorRequest: operatorProcedure
        .input(z.object({ gateId: z.string().uuid(), direction: z.enum(["ENTRY", "EXIT"]) }))
        .mutation(({ ctx, input }) => handleVisitorButton({ ...input, userId: ctx.user.id })),
    confirmVisitorPayment: operatorProcedure
        .input(z.object({ gateId: z.string().uuid(), sessionId: z.string().uuid(), feeVnd: z.number().int().nonnegative() }))
        .mutation(({ ctx, input }) => handleVisitorButton({ ...input, direction: "EXIT", userId: ctx.user.id })),
    workflow: protectedProcedure.input(z.object({ gateId: z.string().uuid(), direction: z.enum(["ENTRY", "EXIT"]) }))
        .query(({ ctx, input }) => getGateWorkflow(input.gateId, input.direction, ctx.db)),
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
        try {
            while (!abortSignal.aborted) {
                if (!queue.length) await new Promise<void>((resolve) => (wake = resolve));
                while (queue.length) {
                    const event = queue.shift();
                    if (event) yield event;
                }
            }
        } finally {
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
                id: z.string().uuid(),
                name: z.string().trim().min(1).max(64),
                isActive: z.boolean(),
                status: z.enum(["OPEN", "CLOSED", "MAINTENANCE"]),
            }),
        )
        .mutation(async ({ ctx, input }) => {
            const [gate] = await ctx.db
                .update(gates)
                .set({ name: input.name, isActive: input.isActive, status: input.status, updatedAt: new Date() })
                .where(eq(gates.id, input.id))
                .returning({ id: gates.id });
            if (!gate) throw new TRPCError({ code: "NOT_FOUND", message: "Không tìm thấy cổng" });
            await audit(ctx, "gate.save", "gate", gate.id);
            return gate;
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
            mode: "mock" as const,
            access: await cameraProvider.getStreamAccess(camera.providerCameraId ?? camera.id),
            status: await cameraProvider.getCameraStatus(camera.providerCameraId ?? camera.id),
        };
    }),
    ingest: operatorProcedure.input(plateDetectionEventSchema).mutation(async ({ ctx, input }) => {
        const event = detectionProvider.normalizeExternalEvent(input);
        const [camera] = await ctx.db.select().from(cameras).where(eq(cameras.id, event.cameraId));
        if (!camera?.isActive) throw new TRPCError({ code: "BAD_REQUEST", message: "Camera không hợp lệ" });
        const [created] = await ctx.db
            .insert(plateDetections)
            .values({
                externalEventId: event.eventId,
                cameraId: camera.id,
                gateId: camera.gateId,
                plateNumber: event.plateNumber,
                confidence: String(event.confidence),
                boundingBox: event.boundingBox,
                snapshotUrl: event.snapshotUrl,
                capturedAt: new Date(event.capturedAt),
            })
            .onConflictDoNothing({ target: plateDetections.externalEventId })
            .returning({ id: plateDetections.id });
        if (created) return { id: created.id, duplicate: false };
        const [existing] = await ctx.db
            .select({ id: plateDetections.id })
            .from(plateDetections)
            .where(eq(plateDetections.externalEventId, event.eventId));
        return { id: existing!.id, duplicate: true };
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
