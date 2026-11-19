import { afterAll, expect, spyOn, test } from "bun:test";
import { and, eq, sql } from "drizzle-orm";
import { enabled, loadCustomerHarness } from "./customer-helpers.ts";
import { deviceGateway } from "../src/integrations/devices/gateway.ts";

const harness = enabled ? await loadCustomerHarness() : null;
afterAll(async () => {
    if (harness) await harness.db.$client.end();
});

let plateCounter = (Date.now() % 40000) + 20000;
const newPlate = () => `${10 + (Date.now() % 80)}B-${plateCounter++}`;

async function scenario(balanceVnd = 0) {
    const { anonymous, as, form, cleanup, db, schema } = harness!;
    const account = (await anonymous().caller.auth.register(form("wallet"))).user;
    const customer = as(account);
    const [adminRow] = await db.select().from(schema.users).where(eq(schema.users.username, "admin"));
    const staff = as({ id: adminRow!.id, username: "admin", fullName: "Admin", role: "ADMIN" });
    const [exitGate] = await db.select().from(schema.gates).where(eq(schema.gates.type, "EXIT"));
    const [entryGate] = await db.select().from(schema.gates).where(eq(schema.gates.type, "ENTRY"));
    if (balanceVnd) await customer.customer.topUp({ amountVnd: balanceVnd, idempotencyKey: crypto.randomUUID() });
    const plate = newPlate();
    const vehicle = await customer.customer.addVehicle({ licensePlate: plate, vehicleType: "CAR" });
    const sessionIds: string[] = [];
    const park = async (licensePlate = plate, vehicleId: string | null = vehicle.id) => {
        const [lot] = await db.select().from(schema.parkingLots).limit(1);
        const [session] = await db
            .insert(schema.parkingSessions)
            .values({
                lotId: lot!.id,
                vehicleId,
                licensePlate,
                entryGateId: entryGate!.id,
                entryTime: new Date(Date.now() - 90 * 60_000), // 2 periods: 5.000 + 3.000 = 8.000 VND
                pricingSnapshot: { baseFeeVnd: 5000, baseMinutes: 60, additionalFeeVnd: 3000, additionalMinutes: 60, maxDailyFeeVnd: null },
            })
            .returning();
        sessionIds.push(session!.id);
        return session!;
    };
    const balance = async () => (await db.select().from(schema.users).where(eq(schema.users.id, account.id)))[0]!.balanceVnd;
    const dispose = async () => {
        await db.delete(schema.walletTransactions).where(eq(schema.walletTransactions.userId, account.id));
        for (const id of sessionIds) {
            await db.delete(schema.auditLogs).where(eq(schema.auditLogs.resourceId, id));
            await db.delete(schema.parkingSessions).where(eq(schema.parkingSessions.id, id));
        }
        await cleanup([account.id]);
    };
    return { account, customer, staff, exitGate: exitGate!, entryGate: entryGate!, plate, vehicle, park, balance, dispose };
}

const reason = "Kiểm tra tại cổng";
const capture = (plate: string, camera: "entry" | "exit" = "exit") => ({
    schemaVersion: 1 as const,
    type: "license_plate_detected" as const,
    eventId: crypto.randomUUID(),
    camera,
    plate,
    bbox: { x1: 1, y1: 1, x2: 2, y2: 2 },
    frame: { width: 10, height: 10 },
    confidence: 0.9,
    timestamp: new Date().toISOString(),
});

test.skipIf(!enabled)("top-up is idempotent, integer-only and bounded", async () => {
    const { db } = harness!;
    const t = await scenario();
    try {
        const key = crypto.randomUUID();
        const results = await Promise.all(
            Array.from({ length: 5 }, () => t.customer.customer.topUp({ amountVnd: 50_000, idempotencyKey: key })),
        );
        expect(results.filter((r) => !r.duplicate)).toHaveLength(1);
        expect(new Set(results.map((r) => r.transactionId)).size).toBe(1);
        expect(await t.balance()).toBe(50_000);
        await expect(t.customer.customer.topUp({ amountVnd: 60_000, idempotencyKey: key })).rejects.toMatchObject({ code: "CONFLICT" });
        await expect(t.customer.customer.topUp({ amountVnd: 1000.5, idempotencyKey: crypto.randomUUID() })).rejects.toMatchObject({ code: "BAD_REQUEST" });
        await expect(t.customer.customer.topUp({ amountVnd: -5000, idempotencyKey: crypto.randomUUID() })).rejects.toMatchObject({ code: "BAD_REQUEST" });
        await expect(t.customer.customer.topUp({ amountVnd: 100_000_000, idempotencyKey: crypto.randomUUID() })).rejects.toMatchObject({ code: "BAD_REQUEST" });
        const wallet = await t.customer.customer.wallet({});
        expect(wallet.balanceVnd).toBe(50_000);
        expect(wallet.items).toHaveLength(1);
        expect(wallet.items[0]).toMatchObject({ type: "TOPUP", amountVnd: 50_000, balanceAfterVnd: 50_000 });
        expect((await t.customer.auth.me()).balanceVnd).toBe(50_000);
        expect((await t.staff.auth.me()).balanceVnd).toBeNull();
        // Database constraints hold even if application checks are bypassed.
        await expect(
            Promise.resolve(db.execute(sql`UPDATE users SET balance_vnd = -1 WHERE id = ${t.account.id}`)),
        ).rejects.toBeDefined();
    } finally {
        await t.dispose();
    }
});

test.skipIf(!enabled)("staff exit charges the wallet once, or keeps AWAITING_PAYMENT when short", async () => {
    const { db, schema } = harness!;
    const t = await scenario(10_000);
    try {
        const session = await t.park();
        const exits = await Promise.allSettled([
            t.staff.sessions.exit({ sessionId: session.id, exitGateId: t.exitGate.id, reason }),
            t.staff.sessions.exit({ sessionId: session.id, exitGateId: t.exitGate.id, reason }),
        ]);
        expect(exits.filter((e) => e.status === "fulfilled")).toHaveLength(1);
        expect(await t.balance()).toBe(2_000);
        const detail = await t.staff.sessions.get({ sessionId: session.id });
        expect(detail.status).toBe("PAID");
        expect(detail.payments).toHaveLength(1);
        expect(detail.payments[0]).toMatchObject({ method: "WALLET", status: "PAID", amountVnd: 8_000 });
        await t.staff.sessions.complete({ sessionId: session.id });
        expect((await t.staff.sessions.get({ sessionId: session.id })).status).toBe("COMPLETED");
        const charges = await db
            .select()
            .from(schema.walletTransactions)
            .where(and(eq(schema.walletTransactions.sessionId, session.id), eq(schema.walletTransactions.type, "CHARGE")));
        expect(charges).toHaveLength(1);
        expect(charges[0]).toMatchObject({ amountVnd: 8_000, balanceAfterVnd: 2_000 });

        // Short by 6.000: nothing moves and the existing counter flow still works.
        const short = await t.park();
        const result = await t.staff.sessions.exit({ sessionId: short.id, exitGateId: t.exitGate.id, reason });
        expect(result.walletCharged).toBe(false);
        expect(await t.balance()).toBe(2_000);
        expect((await t.staff.sessions.get({ sessionId: short.id })).status).toBe("AWAITING_PAYMENT");
        await t.staff.sessions.pay({ sessionId: short.id, method: "CASH" });
        await t.staff.sessions.complete({ sessionId: short.id });
        expect(await t.balance()).toBe(2_000);
    } finally {
        await t.dispose();
    }
});

test.skipIf(!enabled)("two sessions racing for one balance cannot overdraw the wallet", async () => {
    const t = await scenario(10_000);
    try {
        const second = newPlate();
        const other = await t.customer.customer.addVehicle({ licensePlate: second, vehicleType: "CAR" });
        const [a, b] = [await t.park(), await t.park(second, other.id)];
        const results = await Promise.all(
            [a, b].map((s) => t.staff.sessions.exit({ sessionId: s.id, exitGateId: t.exitGate.id, reason })),
        );
        expect(results.filter((r) => r.walletCharged)).toHaveLength(1);
        expect(await t.balance()).toBe(2_000);
    } finally {
        await t.dispose();
    }
});

test.skipIf(!enabled)("visitor sessions never touch a wallet, even with a matching plate", async () => {
    const t = await scenario(50_000);
    try {
        const visitor = await t.park(t.plate, null);
        const result = await t.staff.sessions.exit({ sessionId: visitor.id, exitGateId: t.exitGate.id, reason });
        expect(result.walletCharged).toBe(false);
        expect(await t.balance()).toBe(50_000);
        expect((await t.staff.sessions.get({ sessionId: visitor.id })).status).toBe("AWAITING_PAYMENT");
    } finally {
        await t.dispose();
    }
});

test.skipIf(!enabled)("manual exit charges only when staff did not collect cash", async () => {
    const t = await scenario(10_000);
    try {
        const cash = await t.park();
        await t.staff.sessions.manualExit({ sessionId: cash.id, exitGateId: t.exitGate.id, reason, paymentStatus: "PAID" });
        expect(await t.balance()).toBe(10_000);
        expect((await t.staff.sessions.get({ sessionId: cash.id })).payments[0]?.method).toBe("CASH");

        const unpaid = await t.park();
        expect((await t.staff.sessions.manualExit({ sessionId: unpaid.id, exitGateId: t.exitGate.id, reason, paymentStatus: "UNPAID" })).paymentStatus).toBe("PAID");
        expect(await t.balance()).toBe(2_000);
        expect((await t.staff.sessions.get({ sessionId: unpaid.id })).payments[0]?.method).toBe("WALLET");

        const short = await t.park();
        expect((await t.staff.sessions.manualExit({ sessionId: short.id, exitGateId: t.exitGate.id, reason, paymentStatus: "UNPAID" })).paymentStatus).toBe("UNPAID");
        expect(await t.balance()).toBe(2_000);
        const detail = await t.staff.sessions.get({ sessionId: short.id });
        expect(detail.status).toBe("COMPLETED");
        expect(detail.payments[0]?.status).toBe("PENDING");
    } finally {
        await t.dispose();
    }
});

test.skipIf(!enabled)("RFID exit charges the wallet and holds the barrier when the balance is short", async () => {
    const { db, schema, stamp } = harness!;
    const { handleRfidScan } = await import("../src/modules/sessions/rfid-service.ts");
    const t = await scenario(0);
    const barrier = spyOn(deviceGateway, "requestCommand");
    const opened = () => barrier.mock.calls.filter(([command]) => command.capability === "barrier.open").length;
    try {
        // Tagged member vehicle owned by a customer: charged, not free.
        const uid = `AA${stamp}0A`;
        await db.insert(schema.rfidTags).values({ vehicleId: t.vehicle.id, tagCode: uid });
        // Once the vehicle has its own tag, another card is refused (registered-vehicle rule kept from the gate workflow).
        await expect(
            handleRfidScan({ uid: `EE${stamp}0E`, direction: "ENTRY", gateId: t.entryGate.id, dbClient: db, detection: capture(t.plate, "entry") }),
        ).rejects.toMatchObject({ code: "BAD_REQUEST" });
        const session = await t.park();
        const scan = () => handleRfidScan({ uid, direction: "EXIT", gateId: t.exitGate.id, dbClient: db, detection: capture(t.plate) });

        expect((await scan()).awaitingPayment).toBe(true);
        const held = (await db.select().from(schema.parkingSessions).where(eq(schema.parkingSessions.id, session.id)))[0]!;
        expect(held.status).toBe("AWAITING_PAYMENT");
        expect(held.finalFeeVnd).toBe(8_000);
        expect(opened()).toBe(0);

        // After topping up, a rescan completes at the original fee and opens the barrier.
        await t.customer.customer.topUp({ amountVnd: 10_000, idempotencyKey: crypto.randomUUID() });
        const done = await scan();
        expect(done.feeVnd).toBe(8_000);
        expect(await t.balance()).toBe(2_000);
        const completed = (await db.select().from(schema.parkingSessions).where(eq(schema.parkingSessions.id, session.id)))[0]!;
        expect(completed.status).toBe("COMPLETED");
        expect(opened()).toBe(1);
        await expect(scan()).rejects.toBeDefined();
        expect(await t.balance()).toBe(2_000);

        // Held again, then paid at the counter: the rescan opens the barrier without touching the wallet.
        const counter = await t.park();
        expect((await scan()).awaitingPayment).toBe(true);
        await t.staff.sessions.pay({ sessionId: counter.id, method: "CASH" });
        await scan();
        expect((await db.select().from(schema.parkingSessions).where(eq(schema.parkingSessions.id, counter.id)))[0]!.status).toBe("COMPLETED");
        expect(await t.balance()).toBe(2_000);
        expect(opened()).toBe(2);
    } finally {
        barrier.mockRestore();
        await t.dispose();
    }
});

test.skipIf(!enabled)("RFID entry links a customer's plate, while visitors and legacy members stay unchanged", async () => {
    const { db, schema, stamp } = harness!;
    const { handleRfidScan } = await import("../src/modules/sessions/rfid-service.ts");
    const t = await scenario(20_000);
    const extra: string[] = [];
    const spaceBefore = await db.select().from(schema.parkingSpaces);
    try {
        // An unlinked card plus the customer's plate: session is linked and paid from the wallet on exit.
        const uid = `CB${stamp}0B`;
        const entry = await handleRfidScan({ uid, direction: "ENTRY", gateId: t.entryGate.id, dbClient: db, detection: capture(t.plate, "entry") });
        extra.push(entry.sessionId);
        expect(entry.member).toBe(false);
        const [linked] = await db.select().from(schema.parkingSessions).where(eq(schema.parkingSessions.id, entry.sessionId));
        expect(linked!.vehicleId).toBe(t.vehicle.id);
        expect((await t.customer.customer.mySessions({ activeOnly: true })).total).toBe(1);
        // No direction from the shared reader: the open session routes the scan to EXIT.
        const out = await handleRfidScan({ uid, gateId: t.exitGate.id, dbClient: db, detection: capture(t.plate) });
        expect(out.direction).toBe("EXIT");
        expect(await t.balance()).toBe(20_000 - (out.feeVnd ?? 0));

        // A visitor plate: no vehicle, no charge, existing behaviour.
        const visitorPlate = newPlate();
        const visitorIn = await handleRfidScan({ uid: `CC${stamp}0C`, direction: "ENTRY", gateId: t.entryGate.id, dbClient: db, detection: capture(visitorPlate, "entry") });
        extra.push(visitorIn.sessionId);
        expect((await db.select().from(schema.parkingSessions).where(eq(schema.parkingSessions.id, visitorIn.sessionId)))[0]!.vehicleId).toBeNull();
        const visitorOut = await handleRfidScan({ uid: `CC${stamp}0C`, direction: "EXIT", gateId: t.exitGate.id, dbClient: db, detection: capture(visitorPlate) });
        expect((await db.select().from(schema.parkingSessions).where(eq(schema.parkingSessions.id, visitorOut.sessionId)))[0]!.status).toBe("COMPLETED");

        // A tagged vehicle with no customer account remains free.
        const legacyPlate = newPlate();
        const normalized = legacyPlate.replace("-", "");
        const [legacy] = await db.insert(schema.vehicles).values({ licensePlate: legacyPlate, normalizedPlate: normalized, vehicleType: "CAR" }).returning();
        const legacyUid = `CD${stamp}0D`;
        await db.insert(schema.rfidTags).values({ vehicleId: legacy!.id, tagCode: legacyUid });
        const legacyIn = await handleRfidScan({ uid: legacyUid, direction: "ENTRY", gateId: t.entryGate.id, dbClient: db, detection: capture(legacyPlate, "entry") });
        extra.push(legacyIn.sessionId);
        const legacyOut = await handleRfidScan({ uid: legacyUid, direction: "EXIT", gateId: t.exitGate.id, dbClient: db, detection: capture(legacyPlate) });
        expect(legacyOut.feeVnd).toBe(0);
        await db.delete(schema.parkingSessions).where(eq(schema.parkingSessions.id, legacyIn.sessionId));
        await db.delete(schema.vehicles).where(eq(schema.vehicles.id, legacy!.id));
    } finally {
        for (const id of extra) {
            await db.delete(schema.auditLogs).where(eq(schema.auditLogs.resourceId, id));
            await db.update(schema.walletTransactions).set({ sessionId: null }).where(eq(schema.walletTransactions.sessionId, id));
            await db.delete(schema.parkingSessions).where(eq(schema.parkingSessions.id, id));
        }
        for (const space of spaceBefore)
            await db.update(schema.parkingSpaces).set({ status: space.status }).where(eq(schema.parkingSpaces.id, space.id));
        await t.dispose();
    }
});
