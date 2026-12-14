import { expect, test } from "bun:test";
import { plateDetectionEventSchema, MockDetectionProvider } from "../src/integrations/ai/provider.ts";
import { deviceStateSchema, MockDeviceGateway } from "../src/integrations/devices/gateway.ts";
import { MockCameraProvider, cameraStreamAccessSchema } from "../src/integrations/camera/provider.ts";
import { SimulatedPaymentProvider } from "../src/integrations/payments/provider.ts";
const id = "10000000-0000-0000-0000-000000000001";
test("external event validation rejects invalid IDs, dates, bounds and confidence", () => {
    const valid = {
        schemaVersion: 1,
        eventId: "event",
        cameraId: id,
        capturedAt: new Date().toISOString(),
        plateNumber: "51G12345",
        confidence: 0.9,
        boundingBox: { x: 0.1, y: 0.2, width: 0.2, height: 0.1, coordinateSpace: "normalized" },
    };
    expect(new MockDetectionProvider().normalizeExternalEvent(valid).eventId).toBe("event");
    for (const patch of [
        { cameraId: "invalid" },
        { capturedAt: "yesterday" },
        { confidence: 1.2 },
        { boundingBox: { ...valid.boundingBox, x: 0.95 } },
        { snapshotUrl: "http://user:secret@internal/photo" },
    ])
        expect(plateDetectionEventSchema.safeParse({ ...valid, ...patch }).success).toBe(false);
});
test("camera mock explicitly returns no feed and rejects credential URLs", async () => {
    expect(await new MockCameraProvider().getStreamAccess(id)).toBeNull();
    expect(
        cameraStreamAccessSchema.safeParse({ protocol: "webrtc", playbackUrl: "rtsp://user:secret@internal/live" })
            .success,
    ).toBe(false);
});
test("controller boot state accepts unknown barrier positions but rejects invalid statuses", () => {
    const state = { deviceId: id, online: true, slots: [], barriers: [{ type: "ENTRY", status: "UNKNOWN" }] };
    expect(deviceStateSchema.safeParse(state).success).toBe(true);
    expect(deviceStateSchema.safeParse({ ...state, barriers: [{ type: "ENTRY", status: "BROKEN" }] }).success).toBe(
        false,
    );
});
test("device simulator handles commands and timeout without physical effects", async () => {
    const gateway = new MockDeviceGateway();
    const request = { deviceId: id, capability: "barrier.open" as const, timeoutMs: 30000, idempotencyKey: "unique" };
    expect((await gateway.requestCommand(request)).status).toBe("ACCEPTED");
    expect((await gateway.requestCommand({ ...request, payload: { simulateTimeout: true } })).status).toBe("TIMEOUT");
});
test("simulated payments return stable references for repeated requests", async () => {
    const provider = new SimulatedPaymentProvider();
    const request = { sessionId: id, amountVnd: 5000, idempotencyKey: "payment-1" };
    expect(await provider.initiatePayment(request)).toEqual(await provider.initiatePayment(request));
});
