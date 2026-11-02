import { expect, test } from "bun:test";
import { WebSocketServer } from "ws";
import { DetectorWsConsumer, detectorWireSchema } from "../src/integrations/ai/detector-ws.ts";
import { DetectorDetectionProvider, normalizeDetectorEvent } from "../src/integrations/ai/provider.ts";
import type { DB } from "../src/db/client.ts";

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const event = {
    schemaVersion: 1,
    type: "license_plate_detected",
    eventId: "10000000-0000-4000-8000-000000000001",
    camera: "entry",
    plate: "30A-12345",
    bbox: { x1: 0, y1: 1, x2: 80, y2: 30 },
    frame: { width: 100, height: 50 },
    confidence: 0.88,
    timestamp: "2026-10-22T19:00:00Z",
} as const;

test("provider maps wire bounds and persists mapped cameras idempotently", async () => {
    const cameraId = "40000000-0000-0000-0000-000000000001";
    const normalized = normalizeDetectorEvent({ ...event, plate: "29AB-12345" }, cameraId);
    expect(normalized.plateNumber).toBe("29AB-12345");
    expect(normalized.boundingBox).toEqual({ x: 0, y: 0.02, width: 0.8, height: 0.58, coordinateSpace: "normalized" });
    expect(normalized.cameraId).toBe(cameraId);
    expect(normalizeDetectorEvent({ ...event, confidence: undefined }, cameraId).confidence).toBe(0);
    const rows: unknown[] = [];
    let matches = [{ id: cameraId, gateId: null }];
    const database = {
        select: () => ({ from: () => ({ where: () => ({ limit: async () => matches }) }) }),
        insert: () => ({
            values: (value: unknown) => ({
                onConflictDoNothing: async (target: unknown) => {
                    expect(target).toBeDefined();
                    rows.push(value);
                },
            }),
        }),
    } as unknown as DB;
    const provider = new DetectorDetectionProvider();
    // An unreachable local endpoint keeps this test independent of the running detector.
    provider.start(database, "ws://127.0.0.1:1");
    try {
        await provider.ingest(event);
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ cameraId, externalEventId: event.eventId, plateNumber: event.plate });
        matches = [];
        await expect(provider.ingest(event)).rejects.toThrow("Expected one active camera");
        matches = [
            { id: cameraId, gateId: null },
            { id: cameraId, gateId: null },
        ];
        await expect(provider.ingest(event)).rejects.toThrow("Expected one active camera");
        expect(rows).toHaveLength(1);
    } finally {
        provider.stop();
    }
});

async function until(check: () => boolean, timeout = 1500): Promise<void> {
    const start = Date.now();
    while (!check()) {
        if (Date.now() - start > timeout) throw new Error("Timed out waiting for detector consumer");
        await sleep(10);
    }
}

test("wire schema rejects invalid plate, timestamp, confidence, bounds and extra fields", () => {
    expect(detectorWireSchema.safeParse(event).success).toBe(true);
    for (const patch of [
        { plate: "30A12345" },
        { timestamp: "2026-10-22T19:00:00+07:00" },
        { confidence: 1.1 },
        { bbox: { ...event.bbox, x2: 101 } },
        { camera: "unknown" },
        { extra: true },
    ])
        expect(detectorWireSchema.safeParse({ ...event, ...patch }).success).toBe(false);
});

test("consumer accepts valid events, ignores invalid events, reconnects and stops", async () => {
    const server = new WebSocketServer({ port: 0 });
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("No test server address");
    let connections = 0;
    server.on("connection", (socket) => {
        connections++;
        socket.send("not json");
        socket.send(JSON.stringify({ ...event, bbox: { ...event.bbox, x2: 500 } }));
        socket.send(JSON.stringify(event));
    });
    const received: string[] = [];
    const consumer = new DetectorWsConsumer(
        `ws://127.0.0.1:${address.port}`,
        (data) => received.push(data.eventId),
        20,
    );
    try {
        consumer.start();
        consumer.start();
        await until(() => received.length === 1);
        expect(connections).toBe(1);
        expect(consumer.recent).toEqual([event]);
        for (const socket of server.clients) socket.close();
        await until(() => received.length === 2);
        expect(connections).toBe(2);
        consumer.stop();
        await sleep(60);
        expect(connections).toBe(2);
        expect(consumer.recent.length).toBe(2);
    } finally {
        consumer.stop();
        await new Promise<void>((resolve) => server.close(() => resolve()));
    }
});

test("consumer retries connection failures and stop cancels pending retry", async () => {
    const probe = new WebSocketServer({ port: 0 });
    const address = probe.address();
    if (!address || typeof address === "string") throw new Error("No test server address");
    const port = address.port;
    await new Promise<void>((resolve) => probe.close(() => resolve()));
    const consumer = new DetectorWsConsumer(`ws://127.0.0.1:${port}`, undefined, 100);
    consumer.start();
    await sleep(30);
    const server = new WebSocketServer({ port });
    let connections = 0;
    server.on("connection", () => connections++);
    try {
        await until(() => connections === 1);
        consumer.stop();
        await sleep(150);
        expect(connections).toBe(1);
    } finally {
        consumer.stop();
        await new Promise<void>((resolve) => server.close(() => resolve()));
    }
});
