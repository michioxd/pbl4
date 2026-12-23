import { and, eq, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { auditLogs, payments, users, vehicles, walletTransactions } from "../../db/schema/index.ts";
import type { DB } from "../../db/client.ts";
import { paymentProvider } from "../../integrations/payments/provider.ts";

export type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

export const MAX_BALANCE_VND = 100_000_000;

/** The registered customer who owns a vehicle, or null for visitors and staff-managed vehicles. */
export async function customerOwnerOf(client: DB | Tx, vehicleId: string | null) {
    if (!vehicleId) return null;
    const [row] = await client
        .select({ id: users.id })
        .from(vehicles)
        .innerJoin(users, eq(vehicles.ownerUserId, users.id))
        .where(and(eq(vehicles.id, vehicleId), eq(users.role, "CUSTOMER")))
        .limit(1);
    return row?.id ?? null;
}

export type WalletCharge =
    | { outcome: "NOT_CUSTOMER" }
    | { outcome: "PAID"; paymentId: string }
    | { outcome: "INSUFFICIENT"; balanceVnd: number };

/**
 * Pays a session from its owner's wallet. The caller must run this inside a transaction that already
 * holds the session row lock; session status changes are the caller's, since each exit flow differs.
 * Locks are always taken session first, then user, so concurrent exits and top-ups cannot deadlock.
 */
export async function chargeSessionFromWallet(
    // The RFID scan passes its transaction typed as DB; callers must always be inside a transaction.
    tx: Tx | DB,
    session: { id: string; vehicleId: string | null },
    feeVnd: number,
    actor: { id: string | null; username: string },
): Promise<WalletCharge> {
    const ownerId = await customerOwnerOf(tx, session.vehicleId);
    if (!ownerId) return { outcome: "NOT_CUSTOMER" };
    const [paid] = await tx
        .select({ id: payments.id })
        .from(payments)
        .where(and(eq(payments.sessionId, session.id), eq(payments.status, "PAID")))
        .limit(1);
    if (paid) return { outcome: "PAID", paymentId: paid.id };

    const [owner] = await tx
        .select({ balanceVnd: users.balanceVnd })
        .from(users)
        .where(eq(users.id, ownerId))
        .for("update");
    if (!owner || owner.balanceVnd < feeVnd) return { outcome: "INSUFFICIENT", balanceVnd: owner?.balanceVnd ?? 0 };

    let providerRef = `WALLET-FREE-${session.id}`;
    if (feeVnd > 0) {
        const [updated] = await tx
            .update(users)
            .set({ balanceVnd: sql`${users.balanceVnd} - ${feeVnd}`, updatedAt: new Date() })
            .where(eq(users.id, ownerId))
            .returning({ balanceVnd: users.balanceVnd });
        const [transaction] = await tx
            .insert(walletTransactions)
            .values({
                userId: ownerId,
                type: "CHARGE",
                amountVnd: feeVnd,
                balanceAfterVnd: updated!.balanceVnd,
                sessionId: session.id,
            })
            .returning({ id: walletTransactions.id });
        providerRef = `WALLET-${transaction!.id}`;
    }
    const values = {
        amountVnd: feeVnd,
        method: "WALLET" as const,
        status: "PAID" as const,
        providerRef,
        processedBy: actor.id,
        processedAt: new Date(),
    };
    const [pending] = await tx
        .select({ id: payments.id })
        .from(payments)
        .where(and(eq(payments.sessionId, session.id), eq(payments.status, "PENDING")))
        .limit(1);
    const [payment] = pending
        ? await tx.update(payments).set(values).where(eq(payments.id, pending.id)).returning({ id: payments.id })
        : await tx
              .insert(payments)
              .values({ ...values, sessionId: session.id, idempotencyKey: `wallet-${session.id}` })
              .returning({ id: payments.id });
    await tx.insert(auditLogs).values({
        actorId: actor.id,
        actorUsername: actor.username,
        action: "SESSION_PAID",
        resourceType: "parking_session",
        resourceId: session.id,
        reason: `Trừ ví khách hàng (${feeVnd} VND)`,
    });
    return { outcome: "PAID", paymentId: payment!.id };
}

const replayTopUp = (existing: { id: string; amountVnd: number; balanceAfterVnd: number }, amountVnd: number) => {
    if (existing.amountVnd !== amountVnd)
        throw new TRPCError({ code: "CONFLICT", message: "Mã giao dịch đã được dùng cho số tiền khác" });
    return { transactionId: existing.id, balanceVnd: existing.balanceAfterVnd, duplicate: true };
};

export async function topUpWallet(
    db: DB,
    userId: string,
    amountVnd: number,
    idempotencyKey: string,
    admin?: { id: string; username: string },
) {
    if (admin) idempotencyKey = `admin:${idempotencyKey}`;
    const findExisting = (client: DB | Tx) =>
        client
            .select({
                id: walletTransactions.id,
                amountVnd: walletTransactions.amountVnd,
                balanceAfterVnd: walletTransactions.balanceAfterVnd,
            })
            .from(walletTransactions)
            .where(and(eq(walletTransactions.userId, userId), eq(walletTransactions.idempotencyKey, idempotencyKey)))
            .limit(1);
    const [existing] = await findExisting(db);
    if (existing) return replayTopUp(existing, amountVnd);

    const result = admin
        ? { status: "SUCCESS", providerRef: "MANUAL" }
        : await paymentProvider.initiatePayment({
              amountVnd,
              idempotencyKey: `topup-${userId}-${idempotencyKey}`,
              description: "Nạp tiền vào ví",
          });
    if (result.status !== "SUCCESS")
        throw new TRPCError({ code: "BAD_GATEWAY", message: "Nạp tiền chưa thành công, vui lòng thử lại" });

    return db.transaction(async (tx) => {
        const [user] = await tx
            .select({ balanceVnd: users.balanceVnd, role: users.role, isActive: users.isActive })
            .from(users)
            .where(eq(users.id, userId))
            .for("update");
        if (!user) throw new TRPCError({ code: "NOT_FOUND", message: "Không tìm thấy tài khoản" });
        // Re-checked under the user lock: a concurrent request with this key has committed by now.
        const [duplicate] = await findExisting(tx);
        if (duplicate) return replayTopUp(duplicate, amountVnd);
        if (admin && (user.role !== "CUSTOMER" || !user.isActive)) {
            throw new TRPCError({
                code: "BAD_REQUEST",
                message: "Chỉ có thể nạp tiền cho tài khoản khách hàng đang hoạt động",
            });
        }
        const balanceVnd = user.balanceVnd + amountVnd;
        if (balanceVnd > MAX_BALANCE_VND)
            throw new TRPCError({ code: "BAD_REQUEST", message: "Số dư ví vượt quá hạn mức cho phép" });
        await tx.update(users).set({ balanceVnd, updatedAt: new Date() }).where(eq(users.id, userId));
        const [transaction] = await tx
            .insert(walletTransactions)
            .values({
                userId,
                type: "TOPUP",
                amountVnd,
                balanceAfterVnd: balanceVnd,
                providerRef: result.providerRef,
                idempotencyKey,
            })
            .returning({ id: walletTransactions.id });
        if (admin) {
            await tx.insert(auditLogs).values({
                actorId: admin.id,
                actorUsername: admin.username,
                action: "admin.wallet.topup",
                resourceType: "wallet_transaction",
                resourceId: transaction!.id,
                reason: `Nạp thủ công ${amountVnd} VND cho tài khoản ${userId}`,
            });
        }
        return { transactionId: transaction!.id, balanceVnd, duplicate: false };
    });
}

export async function creditWalletFromSepay(db: DB, userId: string, amountVnd: number, sepayTxId: string) {
    const idempotencyKey = `sepay:${sepayTxId}`;
    const providerRef = `SEPAY:${sepayTxId}`;
    const findExisting = (client: DB | Tx) =>
        client
            .select({
                id: walletTransactions.id,
                amountVnd: walletTransactions.amountVnd,
                balanceAfterVnd: walletTransactions.balanceAfterVnd,
            })
            .from(walletTransactions)
            .where(and(eq(walletTransactions.userId, userId), eq(walletTransactions.idempotencyKey, idempotencyKey)))
            .limit(1);

    return db.transaction(async (tx) => {
        const [user] = await tx
            .select({ balanceVnd: users.balanceVnd })
            .from(users)
            .where(eq(users.id, userId))
            .for("update");
        if (!user) throw new TRPCError({ code: "NOT_FOUND", message: "Không tìm thấy tài khoản" });
        const [duplicate] = await findExisting(tx);
        if (duplicate) return replayTopUp(duplicate, amountVnd);

        const balanceVnd = user.balanceVnd + amountVnd;
        if (balanceVnd > MAX_BALANCE_VND)
            throw new TRPCError({ code: "BAD_REQUEST", message: "Số dư ví vượt quá hạn mức cho phép" });
        await tx.update(users).set({ balanceVnd, updatedAt: new Date() }).where(eq(users.id, userId));
        const [transaction] = await tx
            .insert(walletTransactions)
            .values({
                userId,
                type: "TOPUP",
                amountVnd,
                balanceAfterVnd: balanceVnd,
                providerRef,
                idempotencyKey,
            })
            .returning({ id: walletTransactions.id });
        await tx.insert(auditLogs).values({
            actorId: null,
            actorUsername: "system-sepay",
            action: "sepay.wallet.topup",
            resourceType: "wallet_transaction",
            resourceId: transaction!.id,
            reason: `Nạp ví tự động qua SePay (${amountVnd} VND, ${providerRef})`,
        });
        return { transactionId: transaction!.id, balanceVnd, duplicate: false };
    });
}
