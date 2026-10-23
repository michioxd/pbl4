import { z } from "zod";
import mqtt, { type MqttClient } from "mqtt";
import { config } from "../../config.ts";
import { db } from "../../db/client.ts";
import { devices, deviceEvents } from "../../db/schema/index.ts";
import { eq } from "drizzle-orm";

export const deviceCapabilitySchema = z.enum([
    "rfid.read",
    "vehicle.presence",
    "barrier.open",
    "barrier.close",
    "barrier.status",
    "display.show_message",
    "buzzer.beep",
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
    slots: z
        .array(z.object({ id: z.string(), occupied: z.boolean(), sensorId: z.string().optional() }))
        .optional(),
    barriers: z
        .array(z.object({ type: z.enum(["ENTRY", "EXIT"]), status: z.enum(["UNKNOWN", "OPEN", "CLOSED", "MOVING", "FAULT"]) }))
        .optional(),
});

const deviceEventSchema = z.object({
    eventId: z.string().min(1).max(128),
    deviceId: z.string().uuid(),
    type: z.enum(["rfid.read", "vehicle.presence", "barrier.status", "sensor.state"]),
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
    private readonly prefix: string;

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
        this.client.on("message", (topic, payload) => {
            void this.handleMessage(topic, payload).catch((error: unknown) => {
                console.error("[MQTT] message handling failed:", error instanceof Error ? error.message : error);
            });
        });
        this.client.on("error", (error) => console.error("[MQTT] client error:", error.message));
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

    private async handleMessage(topic: string, raw: Buffer): Promise<void> {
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

            if (event.data.type === "rfid.read") {
                const payload = event.data.payload as { uid?: string; direction?: "ENTRY" | "EXIT" };
                if (payload?.uid) {
                    console.log(
                        `[MQTT] Triggering RFID workflow for ${event.data.deviceId}: UID=${payload.uid}, direction=${payload.direction ?? "auto"}`,
                    );
                    void import("../../modules/sessions/rfid-service.ts")
                        .then(({ handleRfidScan }) =>
                            handleRfidScan({
                                uid: payload.uid!,
                                direction: payload.direction,
                                deviceId: event.data.deviceId,
                            }),
                        )
                        .catch((err: unknown) => {
                            console.error("[MQTT] RFID scan workflow failed:", err instanceof Error ? err.message : err);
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
