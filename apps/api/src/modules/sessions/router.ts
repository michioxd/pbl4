import { z } from "zod";
import { and, count, desc, eq, gte, ilike, isNull, lte, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { operatorProcedure, staffProcedure, router } from "../../trpc/trpc.ts";
import {
    auditLogs,
    gates,
    parkingSessions,
    parkingSpaces,
    parkingZones,
    payments,
    plateDetections,
    pricingRules,
    vehicles,
} from "../../db/schema/index.ts";
import { paymentProvider } from "../../integrations/payments/provider.ts";
import { hardwareController } from "../../integrations/devices/hardware-controller.ts";
import { calculateFeeVnd, type PricingSnapshot } from "./pricing.ts";
import { assertValidTransition, sessionStatusSchema } from "./state-machine.ts";
import { manualSessionProcedures } from "./manual-exit.ts";
import { handleRfidScan } from "./rfid-service.ts";
import { chargeSessionFromWallet } from "../customer/wallet.ts";

const vehicleTypeSchema = z.enum(["CAR", "MOTORBIKE", "TRUCK", "BUS", "OTHER"]);
const notFound = () => new TRPCError({ code: "NOT_FOUND", message: "Không tìm thấy phiên đỗ xe" });
const badRequest = (message: string) => new TRPCError({ code: "BAD_REQUEST", message });
const normalizePlate = (plate: string) => plate.toUpperCase().replace(/[^\p{L}\p{N}]/gu, "");
const snapshotOf = (rule: typeof pricingRules.$inferSelect): PricingSnapshot => ({
    baseFeeVnd: rule.baseFeeVnd,
    baseMinutes: rule.baseMinutes,
    additionalFeeVnd: rule.additionalFeeVnd,
    additionalMinutes: rule.additionalMinutes,
    maxDailyFeeVnd: rule.maxDailyFeeVnd,
});
const auditValues = (user: { id: string; username: string }, action: string, id: string, reason?: string) => ({
    actorId: user.id,
    actorUsername: user.username,
    action,
    resourceType: "parking_session",
    resourceId: id,
    reason,
});

export const sessionsRouter = router({
    ...manualSessionProcedures,
    list: staffProcedure
        .input(
            z.object({
                search: z.string().trim().max(50).optional(),
                page: z.number().int().min(1).default(1),
                status: sessionStatusSchema.optional(),
                from: z
                    .string()
                    .datetime({ offset: true })
                    .transform((value) => new Date(value))
                    .optional(),
                to: z
                    .string()
                    .datetime({ offset: true })
                    .transform((value) => new Date(value))
                    .optional(),
                visitorOnly: z.boolean().optional(),
            }),
        )
        .query(async ({ ctx, input }) => {
            if (input.from && input.to && input.from > input.to) throw badRequest("Khoảng thời gian không hợp lệ");
            const conditions = [];
            if (input.search) conditions.push(ilike(parkingSessions.licensePlate, `%${input.search}%`));
            if (input.status) conditions.push(eq(parkingSessions.status, input.status));
            if (input.from) conditions.push(gte(parkingSessions.entryTime, input.from));
            if (input.to) conditions.push(lte(parkingSessions.entryTime, input.to));
            if (input.visitorOnly) conditions.push(isNull(parkingSessions.vehicleId));
            const where = conditions.length ? and(...conditions) : undefined;
            const [items, totals] = await Promise.all([
                ctx.db
                    .select()
                    .from(parkingSessions)
                    .where(where)
                    .orderBy(desc(parkingSessions.entryTime))
                    .limit(20)
                    .offset((input.page - 1) * 20),
                ctx.db.select({ total: count() }).from(parkingSessions).where(where),
            ]);
            const paymentRows = items.length
                ? await ctx.db
                      .select({ sessionId: payments.sessionId, status: payments.status })
                      .from(payments)
                      .where(sql`${payments.sessionId} IN (${sql.join(items.map((item) => sql`${item.id}`), sql`, `)})`)
                : [];
            return {
                items: items.map((item) => ({
                    ...item,
                    paymentStatus: paymentRows.some(
                        (payment) => payment.sessionId === item.id && payment.status === "PAID",
                    )
                        ? ("PAID" as const)
                        : ("UNPAID" as const),
                })),
                total: Number(totals[0]?.total ?? 0),
            };
        }),

    get: staffProcedure.input(z.object({ sessionId: z.string().uuid() })).query(async ({ ctx, input }) => {
        const [session] = await ctx.db
            .select()
            .from(parkingSessions)
            .where(eq(parkingSessions.id, input.sessionId))
            .limit(1);
        if (!session) throw notFound();
        const [paymentRows, audit, entryEvidence, exitEvidence] = await Promise.all([
            ctx.db
                .select()
                .from(payments)
                .where(eq(payments.sessionId, input.sessionId))
                .orderBy(desc(payments.createdAt)),
            ctx.db
                .select()
                .from(auditLogs)
                .where(and(eq(auditLogs.resourceType, "parking_session"), eq(auditLogs.resourceId, input.sessionId)))
                .orderBy(desc(auditLogs.createdAt)),
            session.entryDetectionId
                ? ctx.db.select().from(plateDetections).where(eq(plateDetections.id, session.entryDetectionId)).limit(1)
                : [],
            session.exitDetectionId
                ? ctx.db.select().from(plateDetections).where(eq(plateDetections.id, session.exitDetectionId)).limit(1)
                : [],
        ]);
        return {
            ...session,
            payments: paymentRows,
            auditLogs: audit,
            entryEvidence: entryEvidence[0] ?? null,
            exitEvidence: exitEvidence[0] ?? null,
        };
    }),

    create: operatorProcedure
        .input(
            z.object({
                licensePlate: z.string().trim().min(1).max(20),
                vehicleType: vehicleTypeSchema,
                entryGateId: z.string().uuid(),
                spaceId: z.string().uuid().optional(),
                entryDetectionId: z.string().uuid().optional(),
            }),
        )
        .mutation(async ({ ctx, input }) => {
            const licensePlate = normalizePlate(input.licensePlate);
            if (!licensePlate) throw badRequest("Biển số xe không hợp lệ");
            try {
                return await ctx.db.transaction(async (tx) => {
                    const [gate] = await tx.select().from(gates).where(eq(gates.id, input.entryGateId)).limit(1);
                    if (!gate || !gate.isActive || !["ENTRY", "BOTH"].includes(gate.type))
                        throw badRequest("Cổng vào không hợp lệ cho bãi đỗ này");

                    let selectedSpaceId: string | undefined;
                    if (input.spaceId) {
                        await tx.execute(sql`select id from parking_spaces where id = ${input.spaceId} for update`);
                        const [place] = await tx
                            .select({ space: parkingSpaces, lotId: parkingZones.lotId })
                            .from(parkingSpaces)
                            .innerJoin(parkingZones, eq(parkingSpaces.zoneId, parkingZones.id))
                            .where(eq(parkingSpaces.id, input.spaceId))
                            .limit(1);
                        if (!place) throw badRequest("Vị trí đỗ xe không tồn tại");
                        if (place.space.status !== "AVAILABLE")
                            throw new TRPCError({ code: "CONFLICT", message: "Vị trí đỗ xe không còn trống" });
                        selectedSpaceId = place.space.id;
                    }

                    const [registered] = await tx
                        .select()
                        .from(vehicles)
                        .where(eq(vehicles.normalizedPlate, licensePlate))
                        .limit(1);
                    /* A plate its customer removed from their account is treated as an unregistered visitor. */
                    const vehicle = registered?.ownerRemovedAt ? undefined : registered;
                    if (vehicle && vehicle.status !== "ACTIVE")
                        throw badRequest("Trạng thái xe đã đăng ký không hợp lệ");
                    if (input.entryDetectionId) {
                        const [evidence] = await tx
                            .select()
                            .from(plateDetections)
                            .where(eq(plateDetections.id, input.entryDetectionId))
                            .limit(1);
                        if (
                            !evidence ||
                            evidence.gateId !== gate.id ||
                            normalizePlate(evidence.plateNumber ?? "") !== licensePlate
                        )
                            throw badRequest("Bằng chứng nhận diện lúc vào không hợp lệ");
                    }
                    const [rule] = await tx
                        .select()
                        .from(pricingRules)
                        .where(
                            and(
                                eq(pricingRules.lotId, gate.lotId),
                                eq(pricingRules.vehicleType, input.vehicleType),
                                eq(pricingRules.isActive, true),
                            ),
                        )
                        .orderBy(desc(pricingRules.updatedAt))
                        .limit(1);
                    const fallbackRule =
                        rule ??
                        (
                            await tx
                                .select()
                                .from(pricingRules)
                                .where(and(eq(pricingRules.lotId, gate.lotId), eq(pricingRules.isActive, true)))
                                .limit(1)
                        )[0];
                    if (!fallbackRule) throw badRequest("Chưa cấu hình bảng giá cho loại xe này");
                    const [row] = await tx
                        .insert(parkingSessions)
                        .values({
                            lotId: gate.lotId,
                            vehicleId: vehicle?.id,
                            licensePlate,
                            vehicleType: input.vehicleType,
                            entryGateId: gate.id,
                            spaceId: selectedSpaceId,
                            entryDetectionId: input.entryDetectionId,
                            pricingRuleId: fallbackRule.id,
                            pricingSnapshot: snapshotOf(fallbackRule),
                            createdBy: ctx.user.id,
                        })
                        .returning({ id: parkingSessions.id });
                    if (selectedSpaceId) {
                        await tx
                            .update(parkingSpaces)
                            .set({ status: "OCCUPIED", updatedAt: new Date() })
                            .where(eq(parkingSpaces.id, selectedSpaceId));
                    }
                    await tx.insert(auditLogs).values(auditValues(ctx.user, "SESSION_CREATED", row!.id));
                    setTimeout(async () => {
                        hardwareController.sendLcdMessage(1, [
                            "Quet the thanh cong",
                            `Xe BS: ${licensePlate}`,
                            "Moi xe vao bai",
                            "",
                        ]);
                        await hardwareController.sendBarrierCommand("ENTRY", "OPEN", 6000);
                    }, 10);
                    return { id: row!.id };
                });
            } catch (error) {
                if (error instanceof TRPCError) throw error;
                if ((error as { code?: string }).code === "23505")
                    throw new TRPCError({
                        code: "CONFLICT",
                        message: "Xe đã có phiên hoạt động trong bãi",
                    });
                throw error;
            }
        }),

    rfidProcess: operatorProcedure
        .input(
            z.object({
                uid: z.string().trim().min(1).max(64),
                gateId: z.string().uuid(),
                direction: z.enum(["ENTRY", "EXIT"]),
            }),
        )
        .mutation(async ({ ctx, input }) => {
            return await handleRfidScan({
                uid: input.uid,
                gateId: input.gateId,
                direction: input.direction,
                dbClient: ctx.db,
                userId: ctx.user.id,
            });
        }),

    quote: staffProcedure.input(z.object({ sessionId: z.string().uuid() })).query(async ({ ctx, input }) => {
        const [session] = await ctx.db
            .select()
            .from(parkingSessions)
            .where(eq(parkingSessions.id, input.sessionId))
            .limit(1);
        if (!session) throw notFound();
        const now = session.exitTime ?? new Date();
        const durationMinutes = Math.max(0, Math.ceil((now.getTime() - session.entryTime.getTime()) / 60000));
        const snapshot = session.pricingSnapshot as PricingSnapshot | null;
        if (!snapshot) throw badRequest("Phiên đỗ xe không có bảng giá tại thời điểm vào");
        return {
            sessionId: session.id,
            durationMinutes,
            feeVnd: calculateFeeVnd(snapshot, durationMinutes),
            calculatedAt: now.toISOString(),
        };
    }),

    exit: operatorProcedure
        .input(
            z
                .object({
                    sessionId: z.string().uuid(),
                    exitGateId: z.string().uuid(),
                    reason: z.string().trim().min(3).max(500).optional(),
                    exitDetectionId: z.string().uuid().optional(),
                })
                .refine((value) => value.reason || value.exitDetectionId, {
                    message: "Cần lý do thao tác thủ công hoặc bằng chứng nhận diện",
                }),
        )
        .mutation(async ({ ctx, input }) =>
            ctx.db.transaction(async (tx) => {
                await tx.execute(sql`select id from parking_sessions where id = ${input.sessionId} for update`);
                const [session] = await tx
                    .select()
                    .from(parkingSessions)
                    .where(eq(parkingSessions.id, input.sessionId))
                    .limit(1);
                if (!session) throw notFound();
                try {
                    assertValidTransition(session.status, "AWAITING_PAYMENT");
                } catch {
                    throw badRequest("Phiên đỗ xe không ở trạng thái có thể ghi nhận ra cổng");
                }
                const [gate] = await tx.select().from(gates).where(eq(gates.id, input.exitGateId)).limit(1);
                if (!gate || !gate.isActive || gate.lotId !== session.lotId || !["EXIT", "BOTH"].includes(gate.type))
                    throw badRequest("Cổng ra không hợp lệ cho bãi đỗ này");
                if (input.exitDetectionId) {
                    const [evidence] = await tx
                        .select()
                        .from(plateDetections)
                        .where(eq(plateDetections.id, input.exitDetectionId))
                        .limit(1);
                    if (
                        !evidence ||
                        evidence.gateId !== gate.id ||
                        normalizePlate(evidence.plateNumber ?? "") !== session.licensePlate
                    )
                        throw badRequest("Bằng chứng nhận diện lúc ra không hợp lệ");
                }
                const snapshot = session.pricingSnapshot as PricingSnapshot | null;
                if (!snapshot) throw badRequest("Phiên đỗ xe không có bảng giá tại thời điểm vào");
                const exitTime = new Date();
                const durationMinutes = Math.max(
                    0,
                    Math.ceil((exitTime.getTime() - session.entryTime.getTime()) / 60000),
                );
                const feeVnd = calculateFeeVnd(snapshot, durationMinutes);
                await tx
                    .update(parkingSessions)
                    .set({
                        status: "AWAITING_PAYMENT",
                        exitTime,
                        exitGateId: gate.id,
                        exitDetectionId: input.exitDetectionId,
                        calculatedFeeVnd: feeVnd,
                        finalFeeVnd: feeVnd,
                        notes: input.reason,
                        updatedAt: exitTime,
                    })
                    .where(eq(parkingSessions.id, session.id));
                await tx
                    .insert(auditLogs)
                    .values(auditValues(ctx.user, "SESSION_EXIT_RECORDED", session.id, input.reason));
                const charge = await chargeSessionFromWallet(tx, session, feeVnd, ctx.user);
                if (charge.outcome === "PAID")
                    await tx
                        .update(parkingSessions)
                        .set({ status: "PAID", updatedAt: new Date() })
                        .where(eq(parkingSessions.id, session.id));
                return { feeVnd, durationMinutes, walletCharged: charge.outcome === "PAID" };
            }),
        ),

    pay: operatorProcedure
        .input(
            z.object({
                sessionId: z.string().uuid(),
                amountVnd: z.number().int().nonnegative().optional(),
                method: z.enum(["CASH", "CARD", "TRANSFER", "SIMULATED"]),
            }),
        )
        .mutation(async ({ ctx, input }) => {
            const idempotencyKey = `${input.sessionId}-${input.method}`;
            const [existing] = await ctx.db
                .select()
                .from(payments)
                .where(eq(payments.idempotencyKey, idempotencyKey))
                .limit(1);
            if (existing?.status === "PAID") return { paymentId: existing.id };
            const [session] = await ctx.db
                .select()
                .from(parkingSessions)
                .where(eq(parkingSessions.id, input.sessionId))
                .limit(1);
            if (!session) throw notFound();
            if (!["AWAITING_PAYMENT", "COMPLETED"].includes(session.status) || session.finalFeeVnd === null)
                throw badRequest("Phiên đỗ xe chưa sẵn sàng thanh toán");
            const [alreadyPaid] = await ctx.db
                .select({ id: payments.id })
                .from(payments)
                .where(and(eq(payments.sessionId, session.id), eq(payments.status, "PAID")))
                .limit(1);
            if (alreadyPaid) return { paymentId: alreadyPaid.id };
            if (input.amountVnd !== undefined && input.amountVnd !== session.finalFeeVnd)
                throw badRequest("Số tiền thanh toán không khớp với phí do hệ thống tính");
            const result =
                session.finalFeeVnd === 0
                    ? { providerRef: `FREE-${idempotencyKey}`, status: "SUCCESS" as const }
                    : await paymentProvider.initiatePayment({
                          sessionId: session.id,
                          amountVnd: session.finalFeeVnd,
                          idempotencyKey,
                      });
            if (result.status !== "SUCCESS")
                throw new TRPCError({ code: "BAD_GATEWAY", message: "Thanh toán chưa thành công" });

            return ctx.db.transaction(async (tx) => {
                await tx.execute(sql`select id from parking_sessions where id = ${session.id} for update`);
                const [duplicate] = await tx
                    .select()
                    .from(payments)
                    .where(eq(payments.idempotencyKey, idempotencyKey))
                    .limit(1);
                if (duplicate?.status === "PAID") return { paymentId: duplicate.id };
                const [locked] = await tx
                    .select()
                    .from(parkingSessions)
                    .where(eq(parkingSessions.id, session.id))
                    .limit(1);
                if (!locked || locked.status !== session.status || locked.finalFeeVnd !== session.finalFeeVnd)
                    throw new TRPCError({ code: "CONFLICT", message: "Phiên đỗ xe đã thay đổi, vui lòng thử lại" });
                const [paid] = await tx
                    .select({ id: payments.id })
                    .from(payments)
                    .where(and(eq(payments.sessionId, session.id), eq(payments.status, "PAID")))
                    .limit(1);
                if (paid) return { paymentId: paid.id };
                const [pending] = await tx
                    .select({ id: payments.id })
                    .from(payments)
                    .where(and(eq(payments.sessionId, session.id), eq(payments.status, "PENDING")))
                    .limit(1);
                const values = {
                    amountVnd: locked.finalFeeVnd!,
                    method: input.method,
                    status: "PAID" as const,
                    providerRef: result.providerRef,
                    processedBy: ctx.user.id,
                    processedAt: new Date(),
                };
                const [payment] = pending
                    ? await tx
                          .update(payments)
                          .set(values)
                          .where(eq(payments.id, pending.id))
                          .returning({ id: payments.id })
                    : await tx
                          .insert(payments)
                          .values({ ...values, sessionId: session.id, idempotencyKey })
                          .returning({ id: payments.id });
                if (locked.status !== "COMPLETED")
                    await tx
                        .update(parkingSessions)
                        .set({ status: "PAID", updatedAt: new Date() })
                        .where(eq(parkingSessions.id, session.id));
                await tx.insert(auditLogs).values(auditValues(ctx.user, "SESSION_PAID", session.id));
                return { paymentId: payment!.id };
            });
        }),

    complete: operatorProcedure.input(z.object({ sessionId: z.string().uuid() })).mutation(async ({ ctx, input }) =>
        ctx.db.transaction(async (tx) => {
            await tx.execute(sql`select id from parking_sessions where id = ${input.sessionId} for update`);
            const [session] = await tx
                .select()
                .from(parkingSessions)
                .where(eq(parkingSessions.id, input.sessionId))
                .limit(1);
            if (!session) throw notFound();
            try {
                assertValidTransition(session.status, "COMPLETED");
            } catch {
                throw badRequest("Phiên đỗ xe chưa thể hoàn tất");
            }
            if (!session.exitGateId || !session.exitTime) throw badRequest("Phiên đỗ xe chưa có thông tin ra cổng");
            const [paid] = await tx
                .select({ id: payments.id })
                .from(payments)
                .where(and(eq(payments.sessionId, session.id), eq(payments.status, "PAID")))
                .limit(1);
            if (!paid) throw badRequest("Phiên đỗ xe chưa được thanh toán");
            await tx
                .update(parkingSessions)
                .set({ status: "COMPLETED", updatedAt: new Date() })
                .where(eq(parkingSessions.id, session.id));
            if (session.spaceId)
                await tx
                    .update(parkingSpaces)
                    .set({ status: "AVAILABLE", updatedAt: new Date() })
                    .where(and(eq(parkingSpaces.id, session.spaceId), eq(parkingSpaces.status, "OCCUPIED")));
            await tx.insert(auditLogs).values(auditValues(ctx.user, "SESSION_COMPLETED", session.id));
            setTimeout(async () => {
                const feeStr = `${(session.finalFeeVnd ?? 0).toLocaleString("vi-VN")} đ`;
                hardwareController.sendLcdMessage(2, [
                    `Chi phi: ${feeStr}`,
                    "Chuc thuong lo",
                    "binh an",
                    `BS: ${session.licensePlate}`,
                ]);
                await hardwareController.sendBarrierCommand("EXIT", "OPEN", 6000);
            }, 10);
            return { ok: true };
        }),
    ),
});
