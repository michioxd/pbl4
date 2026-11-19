import { and, asc, desc, eq, gte, ilike, inArray, isNull, or, sql } from "drizzle-orm";
import { db } from "../../db/client.ts";
import {
    auditLogs,
    deviceCommands,
    deviceEvents,
    devices,
    gates,
    parkingLots,
    parkingSessions,
    parkingSpaces,
    parkingZones,
    payments,
    plateDetections,
    pricingRules,
    rfidTags,
    systemSettings,
    vehicles,
} from "../../db/schema/index.ts";
import { calculateFeeVnd, type PricingSnapshot } from "../../modules/sessions/pricing.ts";
import { publishRfidProcess } from "../../modules/sessions/rfid-events.ts";
import { chargeSessionFromWallet, customerOwnerOf } from "../../modules/customer/wallet.ts";
import { config } from "../../config.ts";
import { publishDeviceRealtimeUpdate } from "./gateway.ts";
import { mqttBroker } from "./mqtt-broker.ts";

const DEFAULT_DEVICE_ID = "80000000-0000-0000-0000-000000000001";
const ENTRY_GATE_ID = "30000000-0000-0000-0000-000000000001";
const EXIT_GATE_ID = "30000000-0000-0000-0000-000000000002";
const ENTRY_CAMERA_ID = "40000000-0000-0000-0000-000000000001";
const EXIT_CAMERA_ID = "40000000-0000-0000-0000-000000000002";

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

export interface SlotSensorState {
    slotIndex: number; // 1..4
    spaceId: string | null;
    code: string;
    pin?: number;
    sensorModel?: string;
    pending?: boolean;
    ratio?: number;
    samples: number[]; // cửa sổ trượt 5 mẫu gần nhất (0 hoặc 1)
    average: number; // giá trị trung bình [0..1]
    occupied: boolean; // trạng thái thực tế sau khi lấy trung bình
    lastChangedAt: string | null;
}

export const FLYING_FISH_SLOT_PINS = [32, 33, 34, 35] as const;

/**
 * Mô phỏng bộ lọc chống nhiễu 2 tầng MH-Sensor-Series (Flying Fish) giống firmware ESP32:
 * - Lấy mẫu mỗi 50ms, cửa sổ trượt 20 mẫu (1.0s), hysteresis >= 75% có xe / <= 25% trống.
 * - Dwell-Time bất đối xứng: phải giữ ổn định >= occupyDwellMs (2500ms) mới xác nhận CÓ XE,
 *   nhằm loại bỏ hoàn toàn nhiễu khi người đi bộ lướt qua cảm biến.
 */
export function simulateFlyingFishFilter(
    samples50ms: boolean[],
    occupyDwellMs = 2500,
    freeDwellMs = 2000,
) {
    const WINDOW_SIZE = 20;
    const SAMPLE_MS = 50;
    const windowBuf: number[] = [];
    let sum = 0;
    let smoothed = false;
    let pendingState = false;
    let occupied = false;
    let candidateSinceMs = 0;
    let ratio = 0;
    const transitions: Array<{ timeMs: number; occupied: boolean }> = [];

    for (let i = 0; i < samples50ms.length; i++) {
        const nowMs = i * SAMPLE_MS;
        const val = samples50ms[i] ? 1 : 0;
        if (windowBuf.length === WINDOW_SIZE) {
            sum -= windowBuf.shift()!;
        }
        windowBuf.push(val);
        sum += val;
        ratio = Number((sum / windowBuf.length).toFixed(2));

        if (windowBuf.length < WINDOW_SIZE) continue;

        if (!smoothed && sum * 4 >= windowBuf.length * 3) {
            smoothed = true;
        } else if (smoothed && sum * 4 <= windowBuf.length) {
            smoothed = false;
        }

        if (smoothed !== pendingState) {
            pendingState = smoothed;
            candidateSinceMs = nowMs;
        }

        const requiredDwell = pendingState ? occupyDwellMs : freeDwellMs;
        if (pendingState !== occupied && nowMs - candidateSinceMs >= requiredDwell) {
            occupied = pendingState;
            transitions.push({ timeMs: nowMs, occupied });
        }
    }

    return { occupied, smoothed, pendingState, ratio, transitions };
}

export interface PendingGateDetection {
    plateNumber: string;
    normalizedPlate: string;
    confidence: number;
    isRegistered: boolean;
    vehicleId: string | null;
    detectionId?: string;
    detectedAt: number;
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
    rfidEnrollUntil: string | null;
    lastActionMessage: string | null;
    entryScreenMessage: string;
    exitScreenMessage: string;
    lcd1Lines: [string, string, string, string];
    lcd2Lines: [string, string, string, string];
    slotSensors: SlotSensorState[];
}

const SENSOR_WINDOW_SIZE = 5;
const OCCUPIED_THRESHOLD = 0.6;
const AVAILABLE_THRESHOLD = 0.4;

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
        rfidEnrollUntil: null,
        lastActionMessage: "Hệ thống sẵn sàng",
        entryScreenMessage: "Lối vào, còn trống 4 slot",
        exitScreenMessage: "Lối ra",
        lcd1Lines: ["LOI VAO", "CON TRONG: 4 SLOT", "", ""],
        lcd2Lines: ["LOI RA", "", "", ""],
        slotSensors: [
            { slotIndex: 1, spaceId: null, code: "A01", pin: 32, sensorModel: "MH-Sensor-Series (Flying Fish)", pending: false, ratio: 0, samples: [0, 0, 0, 0, 0], average: 0, occupied: false, lastChangedAt: null },
            { slotIndex: 2, spaceId: null, code: "A02", pin: 33, sensorModel: "MH-Sensor-Series (Flying Fish)", pending: false, ratio: 0, samples: [0, 0, 0, 0, 0], average: 0, occupied: false, lastChangedAt: null },
            { slotIndex: 3, spaceId: null, code: "B01", pin: 34, sensorModel: "MH-Sensor-Series (Flying Fish)", pending: false, ratio: 0, samples: [0, 0, 0, 0, 0], average: 0, occupied: false, lastChangedAt: null },
            { slotIndex: 4, spaceId: null, code: "B02", pin: 35, sensorModel: "MH-Sensor-Series (Flying Fish)", pending: false, ratio: 0, samples: [0, 0, 0, 0, 0], average: 0, occupied: false, lastChangedAt: null },
        ],
    };

    private pendingEntry: PendingGateDetection | null = null;
    private pendingExit: PendingGateDetection | null = null;
    private entryResetTimer: ReturnType<typeof setTimeout> | null = null;
    private exitResetTimer: ReturnType<typeof setTimeout> | null = null;
    private enrollTimer: ReturnType<typeof setTimeout> | null = null;
    private lastTelemetrySavedAt = 0;
    private initialized = false;

    public init() {
        if (this.initialized) return;
        this.initialized = true;

        mqttBroker.start();
        mqttBroker.onMessage((topic, payload, clientId) => this.handleMqttMessage(topic, payload, clientId));

        setTimeout(async () => {
            await this.ensureDeviceReady().catch(() => {});
            await this.syncSlotSensorsFromDb().catch(() => {});
            await this.refreshIdleDisplays().catch(() => {});
        }, 1500);
    }

    private async ensureDeviceReady() {
        await db
            .update(devices)
            .set({
                name: "ESP32 Điều khiển Cổng & Cảm biến 4 Slot (MQTT)",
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

    public async syncSlotSensorsFromDb() {
        const spaces = await db.select().from(parkingSpaces).orderBy(asc(parkingSpaces.code)).limit(4);
        this.state.slotSensors = Array.from({ length: 4 }, (_, i) => {
            const sp = spaces[i];
            const prev = this.state.slotSensors[i];
            const isOcc = sp ? sp.status === "OCCUPIED" : (prev?.occupied ?? false);
            return {
                slotIndex: i + 1,
                spaceId: sp?.id ?? null,
                code: sp?.code ?? `SLOT-${i + 1}`,
                pin: prev?.pin ?? FLYING_FISH_SLOT_PINS[i],
                sensorModel: prev?.sensorModel ?? "MH-Sensor-Series (Flying Fish)",
                pending: prev?.pending ?? false,
                ratio: prev?.ratio ?? (isOcc ? 1 : 0),
                samples: prev?.samples?.length ? prev.samples : Array(SENSOR_WINDOW_SIZE).fill(isOcc ? 1 : 0),
                average: prev?.samples?.length
                    ? Number((prev.samples.reduce((a, b) => a + b, 0) / prev.samples.length).toFixed(2))
                    : isOcc
                      ? 1
                      : 0,
                occupied: isOcc,
                lastChangedAt: prev?.lastChangedAt ?? null,
            };
        });
    }

    public getLiveState() {
        return {
            ...this.state,
            mqtt: mqttBroker.getStatus(),
        };
    }

    private scheduleEntryIdleReset(delayMs = 20000) {
        if (this.entryResetTimer) clearTimeout(this.entryResetTimer);
        this.entryResetTimer = setTimeout(() => {
            this.pendingEntry = null;
            void this.refreshEntryIdleDisplay();
        }, delayMs);
    }

    private scheduleExitIdleReset(delayMs = 20000) {
        if (this.exitResetTimer) clearTimeout(this.exitResetTimer);
        this.exitResetTimer = setTimeout(() => {
            this.pendingExit = null;
            void this.refreshExitIdleDisplay();
        }, delayMs);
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
            const gateHint = String(data.gate ?? data.direction ?? "AUTO").toUpperCase() as "AUTO" | "ENTRY" | "EXIT";
            const plateOverride = data.plate ? String(data.plate) : undefined;
            if (uid) {
                await this.processRfidTap({ uid, gateHint, plateOverride, source: "ESP32_MQTT" });
            }
            return;
        }

        if (topic === "parking/events/slots" || topic === "parking/events/slot") {
            await this.handleSlotSensorMqtt(data);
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

        // Nếu gói status có gửi kèm mảng cảm biến 4 slot (ví dụ slots: [true, false, false, true] hoặc [0, 1, 0, 0])
        if (Array.isArray(data.slots)) {
            await this.handleSlotSensorMqtt({ slots: data.slots });
        }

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
                    slotSensors: this.state.slotSensors,
                },
                updatedAt: new Date(),
            })
            .where(eq(devices.id, DEFAULT_DEVICE_ID));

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

    /**
     * Logic mục 2: Khi không detect gì:
     * - Màn hình cổng vào hiện: "Lối vào, còn trống... slot"
     * - Màn hình cổng ra hiện: "Lối ra"
     */
    public async refreshEntryIdleDisplay() {
        const counts = await this.getParkingCounts();
        this.state.entryScreenMessage = `Lối vào, còn trống ${counts.available} slot`;
        this.sendLcdMessage(1, [
            "LOI VAO",
            `CON TRONG: ${counts.available} SLOT`,
            "",
            "",
        ]);
        publishDeviceRealtimeUpdate({ deviceId: DEFAULT_DEVICE_ID, status: "ONLINE", reason: "state" });
    }

    public async refreshExitIdleDisplay() {
        this.state.exitScreenMessage = "Lối ra";
        this.sendLcdMessage(2, [
            "LOI RA",
            "",
            "",
            "",
        ]);
        publishDeviceRealtimeUpdate({ deviceId: DEFAULT_DEVICE_ID, status: "ONLINE", reason: "state" });
    }

    public async refreshIdleDisplays() {
        if (!this.pendingEntry) {
            await this.refreshEntryIdleDisplay();
        }
        if (!this.pendingExit) {
            await this.refreshExitIdleDisplay();
        }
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

    public sendBuzzerCommand(params: {
        pattern?: "tap" | "success" | "error";
        count?: number;
        durationMs?: number;
        gapMs?: number;
        commandId?: string;
    }): { sent: boolean; commandId: string } {
        const commandId = params.commandId ?? crypto.randomUUID();
        const preset =
            params.pattern === "success"
                ? { count: 2, durationMs: 70, gapMs: 60 }
                : params.pattern === "error"
                  ? { count: 1, durationMs: 600, gapMs: 100 }
                  : params.pattern === "tap"
                    ? { count: 1, durationMs: 80, gapMs: 60 }
                    : null;

        const count = Math.max(1, Math.min(10, Number(params.count ?? preset?.count ?? 1)));
        const durationMs = Math.max(30, Math.min(2500, Number(params.durationMs ?? preset?.durationMs ?? 80)));
        const gapMs = Math.max(30, Math.min(1000, Number(params.gapMs ?? preset?.gapMs ?? 60)));

        const delivered = mqttBroker.publish("parking/cmd/buzzer", {
            commandId,
            ...(params.pattern ? { pattern: params.pattern } : {}),
            count,
            durationMs,
            gapMs,
        });
        return { sent: delivered > 0, commandId };
    }

    public sendRfidFeedbackBeep(pattern: "tap" | "success" | "error") {
        return this.sendBuzzerCommand({ pattern });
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
            // Ignore DB update error
        }

        if (action === "OPEN" && autoCloseMs > 0) {
            setTimeout(() => {
                if (gate === "ENTRY") {
                    this.state.barrierEntry = "CLOSED";
                    void db
                        .update(gates)
                        .set({ status: "CLOSED", updatedAt: new Date() })
                        .where(eq(gates.id, ENTRY_GATE_ID))
                        .catch(() => {});
                    void this.refreshEntryIdleDisplay();
                } else {
                    this.state.barrierExit = "CLOSED";
                    void db
                        .update(gates)
                        .set({ status: "CLOSED", updatedAt: new Date() })
                        .where(eq(gates.id, EXIT_GATE_ID))
                        .catch(() => {});
                    void this.refreshExitIdleDisplay();
                }
            }, autoCloseMs);
        }

        return mqttBroker.publish("parking/cmd/barrier", {
            commandId: commandId ?? crypto.randomUUID(),
            gate,
            action,
            autoCloseMs,
        });
    }

    /**
     * Logic mục 1 & 3: Xử lý khi camera detect biển số ở cổng vào hoặc cổng ra.
     */
    public async onPlateDetected(params: {
        direction: "ENTRY" | "EXIT";
        plateNumber: string;
        confidence: number;
        detectionId?: string;
    }) {
        const cleanPlate = params.plateNumber.trim().toUpperCase();
        const normPlate = normalizePlate(cleanPlate);
        if (!normPlate) return;

        // Kiểm tra xem biển số có thuộc xe đã đăng ký không (bỏ qua xe khách đã tự xóa)
        const [regVehicle] = await db
            .select()
            .from(vehicles)
            .where(and(eq(vehicles.normalizedPlate, normPlate), eq(vehicles.status, "ACTIVE"), isNull(vehicles.ownerRemovedAt)))
            .limit(1);

        const isRegistered = Boolean(regVehicle);

        if (params.direction === "ENTRY") {
            this.pendingEntry = {
                plateNumber: cleanPlate,
                normalizedPlate: normPlate,
                confidence: params.confidence,
                isRegistered,
                vehicleId: regVehicle?.id ?? null,
                detectionId: params.detectionId,
                detectedAt: Date.now(),
            };

            if (isRegistered) {
                // TH1: Đã đăng ký -> "Xe biển số..., xin vui lòng quẹt thẻ"
                const msg = `Xe biển số ${cleanPlate}, xin vui lòng quẹt thẻ`;
                this.state.entryScreenMessage = msg;
                this.state.lastActionMessage = `[Cổng vào - Đã đăng ký] ${msg}`;
                this.sendLcdMessage(1, [
                    `XE BS: ${cleanPlate}`,
                    "XIN VUI LONG",
                    "QUET THE",
                    "(XE DA DANG KY)",
                ]);
            } else {
                // TH2: Chưa đăng ký -> "Xe biển số... xin vui lòng nhận và quẹt thẻ"
                const msg = `Xe biển số ${cleanPlate}, xin vui lòng nhận và quẹt thẻ`;
                this.state.entryScreenMessage = msg;
                this.state.lastActionMessage = `[Cổng vào - Chưa đăng ký] ${msg}`;
                this.sendLcdMessage(1, [
                    `XE BS: ${cleanPlate}`,
                    "XIN VUI LONG NHAN",
                    "VA QUET THE",
                    "(CHUA DANG KY)",
                ]);
            }
            this.scheduleEntryIdleReset(25000);
        } else {
            // Logic mục 3: Khi detect biển số ở cổng ra (Cả Đã đăng ký & Chưa đăng ký)
            // Màn hình hiện: "Xe biển số..., xin vui lòng quẹt thẻ"
            this.pendingExit = {
                plateNumber: cleanPlate,
                normalizedPlate: normPlate,
                confidence: params.confidence,
                isRegistered,
                vehicleId: regVehicle?.id ?? null,
                detectionId: params.detectionId,
                detectedAt: Date.now(),
            };
            const msg = `Xe biển số ${cleanPlate}, xin vui lòng quẹt thẻ`;
            this.state.exitScreenMessage = msg;
            this.state.lastActionMessage = `[Cổng ra] ${msg}`;
            this.sendLcdMessage(2, [
                `XE BS: ${cleanPlate}`,
                "XIN VUI LONG",
                "QUET THE",
                "",
            ]);
            this.scheduleExitIdleReset(25000);
        }

        publishDeviceRealtimeUpdate({ deviceId: DEFAULT_DEVICE_ID, status: "ONLINE", reason: "event" });
    }

    private async getLatestDetectedPlateForGate(direction: "ENTRY" | "EXIT"): Promise<{
        plateNumber: string;
        confidence: number;
        detectionId?: string;
    } | null> {
        const pending = direction === "ENTRY" ? this.pendingEntry : this.pendingExit;
        if (pending && Date.now() - pending.detectedAt < 90_000) {
            return {
                plateNumber: pending.plateNumber,
                confidence: pending.confidence,
                detectionId: pending.detectionId,
            };
        }

        const gateId = direction === "ENTRY" ? ENTRY_GATE_ID : EXIT_GATE_ID;
        const recentCutoff = new Date(Date.now() - 90_000);
        const [recentDb] = await db
            .select()
            .from(plateDetections)
            .where(and(eq(plateDetections.gateId, gateId), gte(plateDetections.capturedAt, recentCutoff)))
            .orderBy(desc(plateDetections.capturedAt))
            .limit(1);

        if (recentDb?.plateNumber) {
            return {
                plateNumber: recentDb.plateNumber.trim().toUpperCase(),
                confidence: Number(recentDb.confidence ?? 0.9),
                detectionId: recentDb.id,
            };
        }

        // Fallback: lấy nhận diện mới nhất bất kỳ trong 60s
        const [anyRecent] = await db
            .select()
            .from(plateDetections)
            .where(gte(plateDetections.capturedAt, new Date(Date.now() - 60_000)))
            .orderBy(desc(plateDetections.capturedAt))
            .limit(1);

        if (anyRecent?.plateNumber) {
            return {
                plateNumber: anyRecent.plateNumber.trim().toUpperCase(),
                confidence: Number(anyRecent.confidence ?? 0.9),
                detectionId: anyRecent.id,
            };
        }

        // Fallback từ HTTP AI Detector
        try {
            const res = await fetch(`${config.detectorUrl}/status`, {
                signal: AbortSignal.timeout(1500),
            });
            if (res.ok) {
                const status = (await res.json()) as {
                    latest_plate?: string;
                    latest_confidence?: number;
                    last_detections?: Array<{ plate?: string; confidence?: number }>;
                };
                const topPlate = status.latest_plate ?? status.last_detections?.[0]?.plate;
                const topConf = status.latest_confidence ?? status.last_detections?.[0]?.confidence ?? 0.9;
                if (topPlate && topPlate.length >= 4) {
                    const clean = topPlate.trim().toUpperCase();
                    const [inserted] = await db
                        .insert(plateDetections)
                        .values({
                            externalEventId: `mqtt-auto-${Date.now()}`,
                            cameraId: direction === "ENTRY" ? ENTRY_CAMERA_ID : EXIT_CAMERA_ID,
                            gateId,
                            plateNumber: clean,
                            confidence: String(topConf),
                            boundingBox: { x: 0.2, y: 0.3, width: 0.3, height: 0.15 },
                            capturedAt: new Date(),
                        })
                        .returning({ id: plateDetections.id });
                    return {
                        plateNumber: clean,
                        confidence: Number(topConf),
                        detectionId: inserted?.id,
                    };
                }
            }
        } catch {
            // ignore
        }

        return null;
    }

    /**
     * Logic mục 4: Cảm biến tại 4 slot bên trong
     * - Khi cảm biến ở 4 slot bên trong nhận ra có xe:
     *   + => log slot đó đã có xe và ngược lại.
     *   + (Lấy trung bình sao cho thực tế)
     */
    public async updateSlotSensorSample(params: {
        slotIndex: number; // 1..4
        occupied?: boolean;
        distanceCm?: number;
        source?: string;
        forceConfirm?: boolean;
        pin?: number;
        ratio?: number;
        pending?: boolean;
    }) {
        await this.syncSlotSensorsFromDb();
        const idx = Math.max(1, Math.min(4, Math.round(params.slotIndex))) - 1;
        const slot = this.state.slotSensors[idx];
        if (!slot) return null;

        if (typeof params.pin === "number" && Number.isFinite(params.pin)) {
            slot.pin = params.pin;
        }
        if (typeof params.pending === "boolean") {
            slot.pending = params.pending;
        }

        // Quy đổi khoảng cách siêu âm (nếu có) hoặc boolean sang mẫu nhị phân 0 / 1
        let sample = 0;
        if (typeof params.occupied === "boolean") {
            sample = params.occupied ? 1 : 0;
        } else if (typeof params.distanceCm === "number") {
            sample = params.distanceCm > 1 && params.distanceCm <= 15 ? 1 : 0;
        }

        if (params.forceConfirm) {
            slot.samples = Array(SENSOR_WINDOW_SIZE).fill(sample);
        } else {
            slot.samples.push(sample);
            if (slot.samples.length > SENSOR_WINDOW_SIZE) {
                slot.samples.shift();
            }
        }

        const sum = slot.samples.reduce((a, b) => a + b, 0);
        const avg = Number((sum / slot.samples.length).toFixed(2));
        slot.average = avg;
        slot.ratio = typeof params.ratio === "number" && Number.isFinite(params.ratio)
            ? Number(params.ratio.toFixed(2))
            : avg;

        let stateChanged = false;
        let newOccupied = slot.occupied;

        if (params.forceConfirm) {
            const confirmedOccupied = sample === 1;
            if (confirmedOccupied !== slot.occupied) {
                newOccupied = confirmedOccupied;
                stateChanged = true;
            }
        } else if (!slot.occupied && avg >= OCCUPIED_THRESHOLD) {
            newOccupied = true;
            stateChanged = true;
        } else if (slot.occupied && avg <= AVAILABLE_THRESHOLD) {
            newOccupied = false;
            stateChanged = true;
        }

        if (stateChanged) {
            slot.occupied = newOccupied;
            slot.pending = false;
            slot.lastChangedAt = new Date().toISOString();
            const newStatus = newOccupied ? "OCCUPIED" : "AVAILABLE";

            if (slot.spaceId) {
                await db
                    .update(parkingSpaces)
                    .set({ status: newStatus, updatedAt: new Date() })
                    .where(eq(parkingSpaces.id, slot.spaceId));
            }

            const logMsg = newOccupied
                ? `Cảm biến Flying Fish Slot ${slot.code} (GPIO${slot.pin ?? FLYING_FISH_SLOT_PINS[idx]}) ĐÃ CÓ XE (TB=${Math.round((slot.ratio ?? avg) * 100)}%)`
                : `Cảm biến Flying Fish Slot ${slot.code} (GPIO${slot.pin ?? FLYING_FISH_SLOT_PINS[idx]}) ĐÃ TRỐNG (TB=${Math.round((slot.ratio ?? avg) * 100)}%)`;

            this.state.lastActionMessage = logMsg;

            await db.insert(deviceEvents).values({
                deviceId: DEFAULT_DEVICE_ID,
                eventType: "SLOT_SENSOR",
                payload: {
                    slotIndex: slot.slotIndex,
                    slotCode: slot.code,
                    pin: slot.pin ?? FLYING_FISH_SLOT_PINS[idx],
                    occupied: newOccupied,
                    status: newStatus,
                    movingAverage: avg,
                    ratio: slot.ratio ?? avg,
                    samples: [...slot.samples],
                    message: logMsg,
                    source: params.source ?? "SENSOR_AVG",
                },
            });

            await db.insert(auditLogs).values({
                actorUsername: "slot-sensor",
                action: newOccupied ? "SLOT_OCCUPIED" : "SLOT_AVAILABLE",
                resourceType: "parking_space",
                resourceId: slot.spaceId ?? `slot-${slot.slotIndex}`,
                reason: logMsg,
            });

            // Cập nhật lại số slot trống trên màn hình cổng vào nếu đang ở trạng thái nghỉ
            if (!this.pendingEntry) {
                await this.refreshEntryIdleDisplay();
            }
        }

        publishDeviceRealtimeUpdate({ deviceId: DEFAULT_DEVICE_ID, status: "ONLINE", reason: "state" });
        return {
            slotIndex: slot.slotIndex,
            code: slot.code,
            pin: slot.pin,
            occupied: slot.occupied,
            average: slot.average,
            ratio: slot.ratio,
            samples: slot.samples,
            stateChanged,
        };
    }

    /**
     * Cho phép đẩy đủ cửa sổ mẫu (xác nhận ngay lập tức qua bộ lọc trung bình) khi test trên giao diện
     * hoặc nhận mảng 4 slot từ ESP32 qua MQTT (đã lọc 20 mẫu + giữ ổn định 2.5s chống nhiễu).
     */
    public async handleSlotSensorMqtt(data: Record<string, unknown>) {
        if (Array.isArray(data.slots)) {
            const batchConfirmed = Boolean(data.confirmed ?? data.forceConfirm ?? false);
            for (let i = 0; i < Math.min(4, data.slots.length); i++) {
                const item = data.slots[i];
                if (typeof item === "boolean" || typeof item === "number") {
                    await this.updateSlotSensorSample({
                        slotIndex: i + 1,
                        occupied: Boolean(item),
                        forceConfirm: batchConfirmed,
                        source: String(data.source ?? "MQTT_SLOTS"),
                    });
                } else if (item && typeof item === "object") {
                    const obj = item as Record<string, unknown>;
                    await this.updateSlotSensorSample({
                        slotIndex: Number(obj.slot ?? i + 1),
                        occupied: typeof obj.occupied === "boolean" ? obj.occupied : undefined,
                        distanceCm: typeof obj.distanceCm === "number" ? obj.distanceCm : undefined,
                        forceConfirm: Boolean(obj.confirmed ?? obj.forceConfirm ?? batchConfirmed),
                        pin: typeof obj.pin === "number" ? obj.pin : undefined,
                        ratio: typeof obj.ratio === "number" ? obj.ratio : undefined,
                        pending: typeof obj.pending === "boolean" ? obj.pending : undefined,
                        source: String(data.source ?? "MQTT_SLOTS"),
                    });
                }
            }
            return;
        }

        if (data.slot !== undefined) {
            const slotIndex = Number(data.slot);
            const forceConfirm = Boolean(data.forceConfirm ?? data.confirmed ?? false);
            await this.updateSlotSensorSample({
                slotIndex,
                occupied: typeof data.occupied === "boolean" ? data.occupied : undefined,
                distanceCm: typeof data.distanceCm === "number" ? data.distanceCm : undefined,
                forceConfirm,
                pin: typeof data.pin === "number" ? data.pin : undefined,
                ratio: typeof data.ratio === "number" ? data.ratio : undefined,
                pending: typeof data.pending === "boolean" ? data.pending : undefined,
                source: String(data.source ?? "MQTT_SLOT"),
            });
        }
    }

    public async handleIrEvent(data: Record<string, unknown>) {
        const sensor = String(data.sensor ?? "ENTRY_TRIGGER").toUpperCase();
        const blocked = Boolean(data.blocked ?? data.active ?? true);

        // Nếu là cảm biến slot 1..4 gửi qua topic ir (ví dụ sensor: "SLOT_1".."SLOT_4")
        if (sensor.startsWith("SLOT_")) {
            const slotNum = Number(sensor.replace("SLOT_", ""));
            if (slotNum >= 1 && slotNum <= 4) {
                await this.updateSlotSensorSample({
                    slotIndex: slotNum,
                    occupied: blocked,
                    source: "IR_SLOT_SENSOR",
                });
                return;
            }
        }

        if (sensor === "ENTRY_TRIGGER") {
            this.state.irEntryTrigger = blocked;
            if (!blocked && this.state.barrierEntry === "CLOSED" && !this.pendingEntry) {
                await this.refreshEntryIdleDisplay();
            }
        } else if (sensor === "ENTRY_SAFETY") {
            this.state.irEntrySafety = blocked;
        } else if (sensor === "EXIT_TRIGGER") {
            this.state.irExitTrigger = blocked;
            if (!blocked && this.state.barrierExit === "CLOSED" && !this.pendingExit) {
                await this.refreshExitIdleDisplay();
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

    /**
     * Xử lý quẹt thẻ RFID theo đúng Logic nghiệp vụ:
     * 1. Cổng vào (ENTRY):
     *    - TH1 (Đã đăng ký): Quẹt thẻ trùng với biển đã đăng ký -> Mở cổng cho vào, thông báo "quẹt thẻ thành công", => log
     *    - TH2 (Chưa đăng ký):
     *      + Nếu là biển số của xe đã ở bên trong, hoặc xe đã đăng ký (hoặc thẻ của xe khác) -> Từ chối và nói: "xin vui lòng nhận thẻ khác", => log
     *      + Hợp lệ -> Lưu `biển số xe + thẻ`, mở cổng cho vào, thông báo "quẹt thẻ thành công", => log
     * 3. Cổng ra (EXIT):
     *    - Áp dụng cho cả Đã đăng ký & Chưa đăng ký:
     *      + Quẹt thẻ trùng với biển số -> Mở cổng cho ra
     *      + Thông báo: "Chi phí: ..., chúc thượng lộ bình an"
     *      + => log
     */
    public recordRfidRead(uid: string): { uid: string; capturedByEnroll: boolean } {
        const clean = uid.trim().toUpperCase();
        this.state.lastRfidUid = clean;
        this.state.lastRfidAt = new Date().toISOString();

        if (this.state.rfidEnrollUntil && Date.parse(this.state.rfidEnrollUntil) > Date.now()) {
            this.state.rfidEnrollUntil = null;
            if (this.enrollTimer) {
                clearTimeout(this.enrollTimer);
                this.enrollTimer = null;
            }
            this.state.lastActionMessage = `[Đăng ký thẻ] Đã nhận mã thẻ RFID: ${clean}`;
            this.sendLcdMessage(1, ["DA NHAN MA THE:", clean, "THANH CONG!", ""]);
            this.scheduleEntryIdleReset(4000);
            publishDeviceRealtimeUpdate({ deviceId: DEFAULT_DEVICE_ID, status: "ONLINE", reason: "event" });
            return { uid: clean, capturedByEnroll: true };
        }

        publishDeviceRealtimeUpdate({ deviceId: DEFAULT_DEVICE_ID, status: "ONLINE", reason: "event" });
        return { uid: clean, capturedByEnroll: false };
    }

    public startRfidEnrollment(durationMs = 30000) {
        if (this.enrollTimer) {
            clearTimeout(this.enrollTimer);
            this.enrollTimer = null;
        }
        this.state.rfidEnrollUntil = new Date(Date.now() + durationMs).toISOString();
        this.sendLcdMessage(1, ["CHE DO DANG KY THE", "VUI LONG QUET THE", "TREN DAU DOC RC522", ""]);
        this.enrollTimer = setTimeout(() => {
            this.enrollTimer = null;
            if (this.state.rfidEnrollUntil) {
                this.state.rfidEnrollUntil = null;
                void this.refreshEntryIdleDisplay();
                publishDeviceRealtimeUpdate({ deviceId: DEFAULT_DEVICE_ID, status: "ONLINE", reason: "state" });
            }
        }, durationMs);
        publishDeviceRealtimeUpdate({ deviceId: DEFAULT_DEVICE_ID, status: "ONLINE", reason: "state" });
        return {
            enrollUntil: this.state.rfidEnrollUntil,
            lastRfidUid: this.state.lastRfidUid,
            lastRfidAt: this.state.lastRfidAt,
        };
    }

    public cancelRfidEnrollment() {
        if (this.enrollTimer) {
            clearTimeout(this.enrollTimer);
            this.enrollTimer = null;
        }
        this.state.rfidEnrollUntil = null;
        void this.refreshEntryIdleDisplay();
        publishDeviceRealtimeUpdate({ deviceId: DEFAULT_DEVICE_ID, status: "ONLINE", reason: "state" });
        return { ok: true };
    }

    public async processRfidTap(params: {
        uid: string;
        gateHint?: "AUTO" | "ENTRY" | "EXIT";
        plateOverride?: string;
        source?: string;
    }) {
        if (params.source !== "ESP32_MQTT") {
            this.sendRfidFeedbackBeep("tap");
        }
        const recorded = this.recordRfidRead(params.uid);
        const uid = recorded.uid;
        if (recorded.capturedByEnroll) {
            this.sendRfidFeedbackBeep("success");
            return {
                ok: true,
                direction: "ENTRY" as const,
                uid,
                licensePlate: "",
                message: `Đã quét mã thẻ RFID: ${uid}`,
            };
        }

        // 1. Tra cứu thẻ RFID trong bảng rfid_tags (xe đã đăng ký)
        const [registeredTag] = await db
            .select({
                tag: rfidTags,
                vehicle: vehicles,
            })
            .from(rfidTags)
            .innerJoin(vehicles, eq(rfidTags.vehicleId, vehicles.id))
            .where(and(ilike(rfidTags.tagCode, uid), eq(rfidTags.isActive, true), eq(vehicles.status, "ACTIVE")))
            .limit(1);

        // 2. Kiểm tra xem thẻ này có đang gắn với phiên đỗ xe nào bên trong bãi không
        const activeByCardRows = await db
            .select()
            .from(parkingSessions)
            .where(
                and(
                    inArray(parkingSessions.status, ["PARKED", "AWAITING_PAYMENT", "PAID"]),
                    or(
                        ilike(parkingSessions.notes, `%RFID:${uid}%`),
                        registeredTag ? eq(parkingSessions.vehicleId, registeredTag.vehicle.id) : undefined,
                    ),
                ),
            )
            .orderBy(desc(parkingSessions.entryTime))
            .limit(1);
        const activeSessionByCard = activeByCardRows[0];

        // 3. Xác định hướng cổng (ENTRY hoặc EXIT)
        const mode: "ENTRY" | "EXIT" =
            params.gateHint === "ENTRY"
                ? "ENTRY"
                : params.gateHint === "EXIT"
                  ? "EXIT"
                  : this.pendingExit && (!this.pendingEntry || this.pendingExit.detectedAt > this.pendingEntry.detectedAt)
                    ? "EXIT"
                    : activeSessionByCard && !this.pendingEntry
                      ? "EXIT"
                      : "ENTRY";

        if (mode === "ENTRY") {
            return await this.executeEntryFlow({
                uid,
                plateOverride: params.plateOverride,
                registeredTag: registeredTag ?? null,
                activeSessionByCard: activeSessionByCard ?? null,
            });
        } else {
            return await this.executeExitFlow({
                uid,
                plateOverride: params.plateOverride,
                registeredTag: registeredTag ?? null,
                activeSessionByCard: activeSessionByCard ?? null,
            });
        }
    }

    private async executeEntryFlow(params: {
        uid: string;
        plateOverride?: string;
        registeredTag: { tag: typeof rfidTags.$inferSelect; vehicle: typeof vehicles.$inferSelect } | null;
        activeSessionByCard: typeof parkingSessions.$inferSelect | null;
    }) {
        const { uid, registeredTag, activeSessionByCard } = params;
        const detected = await this.getLatestDetectedPlateForGate("ENTRY");
        const rawPlate = params.plateOverride?.trim().toUpperCase() || detected?.plateNumber || "";

        if (!rawPlate) {
            const msg = "Chưa nhận diện được biển số xe ở cổng vào, vui lòng đưa xe vào vị trí camera";
            this.state.entryScreenMessage = msg;
            this.state.lastActionMessage = msg;
            this.sendLcdMessage(1, [
                "CHUA NHAN DIEN BS",
                "VUI LONG DUA XE",
                "VAO CAMERA CONG VAO",
                "",
            ]);
            this.sendRfidFeedbackBeep("error");
            publishRfidProcess({
                gateId: ENTRY_GATE_ID,
                direction: "ENTRY",
                uid,
                member: Boolean(registeredTag),
                plate: null,
                entryPlate: registeredTag?.vehicle.licensePlate ?? null,
                feeVnd: null,
                accepted: false,
                message: msg,
                occurredAt: new Date().toISOString(),
            });
            return { ok: false, direction: "ENTRY" as const, uid, licensePlate: "", message: msg };
        }

        const normPlate = normalizePlate(rawPlate);

        // Kiểm tra biển số xe này có phải là xe ĐÃ ĐĂNG KÝ trong hệ thống không (bỏ qua xe khách đã tự xóa)
        const [registeredVehicleByPlate] = await db
            .select()
            .from(vehicles)
            .where(
                and(
                    eq(vehicles.normalizedPlate, normPlate),
                    eq(vehicles.status, "ACTIVE"),
                    isNull(vehicles.ownerRemovedAt),
                ),
            )
            .limit(1);

        const [plateHasTag] = registeredVehicleByPlate
            ? await db
                  .select({ id: rfidTags.id })
                  .from(rfidTags)
                  .where(and(eq(rfidTags.vehicleId, registeredVehicleByPlate.id), eq(rfidTags.isActive, true)))
                  .limit(1)
            : [];

        const customerOwnerId = registeredVehicleByPlate
            ? await customerOwnerOf(db, registeredVehicleByPlate.id)
            : null;

        // Xe do khách hàng tự đăng ký trên web nhưng chưa được gán thẻ RFID riêng có thể dùng thẻ vãng lai trống
        const customerSelfRegisteredWithoutTag =
            Boolean(registeredVehicleByPlate) &&
            !registeredTag &&
            !plateHasTag &&
            Boolean(customerOwnerId);

        // Kiểm tra biển số xe này có ĐANG Ở BÊN TRONG bãi không
        const activeOnLot = await db
            .select()
            .from(parkingSessions)
            .where(inArray(parkingSessions.status, ["PARKED", "AWAITING_PAYMENT", "PAID"]));
        const alreadyParkedByPlate = activeOnLot.find((s) => normalizePlate(s.licensePlate) === normPlate);

        // Hàm từ chối tại cổng vào với thông báo chuẩn theo Logic
        const rejectEntry = async (reasonCode: string, detailLog: string) => {
            const screenMsg = "Xin vui lòng nhận thẻ khác";
            const fullMsg = `Từ chối (${rawPlate}): ${screenMsg} — ${detailLog}`;
            this.state.entryScreenMessage = screenMsg;
            this.state.lastActionMessage = fullMsg;
            this.sendLcdMessage(1, [
                `XE BS: ${rawPlate}`,
                "TU CHOI VAO BAI!",
                "XIN VUI LONG",
                "NHAN THE KHAC",
            ]);
            this.sendRfidFeedbackBeep("error");
            this.scheduleEntryIdleReset(10000);

            await db.insert(deviceEvents).values({
                deviceId: DEFAULT_DEVICE_ID,
                eventType: "RFID_READ",
                payload: {
                    tagCode: uid,
                    licensePlate: rawPlate,
                    direction: "ENTRY",
                    accepted: false,
                    reason: reasonCode,
                    message: screenMsg,
                    detail: detailLog,
                },
            });

            await db.insert(auditLogs).values({
                actorUsername: "gate-entry",
                action: "ENTRY_REJECTED",
                resourceType: "parking_session",
                resourceId: uid,
                reason: `${rawPlate} (Thẻ ${uid}): ${screenMsg} [${detailLog}]`,
            });

            publishRfidProcess({
                gateId: ENTRY_GATE_ID,
                direction: "ENTRY",
                uid,
                member: Boolean(registeredVehicleByPlate || registeredTag),
                plate: rawPlate,
                entryPlate: registeredTag?.vehicle.licensePlate ?? registeredVehicleByPlate?.licensePlate ?? rawPlate,
                feeVnd: null,
                accepted: false,
                message: `${screenMsg} (${detailLog})`,
                occurredAt: new Date().toISOString(),
            });
            publishDeviceRealtimeUpdate({ deviceId: DEFAULT_DEVICE_ID, status: "ONLINE", reason: "event" });

            return {
                ok: false,
                direction: "ENTRY" as const,
                uid,
                licensePlate: rawPlate,
                message: screenMsg,
            };
        };

        // Kiểm tra 1: Xe mang biển số này đã ở bên trong bãi -> Từ chối: "xin vui lòng nhận thẻ khác"
        if (alreadyParkedByPlate) {
            return await rejectEntry("VEHICLE_ALREADY_INSIDE", `Biển số ${rawPlate} đang ở bên trong bãi`);
        }

        // Kiểm tra 2: Thẻ RFID này đang được sử dụng cho một phiên đỗ xe khác bên trong bãi -> "xin vui lòng nhận thẻ khác"
        if (activeSessionByCard) {
            return await rejectEntry("CARD_ALREADY_IN_USE", `Thẻ ${uid} đang gắn với xe ${activeSessionByCard.licensePlate} trong bãi`);
        }

        // Kiểm tra 3: Phân nhánh TH1 (Đã đăng ký) & TH2 (Chưa đăng ký)
        const isPlateRegistered = Boolean(registeredVehicleByPlate);
        const isCardRegistered = Boolean(registeredTag);

        if (isPlateRegistered) {
            // Biển số là của xe ĐÃ ĐĂNG KÝ:
            // Nếu xe đã có thẻ RFID riêng (hoặc là xe thành viên nội bộ), bắt buộc phải quẹt đúng thẻ đó
            if (
                !customerSelfRegisteredWithoutTag &&
                (!registeredTag || registeredTag.vehicle.id !== registeredVehicleByPlate!.id)
            ) {
                return await rejectEntry(
                    "REGISTERED_PLATE_WRONG_CARD",
                    `Xe ${rawPlate} là xe đã đăng ký, thẻ ${uid} không khớp với xe này`,
                );
            }
        } else {
            // Biển số là của xe CHƯA ĐĂNG KÝ (TH2):
            // Nhưng lại quẹt thẻ của xe đã đăng ký -> Từ chối: "xin vui lòng nhận thẻ khác"
            if (isCardRegistered) {
                return await rejectEntry(
                    "VISITOR_USING_MEMBER_CARD",
                    `Thẻ ${uid} là thẻ thành viên của xe ${registeredTag!.vehicle.licensePlate}, không dùng cho xe ${rawPlate}`,
                );
            }
        }

        // Kiểm tra số chỗ trống trong bãi (tối đa 4 slot)
        const counts = await this.getParkingCounts();
        if (counts.available <= 0 || activeOnLot.length >= Math.max(1, counts.total)) {
            const msg = `Bãi đỗ xe đã hết chỗ trống (0/${counts.total} slot)`;
            this.state.entryScreenMessage = msg;
            this.state.lastActionMessage = msg;
            this.sendLcdMessage(1, [
                "BAI XE DA DAY!",
                `CON TRONG: 0 SLOT`,
                `XE BS: ${rawPlate}`,
                "VUI LONG QUAY LAI",
            ]);
            this.sendRfidFeedbackBeep("error");
            this.scheduleEntryIdleReset(8000);
            await db.insert(deviceEvents).values({
                deviceId: DEFAULT_DEVICE_ID,
                eventType: "RFID_READ",
                payload: { tagCode: uid, licensePlate: rawPlate, direction: "ENTRY", accepted: false, reason: "LOT_FULL" },
            });
            publishRfidProcess({
                gateId: ENTRY_GATE_ID,
                direction: "ENTRY",
                uid,
                member: isPlateRegistered,
                plate: rawPlate,
                entryPlate: rawPlate,
                feeVnd: null,
                accepted: false,
                message: msg,
                occurredAt: new Date().toISOString(),
            });
            return { ok: false, direction: "ENTRY" as const, uid, licensePlate: rawPlate, message: msg };
        }

        const [lot] = await db.select().from(parkingLots).limit(1);
        const lotId = lot?.id ?? "10000000-0000-0000-0000-000000000001";
        const vehicleType = registeredVehicleByPlate?.vehicleType ?? "CAR";

        const [rule] = await db
            .select()
            .from(pricingRules)
            .where(and(eq(pricingRules.lotId, lotId), eq(pricingRules.vehicleType, vehicleType), eq(pricingRules.isActive, true)))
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

        let entryDetectionId = detected?.detectionId;
        if (!entryDetectionId) {
            const [createdDet] = await db
                .insert(plateDetections)
                .values({
                    externalEventId: `entry-${uid}-${Date.now()}`,
                    cameraId: ENTRY_CAMERA_ID,
                    gateId: ENTRY_GATE_ID,
                    plateNumber: rawPlate,
                    confidence: String(detected?.confidence ?? 0.95),
                    boundingBox: { x: 0.2, y: 0.35, width: 0.32, height: 0.14 },
                    capturedAt: new Date(),
                    verified: true,
                    verificationReason: isPlateRegistered
                        ? `TH1 (Đã đăng ký): Quẹt thẻ ${uid} khớp biển số ${rawPlate}`
                        : `TH2 (Chưa đăng ký): Lưu biển số ${rawPlate} + thẻ ${uid}`,
                })
                .returning({ id: plateDetections.id });
            entryDetectionId = createdDet?.id;
        }

        const officialPlate = registeredVehicleByPlate?.licensePlate ?? rawPlate;

        // Lưu phiên đỗ (biển số xe + thẻ) và ghi log
        const [createdSession] = await db.transaction(async (tx) => {
            const [session] = await tx
                .insert(parkingSessions)
                .values({
                    lotId,
                    vehicleId: registeredVehicleByPlate?.id ?? null,
                    licensePlate: officialPlate,
                    vehicleType,
                    entryGateId: ENTRY_GATE_ID,
                    spaceId: null, // Vị trí đỗ thực tế được cảm biến 4 slot bên trong quản lý độc lập
                    entryDetectionId,
                    pricingRuleId: rule?.id,
                    pricingSnapshot: snapshot,
                    status: "PARKED",
                    notes: `RFID:${uid}`,
                })
                .returning();

            await tx.insert(deviceEvents).values({
                deviceId: DEFAULT_DEVICE_ID,
                eventType: "RFID_READ",
                payload: {
                    tagCode: uid,
                    licensePlate: officialPlate,
                    direction: "ENTRY",
                    registered: isPlateRegistered,
                    sessionId: session!.id,
                    accepted: true,
                    message: "Quẹt thẻ thành công",
                },
            });

            await tx.insert(auditLogs).values({
                actorUsername: "gate-entry",
                action: isPlateRegistered ? "ENTRY_REGISTERED_SUCCESS" : "ENTRY_VISITOR_SAVED",
                resourceType: "parking_session",
                resourceId: session!.id,
                reason: isPlateRegistered
                    ? `TH1 (Đã đăng ký): Xe ${officialPlate} quẹt thẻ ${uid} trùng khớp -> Quẹt thẻ thành công, mở cổng vào`
                    : `TH2 (Chưa đăng ký): Đã lưu biển số ${officialPlate} + thẻ ${uid} -> Quẹt thẻ thành công, mở cổng vào`,
            });

            return [session!];
        });

        this.pendingEntry = null;
        const successMsg = "Quẹt thẻ thành công";
        this.state.entryScreenMessage = successMsg;
        this.state.lastActionMessage = isPlateRegistered
            ? `[Cổng vào - Đã đăng ký] Xe ${officialPlate} (${uid}): ${successMsg} — Đã mở cổng vào`
            : `[Cổng vào - Chưa đăng ký] Đã lưu ${officialPlate} + thẻ ${uid}: ${successMsg} — Đã mở cổng vào`;

        // Hiển thị LCD #1 Cổng vào & Mở cổng vào
        this.sendLcdMessage(1, [
            `XE BS: ${officialPlate}`,
            `THE: ${uid}`,
            "QUET THE THANH CONG",
            "MO CONG CHO VAO...",
        ]);
        this.sendRfidFeedbackBeep("success");
        await this.sendBarrierCommand("ENTRY", "OPEN", 6000);

        publishRfidProcess({
            gateId: ENTRY_GATE_ID,
            direction: "ENTRY",
            uid,
            member: isPlateRegistered,
            plate: officialPlate,
            entryPlate: officialPlate,
            feeVnd: null,
            accepted: true,
            message: isPlateRegistered
                ? `Quẹt thẻ thành công (Xe đã đăng ký: ${officialPlate})`
                : `Quẹt thẻ thành công (Đã lưu biển số ${officialPlate} + thẻ ${uid})`,
            occurredAt: new Date().toISOString(),
        });
        publishDeviceRealtimeUpdate({ deviceId: DEFAULT_DEVICE_ID, status: "ONLINE", reason: "event" });

        return {
            ok: true,
            direction: "ENTRY" as const,
            sessionId: createdSession.id,
            uid,
            licensePlate: officialPlate,
            freeSpaces: counts.available,
            totalSpaces: counts.total,
            message: successMsg,
        };
    }

    /**
     * Logic mục 3: Khi detect biển số ở cổng ra:
     * - Áp dụng cho cả 2 trường hợp: Đã đăng ký & Chưa đăng ký:
     *   + Màn hình hiện: "Xe biển số..., xin vui lòng quẹt thẻ"
     *   + Quẹt thẻ trùng với biển số -> Mở cổng cho ra.
     *   + Thông báo: "Chi phí: ..., chúc thượng lộ bình an"
     *   + => log
     */
    private async executeExitFlow(params: {
        uid: string;
        plateOverride?: string;
        registeredTag: { tag: typeof rfidTags.$inferSelect; vehicle: typeof vehicles.$inferSelect } | null;
        activeSessionByCard: typeof parkingSessions.$inferSelect | null;
    }) {
        const { uid, registeredTag, activeSessionByCard } = params;
        const detected = await this.getLatestDetectedPlateForGate("EXIT");
        const detectedPlate = params.plateOverride?.trim().toUpperCase() || detected?.plateNumber || "";

        if (!activeSessionByCard) {
            const msg = `Không tìm thấy thông tin xe đang đỗ của thẻ ${uid}`;
            this.state.exitScreenMessage = msg;
            this.state.lastActionMessage = `[Cổng ra] ${msg}`;
            this.sendLcdMessage(2, [
                "TU CHOI RA CONG!",
                `THE: ${uid}`,
                "KHONG CO TRONG BAI",
                "",
            ]);
            this.sendRfidFeedbackBeep("error");
            this.scheduleExitIdleReset(8000);
            await db.insert(deviceEvents).values({
                deviceId: DEFAULT_DEVICE_ID,
                eventType: "RFID_READ",
                payload: { tagCode: uid, licensePlate: detectedPlate, direction: "EXIT", accepted: false, reason: "SESSION_NOT_FOUND" },
            });
            publishRfidProcess({
                gateId: EXIT_GATE_ID,
                direction: "EXIT",
                uid,
                member: Boolean(registeredTag),
                plate: detectedPlate || null,
                entryPlate: null,
                feeVnd: null,
                accepted: false,
                message: msg,
                occurredAt: new Date().toISOString(),
            });
            return { ok: false, direction: "EXIT" as const, uid, licensePlate: detectedPlate, message: msg };
        }

        const sessionPlateNorm = normalizePlate(activeSessionByCard.licensePlate);
        const exitPlateNorm = normalizePlate(detectedPlate || activeSessionByCard.licensePlate);

        // So khớp biển số tại cổng ra với biển số đã lưu cùng thẻ
        const exactMatch = sessionPlateNorm === exitPlateNorm;
        const partialMatch =
            exitPlateNorm.length >= 4 &&
            ((sessionPlateNorm.startsWith(exitPlateNorm.slice(0, 3)) &&
                sessionPlateNorm.slice(-4) === exitPlateNorm.slice(-4)) ||
                sessionPlateNorm.includes(exitPlateNorm) ||
                exitPlateNorm.includes(sessionPlateNorm));

        if (detectedPlate && !exactMatch && !partialMatch) {
            const msg = `Thẻ ${uid} (xe ${activeSessionByCard.licensePlate}) không trùng với biển số tại cổng ra (${detectedPlate})`;
            this.state.exitScreenMessage = msg;
            this.state.lastActionMessage = `[Cổng ra] Từ chối: ${msg}`;
            this.sendLcdMessage(2, [
                "SAI BIEN SO XE!",
                `THE: ${activeSessionByCard.licensePlate}`,
                `CAMERA: ${detectedPlate}`,
                "KHONG MO CONG!",
            ]);
            this.sendRfidFeedbackBeep("error");
            this.scheduleExitIdleReset(10000);

            await db.insert(deviceEvents).values({
                deviceId: DEFAULT_DEVICE_ID,
                eventType: "RFID_READ",
                payload: {
                    tagCode: uid,
                    licensePlate: detectedPlate,
                    entryPlate: activeSessionByCard.licensePlate,
                    direction: "EXIT",
                    accepted: false,
                    reason: "PLATE_MISMATCH",
                },
            });

            await db.insert(auditLogs).values({
                actorUsername: "gate-exit",
                action: "EXIT_REJECTED_MISMATCH",
                resourceType: "parking_session",
                resourceId: activeSessionByCard.id,
                reason: msg,
            });

            publishRfidProcess({
                gateId: EXIT_GATE_ID,
                direction: "EXIT",
                uid,
                member: Boolean(activeSessionByCard.vehicleId),
                plate: detectedPlate,
                entryPlate: activeSessionByCard.licensePlate,
                feeVnd: null,
                accepted: false,
                message: msg,
                occurredAt: new Date().toISOString(),
            });
            return { ok: false, direction: "EXIT" as const, uid, licensePlate: detectedPlate, message: msg };
        }

        // Quẹt thẻ trùng với biển số -> Tính phí & Mở cổng cho ra
        const exitTime = activeSessionByCard.exitTime ?? new Date();
        const durationMinutes = Math.max(1, Math.ceil((exitTime.getTime() - activeSessionByCard.entryTime.getTime()) / 60000));
        const snapshot = (activeSessionByCard.pricingSnapshot as PricingSnapshot | null) ?? {
            baseFeeVnd: 5000,
            baseMinutes: 60,
            additionalFeeVnd: 3000,
            additionalMinutes: 60,
            maxDailyFeeVnd: 100000,
        };
        const isRegisteredMember = Boolean(activeSessionByCard.vehicleId);
        const customerOwnerId = await customerOwnerOf(db, activeSessionByCard.vehicleId);
        const feeVnd =
            isRegisteredMember && !customerOwnerId
                ? 0
                : activeSessionByCard.exitTime && activeSessionByCard.finalFeeVnd !== null
                  ? activeSessionByCard.finalFeeVnd
                  : calculateFeeVnd(snapshot, durationMinutes);

        let exitDetectionId = detected?.detectionId;
        if (!exitDetectionId) {
            const [createdDet] = await db
                .insert(plateDetections)
                .values({
                    externalEventId: `exit-${uid}-${Date.now()}`,
                    cameraId: EXIT_CAMERA_ID,
                    gateId: EXIT_GATE_ID,
                    plateNumber: activeSessionByCard.licensePlate,
                    confidence: String(detected?.confidence ?? 0.96),
                    boundingBox: { x: 0.22, y: 0.36, width: 0.31, height: 0.14 },
                    capturedAt: exitTime,
                    verified: true,
                    verificationReason: `Ra cổng qua thẻ RFID ${uid}`,
                })
                .returning({ id: plateDetections.id });
            exitDetectionId = createdDet?.id;
        }

        const feeTextVi = `${feeVnd.toLocaleString("vi-VN")} đ`;
        const feeTextAscii = `${feeVnd.toLocaleString("en-US")} VND`;

        // Nếu xe thuộc tài khoản khách hàng (CUSTOMER), tự động trừ phí vào ví của khách hàng
        if (customerOwnerId) {
            const walletResult = await db.transaction(async (tx) => {
                const [locked] = await tx
                    .select()
                    .from(parkingSessions)
                    .where(eq(parkingSessions.id, activeSessionByCard.id))
                    .for("update");
                if (!locked || ["COMPLETED", "CANCELLED"].includes(locked.status)) return { outcome: "PAID" as const };
                const charge = await chargeSessionFromWallet(tx, locked, feeVnd, {
                    id: null,
                    username: "gate-exit",
                });
                if (charge.outcome !== "PAID") {
                    await tx
                        .update(parkingSessions)
                        .set({
                            status: "AWAITING_PAYMENT",
                            exitGateId: EXIT_GATE_ID,
                            exitDetectionId,
                            exitTime,
                            calculatedFeeVnd: feeVnd,
                            finalFeeVnd: feeVnd,
                            updatedAt: new Date(),
                        })
                        .where(eq(parkingSessions.id, activeSessionByCard.id));
                    return charge;
                }
                await tx
                    .update(parkingSessions)
                    .set({
                        status: "COMPLETED",
                        exitGateId: EXIT_GATE_ID,
                        exitDetectionId,
                        exitTime,
                        calculatedFeeVnd: feeVnd,
                        finalFeeVnd: feeVnd,
                        notes: `${activeSessionByCard.notes ?? ""} | Ra cổng RFID:${uid} (Trừ ví)`.trim(),
                        updatedAt: new Date(),
                    })
                    .where(eq(parkingSessions.id, activeSessionByCard.id));
                if (activeSessionByCard.spaceId) {
                    await tx
                        .update(parkingSpaces)
                        .set({ status: "AVAILABLE", updatedAt: new Date() })
                        .where(eq(parkingSpaces.id, activeSessionByCard.spaceId));
                }
                await tx.insert(deviceEvents).values({
                    deviceId: DEFAULT_DEVICE_ID,
                    eventType: "RFID_READ",
                    payload: {
                        tagCode: uid,
                        licensePlate: activeSessionByCard.licensePlate,
                        direction: "EXIT",
                        feeVnd,
                        durationMinutes,
                        sessionId: activeSessionByCard.id,
                        accepted: true,
                        message: `Chi phí: ${feeTextVi} (Đã trừ ví), chúc thượng lộ bình an`,
                    },
                });
                return charge;
            });

            if (walletResult.outcome !== "PAID") {
                const holdMsg = `Khách đăng ký ${activeSessionByCard.licensePlate}: số dư ví không đủ ${feeTextVi}. Vui lòng nạp thêm vào ví rồi quẹt lại thẻ hoặc thanh toán tại quầy.`;
                this.state.exitScreenMessage = holdMsg;
                this.state.lastActionMessage = `[Cổng ra] ${holdMsg}`;
                this.sendLcdMessage(2, [
                    `XE BS: ${activeSessionByCard.licensePlate}`,
                    "SO DU VI KHONG DU!",
                    `CAN: ${feeTextAscii}`,
                    "VUI LONG NAP VI",
                ]);
                this.sendRfidFeedbackBeep("error");
                this.scheduleExitIdleReset(12000);
                publishRfidProcess({
                    gateId: EXIT_GATE_ID,
                    direction: "EXIT",
                    uid,
                    member: isRegisteredMember,
                    plate: activeSessionByCard.licensePlate,
                    entryPlate: activeSessionByCard.licensePlate,
                    feeVnd,
                    durationMinutes,
                    accepted: false,
                    awaitingPayment: true,
                    message: holdMsg,
                    occurredAt: new Date().toISOString(),
                });
                publishDeviceRealtimeUpdate({ deviceId: DEFAULT_DEVICE_ID, status: "ONLINE", reason: "event" });
                return {
                    ok: false,
                    direction: "EXIT" as const,
                    sessionId: activeSessionByCard.id,
                    uid,
                    licensePlate: activeSessionByCard.licensePlate,
                    feeVnd,
                    durationMinutes,
                    message: holdMsg,
                };
            }

            this.pendingExit = null;
            const exitMsg = `Chi phí: ${feeTextVi} (Đã trừ ví), chúc thượng lộ bình an`;
            this.state.exitScreenMessage = exitMsg;
            this.state.lastActionMessage = `[Cổng ra] Xe ${activeSessionByCard.licensePlate}: ${exitMsg}`;
            this.sendLcdMessage(2, [
                `XE BS: ${activeSessionByCard.licensePlate}`,
                `DA TRU VI: ${feeTextAscii}`,
                "CHUC THUONG LO",
                "BINH AN!",
            ]);
            this.sendRfidFeedbackBeep("success");
            await this.sendBarrierCommand("EXIT", "OPEN", 6000);
            const counts = await this.getParkingCounts();
            if (!this.pendingEntry) await this.refreshEntryIdleDisplay();
            publishRfidProcess({
                gateId: EXIT_GATE_ID,
                direction: "EXIT",
                uid,
                member: isRegisteredMember,
                plate: activeSessionByCard.licensePlate,
                entryPlate: activeSessionByCard.licensePlate,
                feeVnd,
                durationMinutes,
                accepted: true,
                message: exitMsg,
                occurredAt: new Date().toISOString(),
            });
            publishDeviceRealtimeUpdate({ deviceId: DEFAULT_DEVICE_ID, status: "ONLINE", reason: "event" });
            return {
                ok: true,
                direction: "EXIT" as const,
                sessionId: activeSessionByCard.id,
                uid,
                licensePlate: activeSessionByCard.licensePlate,
                feeVnd,
                durationMinutes,
                freeSpaces: counts.available,
                totalSpaces: counts.total,
                message: exitMsg,
            };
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
                    notes: `${activeSessionByCard.notes ?? ""} | Ra cổng RFID:${uid}`.trim(),
                    updatedAt: exitTime,
                })
                .where(eq(parkingSessions.id, activeSessionByCard.id));

            await tx
                .insert(payments)
                .values({
                    sessionId: activeSessionByCard.id,
                    idempotencyKey: `rfid-exit-${activeSessionByCard.id}`,
                    amountVnd: feeVnd,
                    method: "CARD",
                    status: "PAID",
                    providerRef: `RFID-${uid}`,
                    processedAt: exitTime,
                })
                .onConflictDoNothing();

            if (activeSessionByCard.spaceId) {
                await tx
                    .update(parkingSpaces)
                    .set({ status: "AVAILABLE", updatedAt: exitTime })
                    .where(eq(parkingSpaces.id, activeSessionByCard.spaceId));
            }

            await tx.insert(deviceEvents).values({
                deviceId: DEFAULT_DEVICE_ID,
                eventType: "RFID_READ",
                payload: {
                    tagCode: uid,
                    licensePlate: activeSessionByCard.licensePlate,
                    direction: "EXIT",
                    feeVnd,
                    durationMinutes,
                    sessionId: activeSessionByCard.id,
                    accepted: true,
                    message: `Chi phí: ${feeVnd.toLocaleString("vi-VN")} VND, chúc thượng lộ bình an`,
                },
            });

            await tx.insert(auditLogs).values({
                actorUsername: "gate-exit",
                action: "HARDWARE_EXIT_CHECKOUT",
                resourceType: "parking_session",
                resourceId: activeSessionByCard.id,
                reason: `Xe ${activeSessionByCard.licensePlate} quẹt thẻ ${uid} ra cổng — Chi phí: ${feeVnd.toLocaleString("vi-VN")}đ, chúc thượng lộ bình an`,
            });
        });

        this.pendingExit = null;
        const exitMsg = `Chi phí: ${feeTextVi}, chúc thượng lộ bình an`;

        this.state.exitScreenMessage = exitMsg;
        this.state.lastActionMessage = `[Cổng ra] Xe ${activeSessionByCard.licensePlate}: ${exitMsg}`;

        // Hiển thị LCD #2 Cổng ra & Mở cổng ra
        this.sendLcdMessage(2, [
            `XE BS: ${activeSessionByCard.licensePlate}`,
            `CHI PHI: ${feeTextAscii}`,
            "CHUC THUONG LO",
            "BINH AN!",
        ]);
        this.sendRfidFeedbackBeep("success");
        await this.sendBarrierCommand("EXIT", "OPEN", 6000);

        const counts = await this.getParkingCounts();
        if (!this.pendingEntry) {
            await this.refreshEntryIdleDisplay();
        }

        publishRfidProcess({
            gateId: EXIT_GATE_ID,
            direction: "EXIT",
            uid,
            member: isRegisteredMember,
            plate: activeSessionByCard.licensePlate,
            entryPlate: activeSessionByCard.licensePlate,
            feeVnd,
            durationMinutes,
            accepted: true,
            message: exitMsg,
            occurredAt: new Date().toISOString(),
        });
        publishDeviceRealtimeUpdate({ deviceId: DEFAULT_DEVICE_ID, status: "ONLINE", reason: "event" });

        return {
            ok: true,
            direction: "EXIT" as const,
            sessionId: activeSessionByCard.id,
            uid,
            licensePlate: activeSessionByCard.licensePlate,
            feeVnd,
            durationMinutes,
            freeSpaces: counts.available,
            totalSpaces: counts.total,
            message: exitMsg,
        };
    }
}

export const hardwareController = new HardwareController();
