import assert from "node:assert/strict";
process.env.INTEGRATION_MODE = "mock";
process.env.DATABASE_URL ??= "postgres://localhost/pbl4";
const { handleRfidScan } = await import("../src/modules/sessions/rfid-service.ts");
const { deviceGateway } = await import("../src/integrations/devices/gateway.ts");
const { subscribeRfidProcess } = await import("../src/modules/sessions/rfid-events.ts");
const schema = await import("../src/db/schema/index.ts");
import type { DB } from "../src/db/client.ts";
import type { DeviceCommandRequest } from "../src/integrations/devices/gateway.ts";

const id = crypto.randomUUID(), gateId = crypto.randomUUID(), lotId = crypto.randomUUID();
const sessionId = crypto.randomUUID();
const commands: DeviceCommandRequest[] = [];
const events: unknown[] = [];
const unsubscribe = subscribeRfidProcess(e => events.push(e));
const oldRequest = deviceGateway.requestCommand, oldTimer = globalThis.setTimeout;
const pricing = { baseFeeVnd: 5000, baseMinutes: 60, additionalFeeVnd: 3000, additionalMinutes: 60, maxDailyFeeVnd: 100000 };
function fixture(direction: "ENTRY" | "EXIT", registered = false) {
    const writes: { table: unknown; value: any }[] = [];
    const rows = new Map<unknown, unknown[]>([
        [schema.devices, [{ id, gateId, capabilities: ["barrier.open", "barrier.close", "display.show_message"] }]],
        [schema.gates, [{ id: gateId, lotId, type: direction, isActive: true }]],
        [schema.vehicles, registered ? [{ id: crypto.randomUUID(), normalizedPlate: "51G12345" }] : []],
        [schema.parkingSessions, direction === "ENTRY" ? [] : [{ id: sessionId, lotId, licensePlate: "51G-12345", vehicleId: null,
            entryTime: new Date(Date.now() - 60_000), pricingSnapshot: pricing, spaceId: crypto.randomUUID(), entryDetectionId: crypto.randomUUID() }]],
        [schema.parkingSpaces, [{ space: { id: crypto.randomUUID() } }]],
        [schema.pricingRules, [{ id: crypto.randomUUID(), ...pricing }]],
        [schema.cameras, [{ id: crypto.randomUUID() }]],
        [schema.plateDetections, [{ snapshotUrl: "data:image/jpeg;base64,ENTRY", boundingBox: null }]],
    ]);
    const chain = (result: unknown[]): any => {
        const p = Promise.resolve(result) as any;
        for (const method of ["where", "limit", "orderBy", "innerJoin"]) p[method] = () => p;
        return p;
    };
    const database: any = {
        select: () => ({ from: (table: unknown) => chain(rows.get(table) ?? []) }),
        execute: async () => [],
        transaction: async (fn: (tx: DB) => unknown) => fn(database),
        insert: (table: unknown) => ({ values: (value: unknown) => {
            writes.push({ table, value });
            const p = chain([{ id: table === schema.parkingSessions ? sessionId : crypto.randomUUID() }]);
            p.onConflictDoUpdate = p.onConflictDoNothing = p.returning = () => p;
            return p;
        } }),
        update: (table: unknown) => ({ set: (value: unknown) => { writes.push({ table, value }); return chain([]); } }),
    };
    const input = { uid: "", visitorButton: true, direction, gateId, deviceId: id, dbClient: database as DB,
        detection: { schemaVersion: 1 as const, type: "license_plate_detected" as const, eventId: crypto.randomUUID(),
            camera: direction === "ENTRY" ? "entry" as const : "exit" as const, plate: "51G-12345", timestamp: new Date().toISOString(),
            bbox: { x1: 1, y1: 1, x2: 90, y2: 30 }, frame: { width: 100, height: 100 }, crop: "CROP" } };
    return { input, writes };
}
try {
    deviceGateway.requestCommand = async c => { commands.push(c); return { commandId: crypto.randomUUID(), status: "ACCEPTED" }; };
    globalThis.setTimeout = (() => 1) as unknown as typeof setTimeout;
    const entry = fixture("ENTRY");
    await handleRfidScan(entry.input);
    assert.equal(entry.writes.find(w => w.table === schema.parkingSessions)?.value.notes, "VISITOR_BUTTON");
    assert.equal(entry.writes.find(w => w.table === schema.plateDetections)?.value.snapshotUrl, "data:image/jpeg;base64,CROP");
    assert(commands.some(c => c.capability === "barrier.open" && c.payload?.barrier === "ENTRY"));

    commands.length = 0;
    const exit = fixture("EXIT");
    const quote = await handleRfidScan(exit.input);
    assert.equal(quote.awaitingPayment, true);
    assert.equal(quote.feeVnd, 5000);
    assert.equal(exit.writes.length, 0, "a quote must not complete the session or free its slot");
    assert(!commands.some(c => c.capability === "barrier.open"));
    assert.equal((events.at(-1) as any).entrySnapshotUrl, "data:image/jpeg;base64,ENTRY");

    const paid = fixture("EXIT");
    await handleRfidScan({ ...paid.input, confirmPayment: true, expectedSessionId: sessionId, expectedFeeVnd: 5000, userId: crypto.randomUUID() });
    assert(commands.some(c => c.capability === "barrier.open" && c.payload?.barrier === "EXIT"));
    assert.equal(paid.writes.find(w => w.table === schema.payments)?.value.status, "PAID");
    assert.equal(paid.writes.find(w => w.table === schema.parkingSessions)?.value.status, "COMPLETED");

    commands.length = 0;
    await assert.rejects(handleRfidScan({ ...fixture("EXIT").input, confirmPayment: true, expectedSessionId: sessionId, expectedFeeVnd: 5000 }), /nhân viên/);
    await assert.rejects(handleRfidScan({ ...fixture("EXIT").input, expectedSessionId: crypto.randomUUID() }), /phiên đỗ đã thay đổi/);
    await assert.rejects(handleRfidScan(fixture("ENTRY", true).input), /đúng thẻ/);
    assert(!commands.some(c => c.capability === "barrier.open"));
    console.log("Visitor button workflow checks passed");
} finally {
    deviceGateway.requestCommand = oldRequest;
    globalThis.setTimeout = oldTimer;
    unsubscribe();
}
