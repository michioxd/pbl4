import { and, desc, eq, gte, ilike, inArray, or, sql } from "drizzle-orm";
import { db } from "../../db/client.ts";
import {
    auditLogs,
    cameras,
    deviceCommands,
    deviceEvents,
    devices,
    gates,
    parkingSessions,
    parkingSpaces,
    parkingZones,
    payments,
    plateDetections,
    pricingRules,
    rfidTags,
    vehicles,
} from "../../db/schema/index.ts";
import { calculateFeeVnd, type PricingSnapshot } from "../../modules/sessions/pricing.ts";
import { publishRfidProcess } from "../../modules/sessions/rfid-events.ts";
import { config } from "../../config.ts";
import { publishDeviceRealtimeUpdate } from "./gateway.ts";
import { mqttBroker } from "./mqtt-broker.ts";

const DEFAULT_DEVICE_ID = "80000000-0000-0000-0000-000000000001";
const ENTRY_GATE_ID = "30000000-0000-0000-0000-000000000001";
const EXIT_GATE_ID = "30000000-0000-0000-0000-000000000002";
const ENTRY_CAMERA_ID = "40000000-0000-0000-0000-000000000001";

export function toLcdAscii(input: string, maxLen = 20): string {
    const normalized = input
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/đ/g, "d")
        .replace(/Đ/g, "D")
        .replace(/[^\x20-\x7E]/g, " ")
        .trim();
    return normalized.slice(0, maxLen);
}

export function normalizePlate(plate: string): string {
    return plate.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export interface LiveHardwareState {
    online: boolean;
    lastSeenAt: string | null;
    ip: string | null;
    rssi: number | null;
    firmwareVersion: string;
    barrierEntry: "OPEN" | "CLOSED";
    barrierExit: "OPEN" | "CLOSED";
    irEntryTrigger: boolean;
    irEntrySafety: boolean;
    irExitTrigger: boolean;
    irExitSafety: boolean;
    lastRfidUid: string | null;
    lastRfidAt: string | null;
    lastActionMessage: string | null;
    lcd1Lines: [string, string, string, string];
    lcd2Lines: [string, string, string, string];
}

class HardwareController {
    private state: LiveHardwareState = {
        online: false,
        lastSeenAt: null,
        ip: null,
        rssi: null,
        firmwareVersion: "2.0.0-MQTT",
        barrierEntry: "CLOSED",
        barrierExit: "CLOSED",
        irEntryTrigger: false,
        irEntrySafety: false,
        irExitTrigger: false,
        irExitSafety: false,
        lastRfidUid: null,
        lastRfidAt: null,
        lastActionMessage: "Hệ thống sẵn sàng",
        lcd1Lines: ["=== BAI DO XE AI ===", "CONG VAO SAN SANG", "MOI DUA XE VAO VI TRI", "DANG TAI CHO TRONG.."],
        lcd2Lines: ["=== BAI DO XE AI ===", "CONG RA SAN SANG", "MOI QUET THE KHI RA", "CHUC QUY KHACH VUI!"],
    };

    private lastTelemetrySavedAt = 0;
    private initialized = false;

    public init() {
        if (this.initialized) return;
        this.initialized = true;

        mqttBroker.start();
        mqttBroker.onMessage((topic, payload, clientId) => this.handleMqttMessage(topic, payload, clientId));

        // Periodically sync default device capabilities & idle LCD #1 free space counter
        setTimeout(async () => {
            await this.ensureDeviceReady().catch(() => {});
            await this.refreshIdleDisplays().catch(() => {});
        }, 1500);
    }

    private async ensureDeviceReady() {
        await db
            .update(devices)
            .set({
                name: "ESP32 Điều khiển Cổng & Cảm biến (MQTT)",
                serialNumber: "ESP32-CTRL-01",
                firmwareVersion: this.state.firmwareVersion,
                capabilities: [
                    "rfid.read",
                    "vehicle.presence",
                    "barrier.open",
                    "barrier.close",
                    "barrier.status",
                    "display.show_message",
                    "buzzer.beep",
                ],
                status: "ONLINE",
                lastSeenAt: new Date(),
                updatedAt: new Date(),
            })
            .where(eq(devices.id, DEFAULT_DEVICE_ID));
    }

    public getLiveState() {
        return {
            ...this.state,
            mqtt: mqttBroker.getStatus(),
        };
    }

    private async handleMqttMessage(topic: string, rawPayload: string, clientId: string) {
        let data: Record<string, unknown> = {};
        try {
            data = JSON.parse(rawPayload) as Record<string, unknown>;
        } catch {
            data = { raw: rawPayload };
        }

        this.state.online = true;
        this.state.lastSeenAt = new Date().toISOString();

        if (topic === "parking/internal/connected") {
            await this.markDeviceOnline(String(data.ip ?? ""));
            await this.refreshIdleDisplays();
            return;
        }

        if (topic === "parking/events/status" || topic === "parking/events/heartbeat") {
            await this.handleStatusEvent(data, clientId);
            return;
        }

        if (topic === "parking/events/rfid") {
            const uid = String(data.uid ?? data.tagCode ?? "").trim().toUpperCase();
            const gateHint = String(data.gate ?? "AUTO").toUpperCase() as "AUTO" | "ENTRY" | "EXIT";
            const plateOverride = data.plate ? String(data.plate) : undefined;
            if (uid) {
                await this.processRfidTap({ uid, gateHint, plateOverride, source: "ESP32_MQTT" });
            }
            return;
        }

        if (topic === "parking/events/ir") {
            await this.handleIrEvent(data);
            return;
        }

        if (topic === "parking/events/ack") {
            await this.handleCommandAck(data);
            return;
        }
    }

    private async markDeviceOnline(ip?: string) {
        if (ip) this.state.ip = ip;
        try {
            await db
                .update(devices)
                .set({
                    status: "ONLINE",
                    lastSeenAt: new Date(),
                    firmwareVersion: this.state.firmwareVersion,
                    updatedAt: new Date(),
                })
                .where(eq(devices.id, DEFAULT_DEVICE_ID));
        } catch (err) {
            console.error("[Hardware] Failed to mark device online:", err);
        }
        publishDeviceRealtimeUpdate({ deviceId: DEFAULT_DEVICE_ID, status: "ONLINE", reason: "availability" });
    }

    private async handleStatusEvent(data: Record<string, unknown>, clientId: string) {
        if (typeof data.ip === "string") this.state.ip = data.ip;
        if (typeof data.rssi === "number") this.state.rssi = data.rssi;
        if (typeof data.firmware === "string") this.state.firmwareVersion = data.firmware;
        if (data.barrierEntry === "OPEN" || data.barrierEntry === "CLOSED") this.state.barrierEntry = data.barrierEntry;
        if (data.barrierExit === "OPEN" || data.barrierExit === "CLOSED") this.state.barrierExit = data.barrierExit;
        if (typeof data.irEntry === "boolean") this.state.irEntryTrigger = data.irEntry;
        if (typeof data.irEntrySafety === "boolean") this.state.irEntrySafety = data.irEntrySafety;
        if (typeof data.irExit === "boolean") this.state.irExitTrigger = data.irExit;
        if (typeof data.irExitSafety === "boolean") this.state.irExitSafety = data.irExitSafety;

        const now = Date.now();
        await db
            .update(devices)
            .set({
                status: "ONLINE",
                lastSeenAt: new Date(),
                firmwareVersion: this.state.firmwareVersion,
                metadata: {
                    protocol: "mqtt",
                    clientId,
                    ip: this.state.ip,
                    rssi: this.state.rssi,
                    barrierEntry: this.state.barrierEntry,
                    barrierExit: this.state.barrierExit,
                    irEntryTrigger: this.state.irEntryTrigger,
                    irEntrySafety: this.state.irEntrySafety,
                    irExitTrigger: this.state.irExitTrigger,
                    irExitSafety: this.state.irExitSafety,
                },
                updatedAt: new Date(),
            })
            .where(eq(devices.id, DEFAULT_DEVICE_ID));

        // Save telemetry event at most every 20s to avoid flooding DB
        if (now - this.lastTelemetrySavedAt > 20_000) {
            this.lastTelemetrySavedAt = now;
            await db.insert(deviceEvents).values({
                deviceId: DEFAULT_DEVICE_ID,
                eventType: "TELEMETRY",
                payload: {
                    clientId,
                    ip: this.state.ip,
                    signalDbm: this.state.rssi ?? -52,
                    barrierEntry: this.state.barrierEntry,
                    barrierExit: this.state.barrierExit,
                    irEntry: this.state.irEntryTrigger,
                    irExit: this.state.irExitTrigger,
                },
            });
        }
        publishDeviceRealtimeUpdate({ deviceId: DEFAULT_DEVICE_ID, status: "ONLINE", reason: "state" });
    }

    private async handleCommandAck(data: Record<string, unknown>) {
        const commandId = typeof data.commandId === "string" ? data.commandId : undefined;
        if (!commandId) return;
        try {
            await db
                .update(deviceCommands)
                .set({
                    status: "COMPLETED",
                    acknowledgedAt: new Date(),
                    completedAt: new Date(),
                    result: data,
                })
                .where(eq(deviceCommands.id, commandId));
        } catch {
            // ignore non-UUID command IDs
        }
    }

    public async getParkingCounts() {
        const rows = await db
            .select({
                status: parkingSpaces.status,
                vehicleType: parkingSpaces.vehicleType,
                count: sql<number>`count(*)::int`,
            })
            .from(parkingSpaces)
            .groupBy(parkingSpaces.status, parkingSpaces.vehicleType);

        let total = 0;
        let available = 0;
        let availableCar = 0;
        let availableBike = 0;

        for (const r of rows) {
            total += Number(r.count);
            if (r.status === "AVAILABLE") {
                available += Number(r.count);
                if (r.vehicleType === "CAR") availableCar += Number(r.count);
                if (r.vehicleType === "MOTORBIKE") availableBike += Number(r.count);
            }
        }
        return { total, available, availableCar, availableBike };
    }

    public async refreshIdleDisplays() {
        const counts = await this.getParkingCounts();
        this.sendLcdMessage(1, [
            "=== CONG VAO AI ===",
            `CHO TRONG: ${counts.available}/${counts.total}`,
            `OTO: ${counts.availableCar} | XE MAY: ${counts.availableBike}`,
            "MOI QUET THE RFID...",
        ]);
        this.sendLcdMessage(2, [
            "=== CONG RA AI ===",
            `CHO TRONG: ${counts.available}/${counts.total}`,
            "MOI QUET THE KHI RA",
            "CHUC THUONG LO!",
        ]);
    }

    public sendLcdMessage(lcd: 1 | 2, lines: [string, string, string, string], commandId?: string) {
        const cleanLines: [string, string, string, string] = [
            toLcdAscii(lines[0], 20),
            toLcdAscii(lines[1], 20),
            toLcdAscii(lines[2], 20),
            toLcdAscii(lines[3], 20),
        ];
        if (lcd === 1) this.state.lcd1Lines = cleanLines;
        else this.state.lcd2Lines = cleanLines;

        return mqttBroker.publish("parking/cmd/lcd", {
            commandId: commandId ?? crypto.randomUUID(),
            lcd,
            line1: cleanLines[0],
            line2: cleanLines[1],
            line3: cleanLines[2],
            line4: cleanLines[3],
        });
    }

    public async sendBarrierCommand(
        gate: "ENTRY" | "EXIT",
        action: "OPEN" | "CLOSE",
        autoCloseMs = 6000,
        commandId?: string,
    ) {
        if (gate === "ENTRY") this.state.barrierEntry = action === "OPEN" ? "OPEN" : "CLOSED";
        else this.state.barrierExit = action === "OPEN" ? "OPEN" : "CLOSED";

        const gateId = gate === "ENTRY" ? ENTRY_GATE_ID : EXIT_GATE_ID;
        try {
            await db
                .update(gates)
                .set({ status: action === "OPEN" ? "OPEN" : "CLOSED", updatedAt: new Date() })
                .where(eq(gates.id, gateId));
        } catch {
            // Ignore DB update error if running in unit test mode without DB
        }

        return mqttBroker.publish("parking/cmd/barrier", {
            commandId: commandId ?? crypto.randomUUID(),
            gate,
            action,
            autoCloseMs,
        });
    }

    private async getLatestDetectedPlate(): Promise<{
        plateNumber: string;
        confidence: number;
        detectionId?: string;
    } | null> {
        // 1. Check recent plate_detections in DB within the last 90 seconds
        const recentCutoff = new Date(Date.now() - 90_000);
        const [recentDb] = await db
            .select()
            .from(plateDetections)
            .where(gte(plateDetections.capturedAt, recentCutoff))
            .orderBy(desc(plateDetections.capturedAt))
            .limit(1);

        if (recentDb?.plateNumber) {
            return {
                plateNumber: normalizePlate(recentDb.plateNumber),
                confidence: Number(recentDb.confidence ?? 0.9),
                detectionId: recentDb.id,
            };
        }

        // 2. Check AI detector live status endpoint
        try {
            const res = await fetch(`${config.detectorUrl}/status`, {
                signal: AbortSignal.timeout(1500),
            });
            if (res.ok) {
                const status = (await res.json()) as {
                    last_detections?: Array<{ plate?: string; confidence?: number }>;
                };
                const top = status.last_detections?.[0];
                if (top?.plate && top.plate.length >= 4) {
                    const clean = normalizePlate(top.plate);
                    const [inserted] = await db
                        .insert(plateDetections)
                        .values({
                            externalEventId: `mqtt-auto-${Date.now()}`,
                            cameraId: ENTRY_CAMERA_ID,
                            gateId: ENTRY_GATE_ID,
                            plateNumber: clean,
                            confidence: String(top.confidence ?? 0.9),
                            boundingBox: { x: 0.2, y: 0.3, width: 0.3, height: 0.15 },
                            capturedAt: new Date(),
                        })
                        .returning({ id: plateDetections.id });
                    return {
                        plateNumber: clean,
                        confidence: Number(top.confidence ?? 0.9),
                        detectionId: inserted?.id,
                    };
                }
            }
        } catch {
            // Detector service might not have an active frame yet
        }

        return null;
    }

    public async handleIrEvent(data: Record<string, unknown>) {
        const sensor = String(data.sensor ?? "ENTRY_TRIGGER").toUpperCase();
        const blocked = Boolean(data.blocked ?? data.active ?? true);

        if (sensor === "ENTRY_TRIGGER") {
            this.state.irEntryTrigger = blocked;
            if (blocked) {
                const detected = await this.getLatestDetectedPlate();
                const counts = await this.getParkingCounts();
                if (detected) {
                    this.sendLcdMessage(1, [
                        "== XE DEN CONG VAO ==",
                        `BS: ${detected.plateNumber}`,
                        "MOI QUET THE RFID!",
                        `TRONG: ${counts.available}/${counts.total} CHO`,
                    ]);
                } else {
                    this.sendLcdMessage(1, [
                        "== XE DEN CONG VAO ==",
                        "DANG QUET BIEN SO...",
                        "MOI QUET THE RFID!",
                        `TRONG: ${counts.available}/${counts.total} CHO`,
                    ]);
                }
            } else if (this.state.barrierEntry === "CLOSED") {
                await this.refreshIdleDisplays();
            }
        } else if (sensor === "ENTRY_SAFETY") {
            this.state.irEntrySafety = blocked;
        } else if (sensor === "EXIT_TRIGGER") {
            this.state.irExitTrigger = blocked;
            if (blocked) {
                this.sendLcdMessage(2, [
                    "== XE DEN CONG RA ==",
                    "VUI LONG DUNG DUNG",
                    "MOI QUET THE RFID!",
                    "HE THONG TU TINH PHI",
                ]);
            }
        } else if (sensor === "EXIT_SAFETY") {
            this.state.irExitSafety = blocked;
        }

        await db.insert(deviceEvents).values({
            deviceId: DEFAULT_DEVICE_ID,
            eventType: "TELEMETRY",
            payload: {
                event: "IR_SENSOR",
                sensor,
                blocked,
            },
        });
        publishDeviceRealtimeUpdate({ deviceId: DEFAULT_DEVICE_ID, status: "ONLINE", reason: "event" });
    }

    public async processRfidTap(params: {
        uid: string;
        gateHint?: "AUTO" | "ENTRY" | "EXIT";
        plateOverride?: string;
        source?: string;
    }) {
        const uid = params.uid.trim().toUpperCase();
        this.state.lastRfidUid = uid;
        this.state.lastRfidAt = new Date().toISOString();

        // 1. Check if UID is registered to a vehicle in rfid_tags
        const [registeredTag] = await db
            .select({
                tag: rfidTags,
                vehicle: vehicles,
            })
            .from(rfidTags)
            .innerJoin(vehicles, eq(rfidTags.vehicleId, vehicles.id))
            .where(and(ilike(rfidTags.tagCode, uid), eq(rfidTags.isActive, true)))
            .limit(1);

        // 2. Check latest camera detection
        const detected = await this.getLatestDetectedPlate();

        // 3. Determine license plate & vehicle type
        const rawPlate =
            params.plateOverride?.trim() ||
            detected?.plateNumber ||
            registeredTag?.vehicle.licensePlate ||
            `THE-${uid.slice(-6)}`;
        const licensePlate = normalizePlate(rawPlate);
        const vehicleType = registeredTag?.vehicle.vehicleType ?? "CAR";

        // 4. Check if there is an active session for this RFID UID or licensePlate
        const activeSessions = await db
            .select()
            .from(parkingSessions)
            .where(
                and(
                    inArray(parkingSessions.status, ["PARKED", "AWAITING_PAYMENT", "PAID"]),
                    or(
                        eq(parkingSessions.licensePlate, licensePlate),
                        ilike(parkingSessions.notes, `%RFID:${uid}%`),
                        registeredTag ? eq(parkingSessions.vehicleId, registeredTag.vehicle.id) : undefined,
                    ),
                ),
            )
            .orderBy(desc(parkingSessions.entryTime))
            .limit(1);

        const activeSession = activeSessions[0];
        const mode: "ENTRY" | "EXIT" =
            params.gateHint === "ENTRY"
                ? "ENTRY"
                : params.gateHint === "EXIT"
                  ? "EXIT"
                  : activeSession
                    ? "EXIT"
                    : "ENTRY";

        if (mode === "EXIT" && activeSession) {
            return await this.executeExitFlow(uid, activeSession, detected?.detectionId);
        } else {
            return await this.executeEntryFlow(
                uid,
                licensePlate,
                vehicleType,
                registeredTag?.vehicle.id ?? null,
                detected?.detectionId,
            );
        }
    }

    private async executeEntryFlow(
        uid: string,
        licensePlate: string,
        vehicleType: "CAR" | "MOTORBIKE" | "TRUCK" | "BUS" | "OTHER",
        vehicleId: string | null,
        detectionId?: string,
    ) {
        // Find an available space
        let [availableSpace] = await db
            .select({ space: parkingSpaces, lotId: parkingZones.lotId })
            .from(parkingSpaces)
            .innerJoin(parkingZones, eq(parkingSpaces.zoneId, parkingZones.id))
            .where(and(eq(parkingSpaces.status, "AVAILABLE"), eq(parkingSpaces.vehicleType, vehicleType)))
            .orderBy(parkingSpaces.code)
            .limit(1);

        if (!availableSpace) {
            [availableSpace] = await db
                .select({ space: parkingSpaces, lotId: parkingZones.lotId })
                .from(parkingSpaces)
                .innerJoin(parkingZones, eq(parkingSpaces.zoneId, parkingZones.id))
                .where(eq(parkingSpaces.status, "AVAILABLE"))
                .orderBy(parkingSpaces.code)
                .limit(1);
        }

        if (!availableSpace) {
            const message = `Bãi xe đã đầy! Không thể nhận xe ${licensePlate} (Thẻ: ${uid})`;
            this.state.lastActionMessage = message;
            this.sendLcdMessage(1, [
                "== BAI XE DA DAY! ==",
                `BS: ${licensePlate}`,
                `THE: ${uid}`,
                "XIN QUY KHACH THONG CAM",
            ]);
            await db.insert(deviceEvents).values({
                deviceId: DEFAULT_DEVICE_ID,
                eventType: "RFID_READ",
                payload: { tagCode: uid, licensePlate, direction: "ENTRY", accepted: false, reason: "LOT_FULL" },
            });
            publishRfidProcess({
                gateId: ENTRY_GATE_ID,
                direction: "ENTRY",
                uid,
                member: Boolean(vehicleId),
                plate: licensePlate,
                entryPlate: licensePlate,
                feeVnd: null,
                accepted: false,
                message,
                occurredAt: new Date().toISOString(),
            });
            publishDeviceRealtimeUpdate({ deviceId: DEFAULT_DEVICE_ID, status: "ONLINE", reason: "event" });
            return {
                ok: false,
                direction: "ENTRY" as const,
                uid,
                licensePlate,
                message,
            };
        }

        const [rule] = await db
            .select()
            .from(pricingRules)
            .where(
                and(
                    eq(pricingRules.lotId, availableSpace.lotId),
                    eq(pricingRules.vehicleType, availableSpace.space.vehicleType),
                    eq(pricingRules.isActive, true),
                ),
            )
            .orderBy(desc(pricingRules.updatedAt))
            .limit(1);

        const snapshot: PricingSnapshot = rule
            ? {
                  baseFeeVnd: rule.baseFeeVnd,
                  baseMinutes: rule.baseMinutes,
                  additionalFeeVnd: rule.additionalFeeVnd,
                  additionalMinutes: rule.additionalMinutes,
                  maxDailyFeeVnd: rule.maxDailyFeeVnd,
              }
            : {
                  baseFeeVnd: 5000,
                  baseMinutes: 60,
                  additionalFeeVnd: 3000,
                  additionalMinutes: 60,
                  maxDailyFeeVnd: 100000,
              };

        // Ensure a detection record exists for evidence
        let entryDetectionId = detectionId;
        if (!entryDetectionId) {
            const [createdDet] = await db
                .insert(plateDetections)
                .values({
                    externalEventId: `entry-${uid}-${Date.now()}`,
                    cameraId: ENTRY_CAMERA_ID,
                    gateId: ENTRY_GATE_ID,
                    plateNumber: licensePlate,
                    confidence: "0.95",
                    boundingBox: { x: 0.2, y: 0.35, width: 0.32, height: 0.14 },
                    capturedAt: new Date(),
                    verified: true,
                    verificationReason: `Check-in tự động qua thẻ RFID ${uid}`,
                })
                .returning({ id: plateDetections.id });
            entryDetectionId = createdDet?.id;
        }

        const [createdSession] = await db.transaction(async (tx) => {
            const [session] = await tx
                .insert(parkingSessions)
                .values({
                    lotId: availableSpace.lotId,
                    vehicleId,
                    licensePlate,
                    vehicleType: availableSpace.space.vehicleType,
                    entryGateId: ENTRY_GATE_ID,
                    spaceId: availableSpace.space.id,
                    entryDetectionId,
                    pricingRuleId: rule?.id,
                    pricingSnapshot: snapshot,
                    status: "PARKED",
                    notes: `RFID:${uid} | Vào cổng tự động`,
                })
                .returning();

            await tx
                .update(parkingSpaces)
                .set({ status: "OCCUPIED", updatedAt: new Date() })
                .where(eq(parkingSpaces.id, availableSpace.space.id));

            await tx.insert(deviceEvents).values({
                deviceId: DEFAULT_DEVICE_ID,
                eventType: "RFID_READ",
                payload: {
                    tagCode: uid,
                    licensePlate,
                    direction: "ENTRY",
                    spaceCode: availableSpace.space.code,
                    sessionId: session!.id,
                    accepted: true,
                },
            });

            await tx.insert(auditLogs).values({
                actorUsername: "esp32-mqtt",
                action: "HARDWARE_ENTRY_CHECKIN",
                resourceType: "parking_session",
                resourceId: session!.id,
                reason: `Quẹt thẻ RFID ${uid} vào vị trí ${availableSpace.space.code}`,
            });

            return [session!];
        });

        const counts = await this.getParkingCounts();
        const message = `Xe vào hợp lệ: ${licensePlate} -> Vị trí ${availableSpace.space.code} (Thẻ ${uid})`;
        this.state.lastActionMessage = message;

        // Display on Entry LCD #1 (0x27) & open Entry Barrier (GPIO13)
        this.sendLcdMessage(1, [
            "== XE VAO HOP LE ==",
            `BS: ${licensePlate}`,
            `VI TRI DO: ${availableSpace.space.code}`,
            `TRONG: ${counts.available}/${counts.total} CHO`,
        ]);
        await this.sendBarrierCommand("ENTRY", "OPEN", 6000);

        publishRfidProcess({
            gateId: ENTRY_GATE_ID,
            direction: "ENTRY",
            uid,
            member: Boolean(vehicleId),
            plate: licensePlate,
            entryPlate: licensePlate,
            feeVnd: null,
            accepted: true,
            message,
            occurredAt: new Date().toISOString(),
        });
        publishDeviceRealtimeUpdate({ deviceId: DEFAULT_DEVICE_ID, status: "ONLINE", reason: "event" });

        return {
            ok: true,
            direction: "ENTRY" as const,
            sessionId: createdSession.id,
            uid,
            licensePlate,
            spaceCode: availableSpace.space.code,
            freeSpaces: counts.available,
            totalSpaces: counts.total,
            message,
        };
    }

    private async executeExitFlow(
        uid: string,
        session: typeof parkingSessions.$inferSelect,
        detectionId?: string,
    ) {
        const exitTime = new Date();
        const durationMinutes = Math.max(1, Math.ceil((exitTime.getTime() - session.entryTime.getTime()) / 60000));
        const snapshot = (session.pricingSnapshot as PricingSnapshot | null) ?? {
            baseFeeVnd: 5000,
            baseMinutes: 60,
            additionalFeeVnd: 3000,
            additionalMinutes: 60,
            maxDailyFeeVnd: 100000,
        };
        const feeVnd = calculateFeeVnd(snapshot, durationMinutes);

        let exitDetectionId = detectionId;
        if (!exitDetectionId) {
            const [createdDet] = await db
                .insert(plateDetections)
                .values({
                    externalEventId: `exit-${uid}-${Date.now()}`,
                    cameraId: ENTRY_CAMERA_ID,
                    gateId: EXIT_GATE_ID,
                    plateNumber: session.licensePlate,
                    confidence: "0.96",
                    boundingBox: { x: 0.22, y: 0.36, width: 0.31, height: 0.14 },
                    capturedAt: exitTime,
                    verified: true,
                    verificationReason: `Check-out tự động qua thẻ RFID ${uid}`,
                })
                .returning({ id: plateDetections.id });
            exitDetectionId = createdDet?.id;
        }

        await db.transaction(async (tx) => {
            await tx
                .update(parkingSessions)
                .set({
                    status: "COMPLETED",
                    exitGateId: EXIT_GATE_ID,
                    exitDetectionId,
                    exitTime,
                    calculatedFeeVnd: feeVnd,
                    finalFeeVnd: feeVnd,
                    notes: `${session.notes ?? ""} | Ra cổng RFID:${uid}`.trim(),
                    updatedAt: exitTime,
                })
                .where(eq(parkingSessions.id, session.id));

            await tx
                .insert(payments)
                .values({
                    sessionId: session.id,
                    idempotencyKey: `rfid-exit-${session.id}`,
                    amountVnd: feeVnd,
                    method: "CARD",
                    status: "PAID",
                    providerRef: `RFID-${uid}`,
                    processedAt: exitTime,
                })
                .onConflictDoNothing();

            if (session.spaceId) {
                await tx
                    .update(parkingSpaces)
                    .set({ status: "AVAILABLE", updatedAt: exitTime })
                    .where(eq(parkingSpaces.id, session.spaceId));
            }

            await tx.insert(deviceEvents).values({
                deviceId: DEFAULT_DEVICE_ID,
                eventType: "RFID_READ",
                payload: {
                    tagCode: uid,
                    licensePlate: session.licensePlate,
                    direction: "EXIT",
                    feeVnd,
                    durationMinutes,
                    sessionId: session.id,
                    accepted: true,
                },
            });

            await tx.insert(auditLogs).values({
                actorUsername: "esp32-mqtt",
                action: "HARDWARE_EXIT_CHECKOUT",
                resourceType: "parking_session",
                resourceId: session.id,
                reason: `Quẹt thẻ RFID ${uid} ra cổng - Phí: ${feeVnd}đ (${durationMinutes} phút)`,
            });
        });

        const counts = await this.getParkingCounts();
        const feeText = `${feeVnd.toLocaleString("en-US")} VND`;
        const message = `Xe ra hợp lệ: ${session.licensePlate} | Phí: ${feeText} (${durationMinutes} phút)`;
        this.state.lastActionMessage = message;

        // Display on Exit LCD #2 (0x26) & open Exit Barrier (GPIO14)
        this.sendLcdMessage(2, [
            "== XE RA HOP LE ==",
            `BS: ${session.licensePlate}`,
            `PHI: ${feeText}`,
            `TG DO: ${durationMinutes} PHUT`,
        ]);
        await this.sendBarrierCommand("EXIT", "OPEN", 6000);

        // Also update Entry LCD #1 available spaces
        this.sendLcdMessage(1, [
            "=== CONG VAO AI ===",
            `CHO TRONG: ${counts.available}/${counts.total}`,
            `OTO: ${counts.availableCar} | XE MAY: ${counts.availableBike}`,
            "MOI QUET THE RFID...",
        ]);

        publishRfidProcess({
            gateId: EXIT_GATE_ID,
            direction: "EXIT",
            uid,
            member: Boolean(session.vehicleId),
            plate: session.licensePlate,
            entryPlate: session.licensePlate,
            feeVnd,
            durationMinutes,
            accepted: true,
            message,
            occurredAt: new Date().toISOString(),
        });
        publishDeviceRealtimeUpdate({ deviceId: DEFAULT_DEVICE_ID, status: "ONLINE", reason: "event" });

        return {
            ok: true,
            direction: "EXIT" as const,
            sessionId: session.id,
            uid,
            licensePlate: session.licensePlate,
            feeVnd,
            durationMinutes,
            freeSpaces: counts.available,
            totalSpaces: counts.total,
            message,
        };
    }
}

export const hardwareController = new HardwareController();
