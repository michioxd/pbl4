import assert from "node:assert/strict";

// No broker or database connection is needed by this check.
process.env.INTEGRATION_MODE = "mock";
process.env.DATABASE_URL ??= "postgres://localhost/pbl4";
const { MqttDeviceGateway } = await import("../src/integrations/devices/gateway.ts");

const deviceId = "00000000-0000-4000-8000-5878e9f4e9d4";
const welcomed = new Set<string>();
const snapshots = new Map<string, { display?: { type: string } }>([[deviceId, { display: { type: "LCD1602" } }]]);
const commands: unknown[] = [];
let status = "ACCEPTED";
let fail = false;
const gateway = Object.assign(Object.create(MqttDeviceGateway.prototype), {
    welcomed,
    snapshots,
    requestCommand: async (command: unknown) => {
        commands.push(command);
        if (fail) throw new Error("test publish failure");
        return { commandId: "test", status };
    },
});

await Promise.all([gateway.welcomeDevice(deviceId), gateway.welcomeDevice(deviceId)]);
assert.equal(commands.length, 1, "concurrent heartbeats must not duplicate the welcome");
assert.deepEqual(commands[0], {
    deviceId,
    capability: "display.show_message",
    payload: { line1: "PBL4 PARKING", line2: "MOI QUET THE", durationMs: 5000 },
    timeoutMs: 5000,
});
await gateway.welcomeDevice(deviceId);
assert.equal(commands.length, 1, "successful welcome must not overwrite RFID messages on each heartbeat");

welcomed.clear();
status = "REJECTED";
await gateway.welcomeDevice(deviceId);
assert.equal(welcomed.has(deviceId), false, "unsynchronized clock/rejected command must allow retry");
status = "TIMEOUT";
await gateway.welcomeDevice(deviceId);
assert.equal(welcomed.has(deviceId), false, "missing ACK must allow retry");
status = "ACCEPTED";
await gateway.welcomeDevice(deviceId);
assert.equal(welcomed.has(deviceId), true);

welcomed.clear();
fail = true;
await gateway.welcomeDevice(deviceId);
assert.equal(welcomed.has(deviceId), false, "publish errors must allow retry");
fail = false;
snapshots.set(deviceId, {});
const count = commands.length;
await gateway.welcomeDevice(deviceId);
assert.equal(commands.length, count, "devices without a display must not receive LCD commands");
console.log("Device welcome checks passed");
