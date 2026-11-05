import { and, count, eq, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { db, type DB } from "../../db/client.ts";
import { cameras, devices, gates, parkingSpaces, parkingZones, vehicles } from "../../db/schema/index.ts";
import { deviceGateway } from "../../integrations/devices/gateway.ts";
import { detectorWireSchema, type DetectorWireEvent } from "../../integrations/ai/detector-ws.ts";
import { handleRfidScan, normalizePlate, sendLcdMessage, type HandleRfidScanInput } from "./rfid-service.ts";
import { publishRfidProcess } from "./rfid-events.ts";

type Direction = "ENTRY" | "EXIT";
export type GateWorkflow = {
    gateId: string; direction: Direction; plate: string | null; member: boolean;
    phase: "IDLE" | "WAITING_CARD" | "WAITING_BUTTON" | "AWAITING_PAYMENT" | "PROCESSING" | "SUCCESS" | "ERROR";
    message: string; freeSlots: number; full: boolean; occurredAt: string;
};
// ponytail: live camera context expires after 3s; persist only sessions/evidence, not transient prompts.
const current = new Map<string, { wire: DetectorWireEvent; state: GateWorkflow; busy: boolean; attemptedAt: number }>();
const idleSent = new Map<string, string>();
const keyOf = (gateId: string, direction: Direction) => `${gateId}:${direction}`;

export async function freeSlots(lotId: string, database: DB = db): Promise<number> {
    const [row] = await database.select({ total: count() }).from(parkingSpaces)
        .innerJoin(parkingZones, eq(parkingSpaces.zoneId, parkingZones.id))
        .where(and(eq(parkingZones.lotId, lotId), eq(parkingSpaces.status, "AVAILABLE")));
    return Number(row?.total ?? 0);
}

export async function getGateWorkflow(gateId: string, direction: Direction, database: DB = db): Promise<GateWorkflow> {
    const [gate] = await database.select().from(gates).where(eq(gates.id, gateId));
    if (!gate || (gate.type !== direction && gate.type !== "BOTH"))
        throw new TRPCError({ code: "NOT_FOUND", message: "Không tìm thấy cổng đúng hướng" });
    const free = await freeSlots(gate.lotId, database);
    const active = current.get(keyOf(gateId, direction));
    if (active && (active.busy || Date.now() - Date.parse(active.wire.timestamp) < 3000))
        return { ...active.state, freeSlots: free, full: free === 0 };
    return {
        gateId, direction, plate: null, member: false, phase: "IDLE", freeSlots: free, full: free === 0,
        message: free === 0 ? "Xin lỗi, hiện nhà xe đã đầy" : direction === "ENTRY" ? `Lối vào, còn trống ${free} slot` : "Lối ra",
        occurredAt: new Date().toISOString(),
    };
}

export async function refreshIdleDisplays(deviceId?: string): Promise<boolean> {
    const [gateList, devList] = await Promise.all([
        db.select().from(gates).where(eq(gates.isActive, true)),
        db.select().from(devices).where(eq(devices.isActive, true)),
    ]);
    const onlineIds = new Set(deviceGateway.listOnlineDeviceIds());
    let accepted = false;
    for (const device of devList) {
        if (
            (deviceId && device.id !== deviceId) ||
            !onlineIds.has(device.id) ||
            !device.capabilities.includes("display.show_message")
        )
            continue;
        for (const direction of ["ENTRY", "EXIT"] as const) {
            const gate = gateList.find((g) => (!device.gateId || device.gateId === g.id) && (g.type === direction || g.type === "BOTH"));
            if (!gate) continue;
            const free = await freeSlots(gate.lotId);
            const lines = free === 0 ? ["XIN LOI", "NHA XE DA DAY"]
                : direction === "ENTRY" ? ["LOI VAO", `CON TRONG ${free} SLOT`] : ["LOI RA", "HEN GAP LAI"];
            const key = `${device.id}:${direction}`, signature = lines.join("|");
            if (!deviceId && idleSent.get(key) === signature) continue;
            const result = await deviceGateway.requestCommand({
                deviceId: device.id, capability: "display.show_message", timeoutMs: 5000,
                payload: { barrier: direction, idle: true, line1: lines[0], line2: lines[1] },
            });
            console.log(`[GATE] idle LCD ${device.id}/${direction}: ${result.status} (${result.message ?? ""})`);
            if (result.status === "ACCEPTED") { idleSent.set(key, signature); accepted = true; }
            else idleSent.delete(key);
        }
    }
    return accepted;
}

export async function handleGateDetection(input: DetectorWireEvent): Promise<void> {
    const wire = detectorWireSchema.parse(input);
    if (Math.abs(Date.now() - Date.parse(wire.timestamp)) > 3000) return;
    const direction: Direction = wire.camera === "entry" ? "ENTRY" : "EXIT";
    const [camera] = await db.select().from(cameras).where(and(eq(cameras.isActive, true),
        sql`${cameras.providerCameraId} IN (${`camera-${wire.camera}`}, ${`seed-camera-${wire.camera}`})`)).limit(1);
    if (!camera?.gateId) return;
    const [gate] = await db.select().from(gates).where(eq(gates.id, camera.gateId));
    if (!gate?.isActive || (gate.type !== direction && gate.type !== "BOTH")) return;
    const key = keyOf(gate.id, direction), previous = current.get(key);
    if (previous?.busy || visitorBusy.has(key)) return;
    if (previous && normalizePlate(previous.wire.plate) === normalizePlate(wire.plate)
        && Date.parse(wire.timestamp) - Date.parse(previous.wire.timestamp) < 3000) {
        previous.wire = wire;
        return;
    }
    const [vehicle] = await db.select().from(vehicles).where(eq(vehicles.normalizedPlate, normalizePlate(wire.plate))).limit(1);
    const free = await freeSlots(gate.lotId);
    const message = vehicle
        ? `Xe biển số ${wire.plate}, xin vui lòng quẹt thẻ`
        : `Xe biển số ${wire.plate}, vui lòng bấm nút KHÁCH ${direction === "ENTRY" ? "VÀO (D27)" : "RA (D15)"}`;
    const context = {
        wire, busy: false, attemptedAt: Date.now(),
        state: { gateId: gate.id, direction, plate: wire.plate, member: !!vehicle, phase: (vehicle ? "WAITING_CARD" : "WAITING_BUTTON") as GateWorkflow["phase"],
            message, freeSlots: free, full: free === 0, occurredAt: wire.timestamp },
    };
    current.set(key, context);
    if (direction === "ENTRY" && free === 0) {
        context.state.phase = "ERROR";
        context.state.message = "Xin lỗi, hiện nhà xe đã đầy";
        await sendLcdMessage(db, undefined, gate.id, "XIN LOI", "NHA XE DA DAY", direction);
        return;
    }
    await sendLcdMessage(db, undefined, gate.id, wire.plate, vehicle ? "MOI QUET THE" : "MOI BAM NUT", direction);
}

async function executeGateScan(input: HandleRfidScanInput) {
    const key = keyOf(input.gateId!, input.direction!);
    const context = current.get(key);
    if (context?.busy) throw new TRPCError({ code: "CONFLICT", message: "Cổng đang xử lý xe trước" });
    if (context) { context.busy = true; context.state.phase = "PROCESSING"; context.state.message = "Đang kiểm tra thẻ và biển số"; }
    try {
        const result = await handleRfidScan(input);
        if (context) { context.state.phase = result.awaitingPayment ? "AWAITING_PAYMENT" : "SUCCESS"; context.state.message = result.message; }
        return result;
    } catch (error) {
        const message = error instanceof Error ? error.message : "Lỗi xử lý cổng";
        if (context) { context.state.phase = "ERROR"; context.state.message = message; }
        publishRfidProcess({ gateId: input.gateId!, direction: input.direction!, uid: input.uid,
            member: context?.state.member ?? false, plate: context?.wire.plate ?? null,
            feeVnd: null, accepted: false, message, occurredAt: new Date().toISOString() });
        await sendLcdMessage(db, input.deviceId, input.gateId!, "KHONG THE MO CONG", "KIEM TRA MAN HINH", input.direction);
        throw error;
    } finally { if (context) context.busy = false; }
}

export async function handleGateRfid(input: HandleRfidScanInput) {
    const matches = [...current.values()].filter((c) => !c.busy && Date.now() - Date.parse(c.wire.timestamp) < 3000
        && (!input.direction || c.state.direction === input.direction) && (!input.gateId || c.state.gateId === input.gateId));
    if (matches.length !== 1)
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Cần đúng một xe trước camera để xác định hướng quẹt thẻ" });
    const match = matches[0]!;
    return executeGateScan({ ...input, direction: match.state.direction, gateId: match.state.gateId, detection: match.wire });
}

const visitorBusy = new Set<string>();
const visitorLastPress = new Map<string, number>();
export async function handleVisitorButton(input: {
    direction: Direction; deviceId?: string; gateId?: string; userId?: string;
    sessionId?: string; feeVnd?: number;
}) {
    const [device] = input.deviceId
        ? await db.select().from(devices).where(and(eq(devices.id, input.deviceId), eq(devices.isActive, true)))
        : [];
    if (input.deviceId && !device)
        throw new TRPCError({ code: "FORBIDDEN", message: "Thiết bị không hoạt động" });
    const gateList = await db.select().from(gates).where(eq(gates.isActive, true));
    const matches = gateList.filter(g => (g.type === input.direction || g.type === "BOTH")
        && (!input.gateId || input.gateId === g.id) && (!device?.gateId || device.gateId === g.id));
    if (matches.length !== 1)
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Cần cấu hình đúng một cổng cho nút khách" });
    const gate = matches[0]!, key = keyOf(gate.id, input.direction);
    if (visitorBusy.has(key) || current.get(key)?.busy)
        throw new TRPCError({ code: "CONFLICT", message: "Cổng đang xử lý, vui lòng chờ" });
    if (!input.sessionId && Date.now() - (visitorLastPress.get(key) ?? 0) < 2000) return;
    visitorBusy.add(key);
    visitorLastPress.set(key, Date.now());
    try {
        return await executeGateScan({ uid: "", direction: input.direction, gateId: gate.id,
            deviceId: input.deviceId, visitorButton: true, userId: input.userId,
            confirmPayment: !!input.sessionId, expectedSessionId: input.sessionId, expectedFeeVnd: input.feeVnd });
    } finally { visitorBusy.delete(key); }
}

export function startGateDisplays(): () => void {
    let busy = false;
    const tick = () => {
        if (busy) return;
        busy = true;
        void refreshIdleDisplays().catch((error) => console.error("[GATE] idle display failed:", error))
            .finally(() => { busy = false; });
    };
    tick();
    const timer = setInterval(tick, 2000);
    return () => clearInterval(timer);
}
