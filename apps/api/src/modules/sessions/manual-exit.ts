import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { and, count, desc, eq, ilike, sql } from "drizzle-orm";
import { operatorProcedure, staffProcedure } from "../../trpc/trpc.ts";
import { auditLogs, gates, parkingSessions, parkingSpaces, parkingZones, payments } from "../../db/schema/index.ts";
import { calculateFeeVnd, type PricingSnapshot } from "./pricing.ts";
import { chargeSessionFromWallet } from "../customer/wallet.ts";

export const manualSessionProcedures = {
    parked: staffProcedure
        .input(
            z.object({
                search: z.string().trim().max(50).optional(),
                page: z.number().int().min(1).max(100000).default(1),
            }),
        )
        .query(async ({ ctx, input }) => {
            const where = and(
                sql`${parkingSessions.status} NOT IN ('COMPLETED','CANCELLED')`,
                input.search ? ilike(parkingSessions.licensePlate, `%${input.search}%`) : undefined,
            );
            const [rows, totals] = await Promise.all([
                ctx.db
                    .select({
                        session: parkingSessions,
                        spaceCode: parkingSpaces.code,
                        zoneName: parkingZones.name,
                        paymentStatus: sql<
                            "PAID" | "UNPAID"
                        >`CASE WHEN EXISTS (SELECT 1 FROM payments p WHERE p.session_id=${parkingSessions.id} AND p.status='PAID') THEN 'PAID' ELSE 'UNPAID' END`,
                    })
                    .from(parkingSessions)
                    .leftJoin(parkingSpaces, eq(parkingSpaces.id, parkingSessions.spaceId))
                    .leftJoin(parkingZones, eq(parkingZones.id, parkingSpaces.zoneId))
                    .where(where)
                    .orderBy(desc(parkingSessions.entryTime))
                    .limit(20)
                    .offset((input.page - 1) * 20),
                ctx.db.select({ total: count() }).from(parkingSessions).where(where),
            ]);
            return {
                items: rows.map((row) => ({
                    ...row.session,
                    spaceCode: row.spaceCode,
                    zoneName: row.zoneName,
                    paymentStatus: row.paymentStatus,
                })),
                total: Number(totals[0]?.total ?? 0),
            };
        }),
    manualExit: operatorProcedure
        .input(
            z.object({
                sessionId: z.string().uuid(),
                exitGateId: z.string().uuid(),
                reason: z.string().trim().min(3).max(500),
                paymentStatus: z.enum(["PAID", "UNPAID"]),
            }),
        )
        .mutation(async ({ ctx, input }) =>
            ctx.db.transaction(async (tx) => {
                const [session] = await tx
                    .select()
                    .from(parkingSessions)
                    .where(eq(parkingSessions.id, input.sessionId))
                    .for("update");
                if (!session) throw new TRPCError({ code: "NOT_FOUND", message: "Không tìm thấy phiên đỗ xe" });
                if (["COMPLETED", "CANCELLED"].includes(session.status))
                    throw new TRPCError({ code: "CONFLICT", message: "Phiên đã kết thúc. Vui lòng tải lại dữ liệu." });
                const [gate] = await tx.select().from(gates).where(eq(gates.id, input.exitGateId));
                if (!gate?.isActive || gate.lotId !== session.lotId || !["EXIT", "BOTH"].includes(gate.type))
                    throw new TRPCError({ code: "BAD_REQUEST", message: "Cổng ra không hợp lệ" });
                const [paid] = await tx
                    .select()
                    .from(payments)
                    .where(and(eq(payments.sessionId, session.id), eq(payments.status, "PAID")))
                    .limit(1);
                if (paid && input.paymentStatus === "UNPAID")
                    throw new TRPCError({
                        code: "BAD_REQUEST",
                        message: "Phiên đã thanh toán, không thể chuyển thành chưa thanh toán",
                    });
                const snapshot = session.pricingSnapshot as PricingSnapshot | null;
                if (!snapshot)
                    throw new TRPCError({ code: "BAD_REQUEST", message: "Phiên không có biểu phí để chốt công nợ" });
                const now = new Date();
                const feeVnd =
                    paid?.amountVnd ??
                    session.finalFeeVnd ??
                    calculateFeeVnd(
                        snapshot,
                        Math.max(0, Math.ceil((now.getTime() - session.entryTime.getTime()) / 60000)),
                    );
                // "Chưa thu" on a customer's vehicle is settled from the wallet; "đã thu" means cash, so the wallet is left alone.
                const walletPaid =
                    !paid &&
                    input.paymentStatus === "UNPAID" &&
                    (await chargeSessionFromWallet(tx, session, feeVnd, ctx.user)).outcome === "PAID";
                const paymentStatus = walletPaid ? ("PAID" as const) : input.paymentStatus;
                if (!paid && !walletPaid) {
                    const payment = {
                        sessionId: session.id,
                        idempotencyKey: `manual-exit-${session.id}`,
                        amountVnd: feeVnd,
                        method: "CASH" as const,
                        status: input.paymentStatus === "PAID" ? ("PAID" as const) : ("PENDING" as const),
                        processedBy: input.paymentStatus === "PAID" ? ctx.user.id : null,
                        processedAt: input.paymentStatus === "PAID" ? now : null,
                    };
                    await tx.insert(payments).values(payment);
                }
                await tx
                    .update(parkingSessions)
                    .set({
                        status: "COMPLETED",
                        exitGateId: gate.id,
                        exitTime: session.exitTime ?? now,
                        finalFeeVnd: feeVnd,
                        calculatedFeeVnd: feeVnd,
                        updatedAt: now,
                    })
                    .where(eq(parkingSessions.id, session.id));
                if (session.spaceId)
                    await tx
                        .update(parkingSpaces)
                        .set({ status: "AVAILABLE", updatedAt: now })
                        .where(eq(parkingSpaces.id, session.spaceId));
                await tx
                    .insert(auditLogs)
                    .values({
                        actorId: ctx.user.id,
                        actorUsername: ctx.user.username,
                        action: "SESSION_MANUAL_EXIT",
                        resourceType: "parking_session",
                        resourceId: session.id,
                        reason: input.reason,
                        after: { paymentStatus, feeVnd, exitGateId: gate.id, walletPaid },
                    });
                return { feeVnd, paymentStatus };
            }),
        ),
};
