import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { and, count, desc, eq, isNull, sql } from "drizzle-orm";
import { customerProcedure, router } from "../../trpc/trpc.ts";
import {
    parkingSessions,
    parkingSpaces,
    parkingZones,
    rfidTags,
    users,
    vehicles,
    walletTransactions,
} from "../../db/schema/index.ts";
import { audit } from "../audit.ts";
import { validVietnamesePlate } from "../sessions/rfid-service.ts";
import { normalizePlate } from "../vehicles/router.ts";
import { config, isSepayConfigured } from "../../config.ts";
import { createWalletTopUpIntent, getWalletTopUpIntent, triggerSepayPollNow } from "../../integrations/payments/sepay.ts";
import { MAX_BALANCE_VND, topUpWallet, type Tx } from "./wallet.ts";

const ACTIVE_SESSION = sql`${parkingSessions.status} NOT IN ('COMPLETED','CANCELLED')`;
const vehicleTypeSchema = z.enum(["CAR", "MOTORBIKE", "TRUCK", "BUS", "OTHER"]);
const plateSchema = z
    .string()
    .trim()
    .min(3, "Biển số xe không hợp lệ")
    .max(20, "Biển số xe không hợp lệ")
    .regex(/^[a-zA-Z0-9.\-\s]+$/, "Biển số xe không hợp lệ")
    .refine((plate) => validVietnamesePlate(normalizePlate(plate)), "Biển số xe không đúng định dạng Việt Nam");
// Staff-only fields (notes, owner text fields) are deliberately not exposed to customers.
const vehicleColumns = {
    id: vehicles.id,
    licensePlate: vehicles.licensePlate,
    vehicleType: vehicles.vehicleType,
    status: vehicles.status,
    createdAt: vehicles.createdAt,
};

const plateTaken = () =>
    new TRPCError({
        code: "CONFLICT",
        message: "Biển số xe này đã được đăng ký. Nếu đây là xe của bạn, vui lòng liên hệ quản lý bãi.",
    });

async function translateDuplicate<T>(work: () => Promise<T>): Promise<T> {
    try {
        return await work();
    } catch (error) {
        if ((error as { code?: string }).code === "23505") throw plateTaken();
        throw error;
    }
}

/** Locks a vehicle owned by this user. Another user's vehicle looks exactly like a missing one. */
async function lockOwnedVehicle(tx: Tx, id: string, userId: string) {
    const [vehicle] = await tx
        .select()
        .from(vehicles)
        .where(and(eq(vehicles.id, id), eq(vehicles.ownerUserId, userId), isNull(vehicles.ownerRemovedAt)))
        .for("update");
    if (!vehicle) throw new TRPCError({ code: "NOT_FOUND", message: "Không tìm thấy xe" });
    if (vehicle.status === "BLACKLISTED")
        throw new TRPCError({ code: "CONFLICT", message: "Xe đang bị chặn, vui lòng liên hệ quản lý bãi" });
    const [parked] = await tx
        .select({ id: parkingSessions.id })
        .from(parkingSessions)
        .where(and(eq(parkingSessions.vehicleId, id), ACTIVE_SESSION))
        .limit(1);
    if (parked) throw new TRPCError({ code: "CONFLICT", message: "Xe đang gửi trong bãi, chưa thể thay đổi" });
    return vehicle;
}

async function hasHistoryOrTags(tx: Tx, id: string) {
    const [session] = await tx
        .select({ id: parkingSessions.id })
        .from(parkingSessions)
        .where(eq(parkingSessions.vehicleId, id))
        .limit(1);
    const [tag] = await tx.select({ id: rfidTags.id }).from(rfidTags).where(eq(rfidTags.vehicleId, id)).limit(1);
    return Boolean(session || tag);
}

export const customerRouter = router({
    wallet: customerProcedure
        .input(z.object({ page: z.number().int().min(1).max(100000).default(1) }))
        .query(async ({ ctx, input }) => {
            const where = eq(walletTransactions.userId, ctx.user.id);
            const [[user], items, totals] = await Promise.all([
                ctx.db.select({ balanceVnd: users.balanceVnd }).from(users).where(eq(users.id, ctx.user.id)),
                ctx.db
                    .select({
                        id: walletTransactions.id,
                        type: walletTransactions.type,
                        amountVnd: walletTransactions.amountVnd,
                        balanceAfterVnd: walletTransactions.balanceAfterVnd,
                        sessionId: walletTransactions.sessionId,
                        licensePlate: parkingSessions.licensePlate,
                        createdAt: walletTransactions.createdAt,
                    })
                    .from(walletTransactions)
                    .leftJoin(parkingSessions, eq(parkingSessions.id, walletTransactions.sessionId))
                    .where(where)
                    .orderBy(desc(walletTransactions.createdAt))
                    .limit(20)
                    .offset((input.page - 1) * 20),
                ctx.db.select({ total: count() }).from(walletTransactions).where(where),
            ]);
            return { balanceVnd: user?.balanceVnd ?? 0, items, total: Number(totals[0]?.total ?? 0) };
        }),

    topUp: customerProcedure
        .input(
            z.object({
                amountVnd: z
                    .number()
                    .int("Số tiền phải là số nguyên")
                    .min(1000, "Số tiền nạp tối thiểu là 1.000 đ")
                    .max(MAX_BALANCE_VND, "Số tiền nạp vượt quá hạn mức"),
                idempotencyKey: z
                    .string()
                    .trim()
                    .min(8)
                    .max(128)
                    .refine((key) => !key.startsWith("admin:")),
            }),
        )
        .mutation(async ({ ctx, input }) => {
            const result = await topUpWallet(ctx.db, ctx.user.id, input.amountVnd, input.idempotencyKey);
            if (!result.duplicate)
                await audit(ctx, "customer.wallet.topup", "wallet_transaction", result.transactionId);
            return result;
        }),

    paymentConfig: customerProcedure.query(() => ({
        sepayEnabled: isSepayConfigured(),
        bankCode: config.sepayBankCode ?? null,
        accountNumber: config.sepayAccountNumber ?? null,
        accountName: config.sepayAccountName ?? null,
    })),

    createTopUpIntent: customerProcedure
        .input(
            z.object({
                amountVnd: z
                    .number()
                    .int("Số tiền phải là số nguyên")
                    .min(1000, "Số tiền nạp tối thiểu là 1.000 đ")
                    .max(MAX_BALANCE_VND, "Số tiền nạp vượt quá hạn mức"),
            }),
        )
        .mutation(({ ctx, input }) => createWalletTopUpIntent(ctx.user.id, input.amountVnd)),

    getTopUpIntent: customerProcedure
        .input(z.object({ intentId: z.string().uuid() }))
        .query(({ ctx, input }) => {
            triggerSepayPollNow();
            return getWalletTopUpIntent(ctx.user.id, input.intentId);
        }),

    myVehicles: customerProcedure.query(({ ctx }) =>
        ctx.db
            .select(vehicleColumns)
            .from(vehicles)
            .where(and(eq(vehicles.ownerUserId, ctx.user.id), isNull(vehicles.ownerRemovedAt)))
            .orderBy(desc(vehicles.createdAt)),
    ),

    addVehicle: customerProcedure
        .input(z.object({ licensePlate: plateSchema, vehicleType: vehicleTypeSchema }))
        .mutation(async ({ ctx, input }) => {
            const normalizedPlate = normalizePlate(input.licensePlate);
            const result = await translateDuplicate(() =>
                ctx.db.transaction(async (tx) => {
                    const [existing] = await tx
                        .select()
                        .from(vehicles)
                        .where(eq(vehicles.normalizedPlate, normalizedPlate))
                        .for("update");
                    if (existing) {
                        const ownRemoved =
                            existing.ownerUserId === ctx.user.id &&
                            existing.ownerRemovedAt !== null &&
                            existing.status === "INACTIVE";
                        if (!ownRemoved) throw plateTaken();
                        await tx
                            .update(vehicles)
                            .set({
                                ownerRemovedAt: null,
                                status: "ACTIVE",
                                vehicleType: input.vehicleType,
                                updatedAt: new Date(),
                            })
                            .where(eq(vehicles.id, existing.id));
                        return { id: existing.id };
                    }
                    const [owner] = await tx
                        .select({ fullName: users.fullName, phone: users.phone, email: users.email })
                        .from(users)
                        .where(eq(users.id, ctx.user.id));
                    const [row] = await tx
                        .insert(vehicles)
                        .values({
                            licensePlate: input.licensePlate.toUpperCase(),
                            normalizedPlate,
                            vehicleType: input.vehicleType,
                            ownerUserId: ctx.user.id,
                            ownerName: owner?.fullName,
                            ownerPhone: owner?.phone,
                            ownerEmail: owner?.email,
                        })
                        .returning({ id: vehicles.id });
                    return { id: row!.id };
                }),
            );
            await audit(ctx, "customer.vehicle.add", "vehicle", result.id);
            return result;
        }),

    updateVehicle: customerProcedure
        .input(z.object({ id: z.string().uuid(), licensePlate: plateSchema, vehicleType: vehicleTypeSchema }))
        .mutation(async ({ ctx, input }) => {
            const normalizedPlate = normalizePlate(input.licensePlate);
            await translateDuplicate(() =>
                ctx.db.transaction(async (tx) => {
                    const vehicle = await lockOwnedVehicle(tx, input.id, ctx.user.id);
                    const plateChanged = vehicle.normalizedPlate !== normalizedPlate;
                    // A tag proves one specific plate at the gate; rewriting it would let a card admit another car.
                    if (plateChanged && (await hasHistoryOrTags(tx, vehicle.id)))
                        throw new TRPCError({
                            code: "CONFLICT",
                            message: "Xe đã có lịch sử gửi hoặc thẻ RFID nên không thể đổi biển số",
                        });
                    await tx
                        .update(vehicles)
                        .set({
                            vehicleType: input.vehicleType,
                            updatedAt: new Date(),
                            ...(plateChanged
                                ? { licensePlate: input.licensePlate.toUpperCase(), normalizedPlate }
                                : {}),
                        })
                        .where(eq(vehicles.id, vehicle.id));
                }),
            );
            await audit(ctx, "customer.vehicle.update", "vehicle", input.id);
            return { id: input.id };
        }),

    removeVehicle: customerProcedure.input(z.object({ id: z.string().uuid() })).mutation(async ({ ctx, input }) => {
        await ctx.db.transaction(async (tx) => {
            const vehicle = await lockOwnedVehicle(tx, input.id, ctx.user.id);
            // Deleting would cascade to rfid_tags and detach the customer's history, so such vehicles are hidden instead.
            if (await hasHistoryOrTags(tx, vehicle.id))
                await tx
                    .update(vehicles)
                    .set({ ownerRemovedAt: new Date(), status: "INACTIVE", updatedAt: new Date() })
                    .where(eq(vehicles.id, vehicle.id));
            else await tx.delete(vehicles).where(eq(vehicles.id, vehicle.id));
        });
        await audit(ctx, "customer.vehicle.remove", "vehicle", input.id);
        return { ok: true };
    }),

    // Joined on vehicle_id, never on plate text: adding a plate must not reveal visits made before it was owned.
    mySessions: customerProcedure
        .input(
            z.object({
                page: z.number().int().min(1).max(100000).default(1),
                activeOnly: z.boolean().default(false),
            }),
        )
        .query(async ({ ctx, input }) => {
            const where = and(eq(vehicles.ownerUserId, ctx.user.id), input.activeOnly ? ACTIVE_SESSION : undefined);
            const [items, totals] = await Promise.all([
                ctx.db
                    .select({
                        id: parkingSessions.id,
                        licensePlate: parkingSessions.licensePlate,
                        vehicleType: parkingSessions.vehicleType,
                        entryTime: parkingSessions.entryTime,
                        exitTime: parkingSessions.exitTime,
                        status: parkingSessions.status,
                        finalFeeVnd: parkingSessions.finalFeeVnd,
                        spaceCode: parkingSpaces.code,
                        zoneName: parkingZones.name,
                        paymentStatus: sql<
                            "PAID" | "UNPAID"
                        >`CASE WHEN EXISTS (SELECT 1 FROM payments p WHERE p.session_id=${parkingSessions.id} AND p.status='PAID') THEN 'PAID' ELSE 'UNPAID' END`,
                    })
                    .from(parkingSessions)
                    .innerJoin(vehicles, eq(parkingSessions.vehicleId, vehicles.id))
                    .leftJoin(parkingSpaces, eq(parkingSpaces.id, parkingSessions.spaceId))
                    .leftJoin(parkingZones, eq(parkingZones.id, parkingSpaces.zoneId))
                    .where(where)
                    .orderBy(desc(parkingSessions.entryTime))
                    .limit(20)
                    .offset((input.page - 1) * 20),
                ctx.db
                    .select({ total: count() })
                    .from(parkingSessions)
                    .innerJoin(vehicles, eq(parkingSessions.vehicleId, vehicles.id))
                    .where(where),
            ]);
            return { items, total: Number(totals[0]?.total ?? 0) };
        }),
});
