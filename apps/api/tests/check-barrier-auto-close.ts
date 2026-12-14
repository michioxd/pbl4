import assert from "node:assert/strict";

process.env.INTEGRATION_MODE = "mock";
process.env.DATABASE_URL ??= "postgres://localhost/pbl4";
const { openBarrier } = await import("../src/modules/sessions/rfid-service.ts");
const { deviceGateway } = await import("../src/integrations/devices/gateway.ts");
const { devices } = await import("../src/db/schema/index.ts");
import type { DB } from "../src/db/client.ts";
import type { DeviceCommandRequest } from "../src/integrations/devices/gateway.ts";

const deviceId = "00000000-0000-4000-8000-5878e9f4e9d4";
const gateId = "30000000-0000-0000-0000-000000000001";
let preferences: Record<string, number | undefined> | undefined;
const database = {
    select: () => ({
        from: (table: unknown) => ({
            where: () => {
                const rows =
                    table === devices
                        ? [{ id: deviceId, gateId, capabilities: ["barrier.open", "barrier.close"] }]
                        : preferences
                          ? [{ value: preferences }]
                          : [];
                return Object.assign(Promise.resolve(rows), { limit: async () => rows });
            },
        }),
    }),
} as unknown as DB;
const commands: DeviceCommandRequest[] = [];
const timers = new Map<number, { callback: () => void; ms: number }>();
let nextTimer = 0;
const originalRequest = deviceGateway.requestCommand;
const originalSetTimeout = globalThis.setTimeout;
const originalClearTimeout = globalThis.clearTimeout;
try {
    deviceGateway.requestCommand = async (command) => {
        commands.push(command);
        return { commandId: command.idempotencyKey ?? crypto.randomUUID(), status: "ACCEPTED" };
    };
    globalThis.setTimeout = ((callback: () => void, ms: number) => {
        timers.set(++nextTimer, { callback, ms });
        return nextTimer;
    }) as unknown as typeof setTimeout;
    globalThis.clearTimeout = ((timer: number) => {
        timers.delete(timer);
    }) as unknown as typeof clearTimeout;

    for (const direction of ["ENTRY", "EXIT"] as const) {
        for (const value of [undefined, {}, { entryBarrierAutoCloseSeconds: 7, exitBarrierAutoCloseSeconds: 9 }]) {
            preferences = value;
            await openBarrier(database, undefined, gateId, direction, crypto.randomUUID());
            assert.equal(timers.size, 1);
            const [id, timer] = [...timers][0]!;
            assert.equal(
                timer.ms,
                value && "entryBarrierAutoCloseSeconds" in value ? (direction === "ENTRY" ? 7000 : 9000) : 5000,
            );
            timers.delete(id);
            timer.callback();
            assert.equal(commands.at(-1)?.capability, "barrier.close");
            assert.equal(
                commands.at(-1)?.deviceId,
                commands.at(-2)?.deviceId,
                "close must target the device that opened",
            );
            assert.deepEqual(commands.at(-1)?.payload, { barrier: direction });
        }
        preferences = { entryBarrierAutoCloseSeconds: 0, exitBarrierAutoCloseSeconds: 0 };
        await openBarrier(database, deviceId, gateId, direction, crypto.randomUUID());
        assert.equal(timers.size, 0, "explicit 0 keeps manual-close mode");
    }
    console.log("Barrier auto-close checks passed");
} finally {
    deviceGateway.requestCommand = originalRequest;
    globalThis.setTimeout = originalSetTimeout;
    globalThis.clearTimeout = originalClearTimeout;
}
