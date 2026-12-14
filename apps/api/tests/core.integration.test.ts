import { afterAll, expect, test } from "bun:test";

const enabled = Boolean(process.env.TEST_DATABASE_URL);
if (enabled) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const modules = enabled
    ? await Promise.all([
          import("../src/trpc/router.ts"),
          import("../src/db/client.ts"),
          import("../src/db/schema/index.ts"),
          import("drizzle-orm"),
      ])
    : null;
afterAll(async () => {
    if (modules) await modules[1].db.$client.end();
});

test.skipIf(!enabled)("registered/visitor workflow, authorization, idempotency and occupancy constraints", async () => {
    const [{ appRouter }, { db }, schema, { eq, and, sql }] = modules!;
    const [admin] = await db.select().from(schema.users).where(eq(schema.users.username, "admin"));
    expect(admin).toBeDefined();
    const user = { id: admin!.id, username: admin!.username, fullName: admin!.fullName, role: "ADMIN" as const };
    const caller = appRouter.createCaller({
        db,
        user,
        req: new Request("http://localhost:3000/trpc"),
        resHeaders: new Headers(),
        sessionHash: null,
    });
    const viewer = appRouter.createCaller({
        db,
        user: { ...user, role: "VIEWER" },
        req: new Request("http://localhost:3000/trpc"),
        resHeaders: new Headers(),
        sessionHash: null,
    });
    const [place] = await db
        .select({ space: schema.parkingSpaces, lotId: schema.parkingZones.lotId })
        .from(schema.parkingSpaces)
        .innerJoin(schema.parkingZones, eq(schema.parkingSpaces.zoneId, schema.parkingZones.id))
        .where(eq(schema.parkingSpaces.status, "AVAILABLE"))
        .limit(1);
    expect(place).toBeDefined();
    const [entry] = await db
        .select()
        .from(schema.gates)
        .where(and(eq(schema.gates.lotId, place!.lotId), eq(schema.gates.type, "ENTRY")));
    const [exit] = await db
        .select()
        .from(schema.gates)
        .where(and(eq(schema.gates.lotId, place!.lotId), eq(schema.gates.type, "EXIT")));
    const operator = appRouter.createCaller({
        db,
        user: { ...user, role: "OPERATOR" },
        req: new Request("http://localhost:3000/trpc"),
        resHeaders: new Headers(),
        sessionHash: null,
    });
    const zoneInput = { name: `Khu kiểm thử ${Date.now()}`, floor: -1 };
    await expect(operator.parking.saveZone(zoneInput)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller.parking.saveZone({ ...zoneInput, name: " " })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    const testZone = await caller.parking.saveZone(zoneInput);
    try {
        await caller.parking.saveZone({ ...zoneInput, id: testZone.id, floor: 2 });
        expect((await caller.parking.get()).zones.find((zone) => zone.id === testZone.id)?.floor).toBe(2);
        await expect(
            caller.parking.saveZone({ ...zoneInput, name: zoneInput.name.toUpperCase() }),
        ).rejects.toMatchObject({ code: "CONFLICT" });
        await expect(viewer.parking.removeZone({ id: testZone.id })).rejects.toMatchObject({ code: "FORBIDDEN" });
        const zoneSlot = await caller.parking.addSpace({ zoneId: testZone.id, code: "Z01", vehicleType: "CAR" });
        try {
            await expect(caller.parking.removeZone({ id: testZone.id })).rejects.toMatchObject({ code: "CONFLICT" });
        } finally {
            await caller.parking.removeSpace({ id: zoneSlot.id });
        }
    } finally {
        await caller.parking.removeZone({ id: testZone.id });
    }
    expect((await caller.parking.get()).zones.some((zone) => zone.id === testZone.id)).toBe(false);
    await expect(caller.parking.removeZone({ id: testZone.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    const slotInput = { zoneId: place!.space.zoneId, code: `SLOT${Date.now()}`, vehicleType: "CAR" as const };
    await expect(operator.parking.addSpace(slotInput)).rejects.toMatchObject({ code: "FORBIDDEN" });
    const beforeSlots = await caller.parking.get();
    const added = await caller.parking.addSpace(slotInput);
    try {
        expect((await caller.parking.get()).totalSpaces).toBe(beforeSlots.totalSpaces + 1);
        await expect(
            caller.parking.addSpace({ ...slotInput, code: slotInput.code.toLowerCase() }),
        ).rejects.toMatchObject({ code: "CONFLICT" });
        await expect(viewer.parking.removeSpace({ id: added.id })).rejects.toMatchObject({ code: "FORBIDDEN" });
        await db.update(schema.parkingSpaces).set({ status: "OCCUPIED" }).where(eq(schema.parkingSpaces.id, added.id));
        await expect(caller.parking.removeSpace({ id: added.id })).rejects.toMatchObject({ code: "CONFLICT" });
    } finally {
        await db.update(schema.parkingSpaces).set({ status: "AVAILABLE" }).where(eq(schema.parkingSpaces.id, added.id));
        await caller.parking.removeSpace({ id: added.id });
    }
    expect((await caller.parking.get()).totalSpaces).toBe(beforeSlots.totalSpaces);
    await expect(caller.parking.removeSpace({ id: added.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    const manualInput = {
        licensePlate: `MAN${Date.now().toString().slice(-10)}`,
        vehicleType: place!.space.vehicleType,
        entryGateId: entry!.id,
        spaceId: place!.space.id,
    };
    const manual = await caller.sessions.create(manualInput);
    try {
        await expect(
            viewer.sessions.manualExit({
                sessionId: manual.id,
                exitGateId: exit!.id,
                reason: "Kiểm tra thực tế",
                paymentStatus: "UNPAID",
            }),
        ).rejects.toMatchObject({ code: "FORBIDDEN" });
        await expect(
            caller.sessions.manualExit({
                sessionId: manual.id,
                exitGateId: exit!.id,
                reason: "",
                paymentStatus: "UNPAID",
            }),
        ).rejects.toMatchObject({ code: "BAD_REQUEST" });
        await db
            .update(schema.parkingSessions)
            .set({ entryTime: new Date(Date.now() - 90 * 60000) })
            .where(eq(schema.parkingSessions.id, manual.id));
        expect(
            (await caller.sessions.parked({ page: 1, search: manualInput.licensePlate })).items.some(
                (item) => item.id === manual.id,
            ),
        ).toBe(true);
        const exited = await operator.sessions.manualExit({
            sessionId: manual.id,
            exitGateId: exit!.id,
            reason: "Xe đã ra, chưa thu phí",
            paymentStatus: "UNPAID",
        });
        expect(exited.feeVnd).toBeGreaterThan(0);
        const detail = await caller.sessions.get({ sessionId: manual.id });
        expect(detail.status).toBe("COMPLETED");
        expect(detail.payments[0]?.status).toBe("PENDING");
        expect(
            detail.auditLogs.some(
                (log) => log.action === "SESSION_MANUAL_EXIT" && log.reason === "Xe đã ra, chưa thu phí",
            ),
        ).toBe(true);
        expect((await caller.sessions.parked({ page: 1, search: manualInput.licensePlate })).total).toBe(0);
        expect(
            (await db.select().from(schema.parkingSpaces).where(eq(schema.parkingSpaces.id, place!.space.id)))[0]
                ?.status,
        ).toBe("AVAILABLE");
        await expect(
            caller.sessions.manualExit({
                sessionId: manual.id,
                exitGateId: exit!.id,
                reason: "Lặp thao tác",
                paymentStatus: "PAID",
            }),
        ).rejects.toMatchObject({ code: "CONFLICT" });
        const settled = await caller.sessions.pay({ sessionId: manual.id, method: "SIMULATED" });
        expect((await caller.sessions.pay({ sessionId: manual.id, method: "SIMULATED" })).paymentId).toBe(
            settled.paymentId,
        );
        const paidDetail = await caller.sessions.get({ sessionId: manual.id });
        expect(paidDetail.status).toBe("COMPLETED");
        expect(paidDetail.payments).toHaveLength(1);
        expect(paidDetail.payments[0]?.status).toBe("PAID");
        const cashSession = await caller.sessions.create({
            ...manualInput,
            licensePlate: `${manualInput.licensePlate}C`,
        });
        try {
            await caller.sessions.manualExit({
                sessionId: cashSession.id,
                exitGateId: exit!.id,
                reason: "Đã thu tiền mặt tại cổng",
                paymentStatus: "PAID",
            });
            const cashDetail = await caller.sessions.get({ sessionId: cashSession.id });
            expect(cashDetail.status).toBe("COMPLETED");
            expect(cashDetail.payments[0]?.method).toBe("CASH");
            expect(cashDetail.payments[0]?.status).toBe("PAID");
        } finally {
            await db.delete(schema.parkingSessions).where(eq(schema.parkingSessions.id, cashSession.id));
            await db.delete(schema.auditLogs).where(eq(schema.auditLogs.resourceId, cashSession.id));
        }
    } finally {
        await db.delete(schema.parkingSessions).where(eq(schema.parkingSessions.id, manual.id));
        await db
            .update(schema.parkingSpaces)
            .set({ status: "AVAILABLE" })
            .where(eq(schema.parkingSpaces.id, place!.space.id));
        await db.delete(schema.auditLogs).where(eq(schema.auditLogs.resourceId, manual.id));
    }
    const plate = `TEST${Date.now().toString().slice(-10)}`;
    const input = {
        licensePlate: plate,
        vehicleType: place!.space.vehicleType,
        entryGateId: entry!.id,
        spaceId: place!.space.id,
    };
    await expect(viewer.sessions.create(input)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller.sessions.create({ ...input, licensePlate: "" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    const created = await caller.sessions.create(input);
    try {
        const occupied = await db
            .select()
            .from(schema.parkingSpaces)
            .where(eq(schema.parkingSpaces.id, place!.space.id));
        expect(occupied[0]?.status).toBe("OCCUPIED");
        await expect(caller.parking.removeSpace({ id: place!.space.id })).rejects.toMatchObject({ code: "CONFLICT" });
        await expect(caller.sessions.create(input)).rejects.toMatchObject({ code: "CONFLICT" });
        await db
            .update(schema.parkingSessions)
            .set({ entryTime: new Date(Date.now() - 90 * 60_000) })
            .where(eq(schema.parkingSessions.id, created.id));
        const quote = await caller.sessions.quote({ sessionId: created.id });
        expect(quote.feeVnd).toBeGreaterThan(0);
        await expect(caller.sessions.exit({ sessionId: created.id, exitGateId: exit!.id })).rejects.toMatchObject({
            code: "BAD_REQUEST",
        });
        const charged = await caller.sessions.exit({
            sessionId: created.id,
            exitGateId: exit!.id,
            reason: "Kiểm tra trực tiếp tại cổng",
        });
        await expect(
            caller.sessions.pay({ sessionId: created.id, method: "SIMULATED", amountVnd: charged.feeVnd + 1 }),
        ).rejects.toMatchObject({ code: "BAD_REQUEST" });
        const [first, repeated] = await Promise.all([
            caller.sessions.pay({ sessionId: created.id, method: "SIMULATED" }),
            caller.sessions.pay({ sessionId: created.id, method: "SIMULATED" }),
        ]);
        expect(repeated.paymentId).toBe(first.paymentId);
        await caller.sessions.complete({ sessionId: created.id });
        const detail = await caller.sessions.get({ sessionId: created.id });
        expect(detail.status).toBe("COMPLETED");
        expect(detail.payments).toHaveLength(1);
        expect(detail.auditLogs.length).toBeGreaterThanOrEqual(4);
        const free = await db.select().from(schema.parkingSpaces).where(eq(schema.parkingSpaces.id, place!.space.id));
        expect(free[0]?.status).toBe("AVAILABLE");
        const [camera] = await db.select().from(schema.cameras).limit(1);
        const event = {
            schemaVersion: 1 as const,
            eventId: `test-${plate}`,
            cameraId: camera!.id,
            capturedAt: new Date().toISOString(),
            plateNumber: plate,
            confidence: 0.95,
            boundingBox: { x: 0.1, y: 0.2, width: 0.4, height: 0.2, coordinateSpace: "normalized" as const },
        };
        const detection = await caller.gates.ingest(event);
        expect((await caller.gates.ingest(event)).duplicate).toBe(true);
        await caller.gates.verify({ detectionId: detection.id, verified: true, reason: "Đối chiếu biển số thủ công" });
        expect(
            (await db.select().from(schema.plateDetections).where(eq(schema.plateDetections.id, detection.id)))[0]
                ?.verified,
        ).toBe(true);
        await db.delete(schema.plateDetections).where(eq(schema.plateDetections.id, detection.id));
        const [device] = await db.select().from(schema.devices).limit(1);
        await expect(viewer.devices.command({ deviceId: device!.id, command: "barrier.open" })).rejects.toMatchObject({
            code: "FORBIDDEN",
        });
        await expect(caller.devices.command({ deviceId: device!.id, command: "buzzer.beep" })).rejects.toMatchObject({
            code: "BAD_REQUEST",
        });
        const command = await caller.devices.command({
            deviceId: device!.id,
            command: "barrier.open",
            payload: { simulateTimeout: true },
        });
        expect(command.status).toBe("TIMEOUT");
        await db.delete(schema.deviceCommands).where(eq(schema.deviceCommands.id, command.commandId));
        const stats = await caller.analytics.report({
            from: new Date(Date.now() - 86400000).toISOString(),
            to: new Date().toISOString(),
        });
        expect(stats.revenueVnd).toBeGreaterThanOrEqual(charged.feeVnd);
        expect(stats.daily.length).toBeGreaterThan(0);
        await expect(
            Promise.resolve(db.execute(sql`INSERT INTO payments (session_id, amount_vnd) VALUES (${created.id}, -1)`)),
        ).rejects.toBeDefined();
    } finally {
        await db.delete(schema.parkingSessions).where(eq(schema.parkingSessions.id, created.id));
        await db
            .update(schema.parkingSpaces)
            .set({ status: "AVAILABLE" })
            .where(eq(schema.parkingSpaces.id, place!.space.id));
        await db.delete(schema.auditLogs).where(eq(schema.auditLogs.resourceId, created.id));
    }
});
