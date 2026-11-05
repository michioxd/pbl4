import { z } from "zod";
import mqtt, { type MqttClient } from "mqtt";
import { config } from "../../config.ts";
import { db } from "../../db/client.ts";
import { devices, deviceEvents, parkingSpaces, auditLogs } from "../../db/schema/index.ts";
import { eq, inArray } from "drizzle-orm";

export const deviceCapabilitySchema = z.enum([
    "rfid.read",
    "vehicle.presence",
    "barrier.open",
    "barrier.close",
    "barrier.status",
    "display.show_message",
    "buzzer.beep",
    "ping",
]);

export type DeviceCapability = z.infer<typeof deviceCapabilitySchema>;

export const deviceStatusSchema = z.object({
    deviceId: z.string().uuid(),
    online: z.boolean(),
    lastSeenAt: z.string().datetime().optional(),
    firmwareVersion: z.string().optional(),
});

export const deviceCommandRequestSchema = z.object({
    deviceId: z.string().uuid(),
    capability: deviceCapabilitySchema,
    payload: z.record(z.unknown()).optional(),
    idempotencyKey: z.string().optional(),
    timeoutMs: z.number().int().positive().max(60_000).default(30_000),
});

export const deviceCommandResultSchema = z.object({
    commandId: z.string(),
    status: z.enum(["ACCEPTED", "REJECTED", "TIMEOUT", "ERROR"]),
    message: z.string().optional(),
});

export type DeviceStatus = z.infer<typeof deviceStatusSchema>;
export type DeviceCommandRequest = z.infer<typeof deviceCommandRequestSchema>;
export type DeviceCommandResult = z.infer<typeof deviceCommandResultSchema>;

const deviceRegistrationSchema = z.object({
    deviceId: z.string().uuid(),
    firmwareVersion: z.string().max(64).optional(),
    sensorCount: z.number().int().nonnegative(),
    slots: z
        .array(
            z.object({
                id: z.string().min(1).max(64),
                sensorId: z.string().min(1).max(64),
                occupied: z.boolean().optional(),
            }),
        )
        .max(512),
    barriers: z.array(z.enum(["ENTRY", "EXIT"])).default([]),
    rfid: z.object({ shared: z.literal(true) }).optional(),
    display: z.object({ type: z.literal("LCD1602") }).optional(),
});

export const deviceStateSchema = z.object({
    deviceId: z.string().uuid(),
    online: z.boolean().optional(),
    firmwareVersion: z.string().max(64).optional(),
    slots: z.array(z.object({ id: z.string(), occupied: z.boolean(), sensorId: z.string().optional() })).optional(),
    barriers: z
        .array(
            z.object({
                type: z.enum(["ENTRY", "EXIT"]),
                status: z.enum(["UNKNOWN", "OPEN", "CLOSED", "MOVING", "FAULT"]),
            }),
        )
        .optional(),
});

const deviceEventSchema = z.object({
    eventId: z.string().min(1).max(128),
    deviceId: z.string().uuid(),
    type: z.enum(["rfid.read", "vehicle.presence", "barrier.status", "sensor.state", "visitor.request"]),
    occurredAt: z.string().datetime(),
    payload: z.record(z.unknown()),
});

const commandAckSchema = z.object({
    commandId: z.string().uuid(),
    deviceId: z.string().uuid(),
    status: z.enum(["ACCEPTED", "REJECTED", "COMPLETED", "ERROR"]),
    message: z.string().max(512).optional(),
});

export interface DeviceGateway {
    getDeviceStatus(deviceId: string): Promise<DeviceStatus>;
    requestCommand(command: DeviceCommandRequest): Promise<DeviceCommandResult>;
    /** IDs of devices that have actually registered/sent state over MQTT (live snapshot), not stale DB rows. */
    listOnlineDeviceIds(): string[];
}

export type DeviceSnapshot = z.infer<typeof deviceRegistrationSchema> & {
    online: boolean;
    lastSeenAt: string;
};
export type DeviceRealtimeUpdate = {
    deviceId: string;
    status: "ONLINE" | "OFFLINE";
    snapshot?: DeviceSnapshot;
    reason: "registration" | "state" | "event" | "availability";
};
const deviceSubscribers = new Set<(update: DeviceRealtimeUpdate) => void>();
export function subscribeDeviceUpdates(listener: (update: DeviceRealtimeUpdate) => void): () => void {
    deviceSubscribers.add(listener);
    return () => deviceSubscribers.delete(listener);
}

export class MqttDeviceGateway implements DeviceGateway {
    private readonly client: MqttClient;
    private readonly snapshots = new Map<string, DeviceSnapshot>();
    private readonly pending = new Map<string, (result: DeviceCommandResult) => void>();
    private readonly welcomed = new Set<string>();
    // ponytail: deduplicate the last 100 button events in memory; use durable IDs for multi-instance MQTT consumers.
    private readonly visitorEvents = new Set<string>();
    private readonly prefix: string;
    private readonly heartbeatTimer: ReturnType<typeof setInterval>;

    constructor() {
        this.prefix = config.mqttTopicPrefix;
        this.client = mqtt.connect(config.mqttUrl, {
            username: config.mqttUsername,
            password: config.mqttPassword,
            reconnectPeriod: 5000,
            clientId: `pbl4-api-${crypto.randomUUID()}`,
        });
        this.client.on("connect", () => {
            const topics = [
                `${this.prefix}/device/+/registration`,
                `${this.prefix}/device/+/state`,
                `${this.prefix}/device/+/events`,
                `${this.prefix}/device/+/command-ack`,
                `${this.prefix}/device/+/availability`,
            ];
            void Promise.all(topics.map((topic) => this.client.subscribeAsync(topic, { qos: 1 })))
                .then(() => {
                    console.log(
                        `[MQTT] connected to ${config.mqttUrl}; subscribed to ${topics.length} device topic groups`,
                    );
                })
                .catch((error: unknown) => {
                    console.error(
                        "[MQTT] connected but subscription failed:",
                        error instanceof Error ? error.message : error,
                    );
                });
        });
        this.client.on("message", (topic, payload, packet) => {
            void this.handleMessage(topic, payload, packet.retain).catch((error: unknown) => {
                console.error("[MQTT] message handling failed:", error instanceof Error ? error.message : error);
            });
        });
        this.client.on("close", () => this.welcomed.clear());
        this.client.on("error", (error) => console.error("[MQTT] client error:", error.message));
        this.heartbeatTimer = setInterval(() => void this.heartbeat(), config.deviceHeartbeatMs);
        if (this.heartbeatTimer.unref) this.heartbeatTimer.unref();
    }

    // Actively ping every device with a live snapshot. A device that stops answering
    // (or has only a stale DB row) is marked OFFLINE so command routing never waits on it.
    private async heartbeat(): Promise<void> {
        if (!this.client.connected) return;
        for (const deviceId of this.listOnlineDeviceIds()) {
            try {
                const result = await this.requestCommand({
                    deviceId,
                    capability: "ping",
                    payload: {},
                    timeoutMs: 5000,
                });
                if (result.status !== "ACCEPTED") await this.markOffline(deviceId);
            } catch {
                await this.markOffline(deviceId);
            }
        }
    }

    private async markOffline(deviceId: string): Promise<void> {
        const snapshot = this.snapshots.get(deviceId);
        if (snapshot) snapshot.online = false;
        await db.update(devices).set({ status: "OFFLINE", updatedAt: new Date() }).where(eq(devices.id, deviceId));
        this.publishUpdate(deviceId, "OFFLINE", "availability");
        console.warn(`[MQTT] Device ${deviceId} did not answer ping; marked OFFLINE`);
    }

    async getDeviceStatus(deviceId: string): Promise<DeviceStatus> {
        const snapshot = this.snapshots.get(deviceId);
        return {
            deviceId,
            online: snapshot?.online ?? false,
            lastSeenAt: snapshot?.lastSeenAt,
            firmwareVersion: snapshot?.firmwareVersion,
        };
    }

    listOnlineDeviceIds(): string[] {
        return [...this.snapshots.entries()].filter(([, snapshot]) => snapshot.online).map(([id]) => id);
    }

    async requestCommand(command: DeviceCommandRequest): Promise<DeviceCommandResult> {
        deviceCommandRequestSchema.parse(command);
        const commandId = command.idempotencyKey ?? crypto.randomUUID();
        const payload = JSON.stringify({
            commandId,
            deviceId: command.deviceId,
            type: command.capability,
            payload: command.payload ?? {},
            expiresAt: new Date(Date.now() + command.timeoutMs).toISOString(),
        });
        return new Promise((resolve) => {
            const timer = setTimeout(() => {
                this.pending.delete(commandId);
                resolve({ commandId, status: "TIMEOUT", message: "Device did not acknowledge command" });
            }, command.timeoutMs);
            this.pending.set(commandId, (result) => {
                clearTimeout(timer);
                resolve(result);
            });
            void this.client
                .publishAsync(`${this.prefix}/device/${command.deviceId}/commands`, payload, { qos: 1 })
                .catch((error: unknown) => {
                    this.pending.delete(commandId);
                    clearTimeout(timer);
                    resolve({
                        commandId,
                        status: "ERROR",
                        message: error instanceof Error ? error.message : "MQTT publish failed",
                    });
                });
        });
    }

    private async syncSlots(deviceId: string, slots: { id: string; occupied: boolean }[]): Promise<void> {
        try {
            const codes = slots.map((slot) => slot.id);
            const rows = await db.select().from(parkingSpaces).where(inArray(parkingSpaces.code, codes));
            const byCode = new Map(rows.map((space) => [space.code, space]));
            for (const slot of slots) {
                const space = byCode.get(slot.id);
                if (!space) {
                    console.warn(`[MQTT] No parking space for slot code "${slot.id}" (device ${deviceId})`);
                    continue;
                }
                const desired = slot.occupied ? "OCCUPIED" : "AVAILABLE";
                if (space.status === desired) continue;
                // Never overwrite an operator-reserved or maintenance state from a sensor.
                if (space.status === "RESERVED" || space.status === "MAINTENANCE") {
                    console.warn(`[MQTT] Ignoring sensor for ${space.code}: operator set ${space.status}`);
                    continue;
                }
                await db
                    .update(parkingSpaces)
                    .set({ status: desired, updatedAt: new Date() })
                    .where(eq(parkingSpaces.id, space.id));
                await db.insert(auditLogs).values({
                    actorUsername: "system-sensor",
                    action: "SPACE_OCCUPANCY_CHANGED",
                    resourceType: "parking_space",
                    resourceId: space.id,
                    reason: `${deviceId} slot "${slot.id}" -> ${desired}`,
                    before: { status: space.status },
                    after: { status: desired },
                });
                console.log(`[MQTT] slot ${slot.id} -> ${desired}`);
            }
        } catch (error) {
            console.error("[MQTT] slot sync failed:", error instanceof Error ? error.message : error);
        }
    }

    private async welcomeDevice(deviceId: string): Promise<void> {
        if (this.welcomed.has(deviceId)) return;
        this.welcomed.add(deviceId);
        try {
            const snapshot = this.snapshots.get(deviceId);
            const hasDisplay = snapshot
                ? !!snapshot.display
                : await db
                      .select({ capabilities: devices.capabilities })
                      .from(devices)
                      .where(eq(devices.id, deviceId))
                      .then((rows) => rows[0]?.capabilities.includes("display.show_message"));
            if (!hasDisplay) {
                this.welcomed.delete(deviceId);
                return;
            }
            const { refreshIdleDisplays } = await import("../../modules/sessions/gate-workflow.ts");
            const accepted = await refreshIdleDisplays(deviceId);
            if (!accepted) this.welcomed.delete(deviceId);
            console.log(`[MQTT] idle LCD ${deviceId}: ${accepted ? "ACCEPTED" : "unavailable"}`);
        } catch (error) {
            this.welcomed.delete(deviceId);
            console.error("[MQTT] welcome LCD failed:", error instanceof Error ? error.message : error);
        }
    }

    private async handleMessage(topic: string, raw: Buffer, retained = false): Promise<void> {
        console.log(`[MQTT] IoT message received: ${topic} ${raw.toString("utf8")}`);
        const parts = topic.split("/");
        const kind = parts.at(-1);
        if (!parts[0] || parts[0] !== this.prefix || parts[1] !== "device" || !parts[2] || !kind) return;
        if (kind === "availability") {
            const availability = raw.toString("utf8").trim().replace(/^"|"$/g, "");
            if (availability !== "online" && availability !== "offline") {
                console.error("[MQTT] invalid availability:", availability);
                return;
            }
            if (availability === "offline" || !retained) this.welcomed.delete(parts[2]);
            await db
                .update(devices)
                .set({
                    status: availability === "online" ? "ONLINE" : "OFFLINE",
                    lastSeenAt: availability === "online" ? new Date() : undefined,
                    updatedAt: new Date(),
                })
                .where(eq(devices.id, parts[2]));
            this.publishUpdate(parts[2], availability === "online" ? "ONLINE" : "OFFLINE", "availability");
            return;
        }
        let value: unknown;
        try {
            value = JSON.parse(raw.toString("utf8"));
        } catch (error) {
            console.error("[MQTT] invalid JSON:", error instanceof Error ? error.message : error);
            return;
        }
        if (kind === "registration") {
            const registration = deviceRegistrationSchema.safeParse(value);
            if (registration.success) {
                const existing = await db
                    .select({ id: devices.id })
                    .from(devices)
                    .where(eq(devices.id, registration.data.deviceId))
                    .then((rows) => rows[0]);
                const capabilities = [
                    "rfid.read",
                    "vehicle.presence",
                    ...(registration.data.barriers.length ? ["barrier.open", "barrier.close", "barrier.status"] : []),
                    ...(registration.data.display ? ["display.show_message"] : []),
                    "buzzer.beep",
                ];
                await db
                    .insert(devices)
                    .values({
                        id: registration.data.deviceId,
                        name: `ESP32 ${registration.data.deviceId.slice(0, 8)}`,
                        type: "ESP32",
                        serialNumber: registration.data.deviceId,
                        firmwareVersion: registration.data.firmwareVersion,
                        capabilities,
                        status: "ONLINE",
                        lastSeenAt: new Date(),
                        metadata: {
                            registration: registration.data,
                            slots: registration.data.slots,
                            barriers: registration.data.barriers,
                            rfid: registration.data.rfid,
                            display: registration.data.display,
                        },
                        updatedAt: new Date(),
                    })
                    .onConflictDoUpdate({
                        target: devices.id,
                        set: {
                            firmwareVersion: registration.data.firmwareVersion,
                            capabilities,
                            status: "ONLINE",
                            lastSeenAt: new Date(),
                            metadata: {
                                registration: registration.data,
                                slots: registration.data.slots,
                                barriers: registration.data.barriers,
                                rfid: registration.data.rfid,
                                display: registration.data.display,
                            },
                            updatedAt: new Date(),
                        },
                    });
                this.snapshots.set(registration.data.deviceId, {
                    ...registration.data,
                    online: true,
                    lastSeenAt: new Date().toISOString(),
                });
                this.publishUpdate(registration.data.deviceId, "ONLINE", "registration");
                if (!retained) void this.welcomeDevice(registration.data.deviceId);
                console.log(
                    `[MQTT] ${existing ? "device reconnected" : "new device connected"}: ` +
                        `${registration.data.deviceId} (${registration.data.slots.length} slots)`,
                );
            } else console.error("[MQTT] invalid registration:", registration.error.message);
            return;
        }
        if (kind === "state") {
            const state = deviceStateSchema.safeParse(value);
            if (!state.success) {
                console.error("[MQTT] invalid device state:", state.error.message);
                return;
            }
            const previous = this.snapshots.get(state.data.deviceId);
            if (previous) {
                const previousSlots = new Map(previous.slots.map((slot) => [slot.id, slot]));
                this.snapshots.set(state.data.deviceId, {
                    ...previous,
                    firmwareVersion: state.data.firmwareVersion ?? previous.firmwareVersion,
                    slots:
                        state.data.slots?.map((slot) => ({
                            id: slot.id,
                            sensorId: slot.sensorId ?? previousSlots.get(slot.id)?.sensorId ?? "unknown",
                            occupied: slot.occupied,
                        })) ?? previous.slots,
                    online: state.data.online ?? true,
                    lastSeenAt: new Date().toISOString(),
                });
            }
            this.publishUpdate(state.data.deviceId, "ONLINE", "state");
            await db
                .update(devices)
                .set({
                    status: "ONLINE",
                    firmwareVersion: state.data.firmwareVersion,
                    lastSeenAt: new Date(),
                    metadata: state.data,
                    updatedAt: new Date(),
                })
                .where(eq(devices.id, state.data.deviceId));
            if (!retained && state.data.online !== false) void this.welcomeDevice(state.data.deviceId);
            if (state.data.slots?.length) void this.syncSlots(state.data.deviceId, state.data.slots);
            return;
        }
        if (kind === "command-ack") {
            const ack = commandAckSchema.safeParse(value);
            if (!ack.success) {
                console.error("[MQTT] invalid command ACK:", ack.error.message);
                return;
            }
            this.pending.get(ack.data.commandId)?.({
                commandId: ack.data.commandId,
                status: ack.data.status === "COMPLETED" ? "ACCEPTED" : ack.data.status,
                message: ack.data.message,
            });
            this.pending.delete(ack.data.commandId);
            return;
        }
        if (kind === "events") {
            const event = deviceEventSchema.safeParse(value);
            if (!event.success) {
                console.error("[MQTT] invalid device event:", event.error.message);
                return;
            }
            console.log(
                `[MQTT] IoT event ${event.data.type} from ${event.data.deviceId}:`,
                JSON.stringify(event.data.payload),
            );
            await db
                .insert(deviceEvents)
                .values({
                    deviceId: event.data.deviceId,
                    eventType: event.data.type,
                    payload: event.data.payload,
                    recordedAt: new Date(event.data.occurredAt),
                })
                .onConflictDoNothing();
            await db
                .update(devices)
                .set({ status: "ONLINE", lastSeenAt: new Date(), updatedAt: new Date() })
                .where(eq(devices.id, event.data.deviceId));
            this.publishUpdate(event.data.deviceId, "ONLINE", "event");

            if (event.data.type === "visitor.request") {
                const payload = z
                    .object({ direction: z.enum(["ENTRY", "EXIT"]) })
                    .strict()
                    .safeParse(event.data.payload);
                const eventKey = `${event.data.deviceId}:${event.data.eventId}`;
                if (
                    retained ||
                    event.data.deviceId !== parts[2] ||
                    !payload.success ||
                    Math.abs(Date.now() - Date.parse(event.data.occurredAt)) > 10_000 ||
                    this.visitorEvents.has(eventKey)
                )
                    return;
                this.visitorEvents.add(eventKey);
                if (this.visitorEvents.size > 100) this.visitorEvents.delete(this.visitorEvents.values().next().value!);
                void import("../../modules/sessions/gate-workflow.ts")
                    .then(({ handleVisitorButton }) =>
                        handleVisitorButton({
                            deviceId: event.data.deviceId,
                            direction: payload.data.direction,
                        }),
                    )
                    .catch((error) =>
                        console.error("[MQTT] Visitor button failed:", error instanceof Error ? error.message : error),
                    );
            }
            if (event.data.type === "rfid.read") {
                const payload = event.data.payload as { uid?: string; direction?: "ENTRY" | "EXIT" };
                if (payload?.uid) {
                    console.log(
                        `[MQTT] Triggering RFID workflow for ${event.data.deviceId}: UID=${payload.uid}, direction=${payload.direction ?? "auto"}`,
                    );
                    const uid = payload.uid.trim().toUpperCase();
                    void import("../../modules/sessions/gate-workflow.ts")
                        .then(({ handleGateRfid }) =>
                            handleGateRfid({ uid, direction: payload.direction, deviceId: event.data.deviceId }),
                        )
                        .catch(async () => {
                            // No live detection context (e.g. shared reader without camera): self-capture plate.
                            const { handleRfidScan } = await import("../../modules/sessions/rfid-service.ts");
                            return handleRfidScan({
                                uid,
                                direction: payload.direction,
                                deviceId: event.data.deviceId,
                            });
                        })
                        .catch((err: unknown) => {
                            console.error(
                                "[MQTT] RFID scan workflow failed:",
                                err instanceof Error ? err.message : err,
                            );
                        });
                }
            }
            return;
        }
    }

    private publishUpdate(
        deviceId: string,
        status: "ONLINE" | "OFFLINE",
        reason: DeviceRealtimeUpdate["reason"],
    ): void {
        const snapshot = this.snapshots.get(deviceId);
        const update = { deviceId, status, snapshot, reason };
        for (const listener of deviceSubscribers) listener(update);
    }
}

// ponytail: MQTT adapter; implement when ESP32 MQTT broker details are known
export class MockDeviceGateway implements DeviceGateway {
    async getDeviceStatus(deviceId: string): Promise<DeviceStatus> {
        return { deviceId, online: false };
    }

    listOnlineDeviceIds(): string[] {
        return [];
    }

    async requestCommand(command: DeviceCommandRequest): Promise<DeviceCommandResult> {
        deviceCommandRequestSchema.parse(command);
        if (command.payload?.simulateTimeout === true)
            return {
                commandId: command.idempotencyKey ?? crypto.randomUUID(),
                status: "TIMEOUT",
                message: "Mô phỏng hết thời gian chờ",
            };
        return {
            commandId: command.idempotencyKey ?? crypto.randomUUID(),
            status: "ACCEPTED",
            message: `Mô phỏng: ${command.capability}`,
        };
    }
}

export const deviceGateway: DeviceGateway =
    config.integrationMode === "mqtt" ? new MqttDeviceGateway() : new MockDeviceGateway();
