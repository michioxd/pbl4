import { randomBytes } from "node:crypto";
import { and, count, eq, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { config, isSepayConfigured } from "../../config.ts";
import { db, type DB } from "../../db/client.ts";
import { cameras, devices, gates, parkingSpaces, parkingZones } from "../../db/schema/index.ts";
import { deviceGateway } from "../../integrations/devices/gateway.ts";
import { detectorWireSchema, type DetectorWireEvent } from "../../integrations/ai/detector-ws.ts";
import {
    buildSepayQrUrl,
    formatSepayTransferMemo,
    triggerSepayPollNow,
    type AwaitingExitPayment,
} from "../../integrations/payments/sepay.ts";
import { handleRfidScan, normalizePlate, sendLcdMessage, type HandleRfidScanInput } from "./rfid-service.ts";
import { publishRfidProcess } from "./rfid-events.ts";

type Direction = "ENTRY" | "EXIT";
export type GateWorkflow = {
    gateId: string;
    direction: Direction;
    plate: string | null;
    member: boolean;
    phase: "IDLE" | "WAITING_CARD" | "AWAITING_PAYMENT" | "PROCESSING" | "SUCCESS" | "ERROR";
    payment?: {
        sessionId: string;
        feeVnd: number;
        paymentCode?: string;
        qrUrl?: string;
        bankCode?: string;
        accountNumber?: string;
        accountName?: string;
        createdAt?: string;
    };
    message: string;
    freeSlots: number;
    full: boolean;
    occurredAt: string;
};
const DETECTION_MAX_AGE_MS = 3000;
const PAYMENT_HOLD_MS = 10 * 60_000;
type GateContext = {
    wire: DetectorWireEvent;
    state: GateWorkflow;
    busy: boolean;
    pending?: { uid: string; deviceId?: string; eventId: string };
};
const current = new Map<string, GateContext>();
const isLive = (wire: DetectorWireEvent) => Math.abs(Date.now() - Date.parse(wire.timestamp)) < DETECTION_MAX_AGE_MS;
const isPaymentHeld = (state: GateWorkflow) =>
    state.phase === "AWAITING_PAYMENT" &&
    Boolean(state.payment?.createdAt) &&
    Date.now() - Date.parse(state.payment!.createdAt!) < PAYMENT_HOLD_MS;
const idleSent = new Map<string, string>();
const keyOf = (gateId: string, direction: Direction) => `${gateId}:${direction}`;

export async function freeSlots(lotId: string, database: DB = db): Promise<number> {
    const [row] = await database
        .select({ total: count() })
        .from(parkingSpaces)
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
    if (active && (active.busy || isLive(active.wire) || isPaymentHeld(active.state))) {
        if (active.state.phase === "AWAITING_PAYMENT") triggerSepayPollNow();
        return { ...active.state, freeSlots: free, full: free === 0 };
    }
    return {
        gateId,
        direction,
        plate: null,
        member: false,
        phase: "IDLE",
        freeSlots: free,
        full: free === 0,
        message:
            direction === "EXIT"
                ? "Lối ra"
                : free === 0
                  ? "Xin lỗi, hiện nhà xe đã đầy"
                  : `Lối vào, còn trống ${free} slot`,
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
            const gate = gateList.find(
                (g) => (!device.gateId || device.gateId === g.id) && (g.type === direction || g.type === "BOTH"),
            );
            if (!gate) continue;
            const free = direction === "ENTRY" ? await freeSlots(gate.lotId) : 0;
            const lines =
                direction === "EXIT"
                    ? ["LOI RA", "HEN GAP LAI"]
                    : free === 0
                      ? ["XIN LOI", "NHA XE DA DAY"]
                      : ["LOI VAO", `CON TRONG ${free} SLOT`];
            const key = `${device.id}:${direction}`,
                signature = lines.join("|");
            if (!deviceId && idleSent.get(key) === signature) continue;
            const result = await deviceGateway.requestCommand({
                deviceId: device.id,
                capability: "display.show_message",
                timeoutMs: 5000,
                payload: { barrier: direction, idle: true, line1: lines[0], line2: lines[1] },
            });
            console.log(`[GATE] idle LCD ${device.id}/${direction}: ${result.status} (${result.message ?? ""})`);
            if (result.status === "ACCEPTED") {
                idleSent.set(key, signature);
                accepted = true;
            } else idleSent.delete(key);
        }
    }
    return accepted;
}

export async function handleGateDetection(input: DetectorWireEvent): Promise<void> {
    const wire = detectorWireSchema.parse(input);
    if (!isLive(wire)) return;
    const direction: Direction = wire.camera === "entry" ? "ENTRY" : "EXIT";
    const [camera] = await db
        .select()
        .from(cameras)
        .where(
            and(
                eq(cameras.isActive, true),
                sql`${cameras.providerCameraId} IN (${`camera-${wire.camera}`}, ${`seed-camera-${wire.camera}`})`,
            ),
        )
        .limit(1);
    if (!camera?.gateId) return;
    const [gate] = await db.select().from(gates).where(eq(gates.id, camera.gateId));
    if (!gate?.isActive || (gate.type !== direction && gate.type !== "BOTH")) return;
    const key = keyOf(gate.id, direction),
        previous = current.get(key);
    if (previous && Date.parse(wire.timestamp) < Date.parse(previous.wire.timestamp)) return;
    if (
        previous &&
        normalizePlate(previous.wire.plate) === normalizePlate(wire.plate) &&
        (previous.busy || Date.parse(wire.timestamp) - Date.parse(previous.wire.timestamp) < DETECTION_MAX_AGE_MS)
    ) {
        previous.wire = wire;
        return;
    }
    if (previous?.busy) return;
    const context: GateContext = {
        wire,
        busy: false,
        state: {
            gateId: gate.id,
            direction,
            plate: wire.plate,
            member: false,
            phase: "WAITING_CARD",
            message: `Xe biển số ${wire.plate}, xin vui lòng quẹt thẻ`,
            freeSlots: 0,
            full: false,
            occurredAt: wire.timestamp,
        },
    };
    current.set(key, context);
    const free = await freeSlots(gate.lotId);
    if (current.get(key) !== context || context.state.phase !== "WAITING_CARD") return;
    context.state.freeSlots = free;
    context.state.full = free === 0;
    if (direction === "ENTRY" && free === 0) {
        context.state.phase = "ERROR";
        context.state.message = "Xin lỗi, hiện nhà xe đã đầy";
        await sendLcdMessage(db, undefined, gate.id, "XIN LOI", "NHA XE DA DAY", direction);
        return;
    }
    await sendLcdMessage(db, undefined, gate.id, wire.plate, "MOI QUET THE", direction);
}

async function executeGateScan(context: GateContext, input: HandleRfidScanInput) {
    if (context.busy) throw new TRPCError({ code: "CONFLICT", message: "Cổng đang xử lý xe trước" });
    const previous = context.state;
    context.busy = true;
    context.state = { ...previous, phase: "PROCESSING", message: "Đang kiểm tra thẻ và biển số", payment: undefined };
    try {
        const result = await handleRfidScan(input);
        let payment: GateWorkflow["payment"];
        if (result.awaitingPayment && result.feeVnd !== null) {
            const paymentCode = formatSepayTransferMemo(`PBL4EXIT${randomBytes(3).toString("hex").toUpperCase()}`);
            const createdAt = new Date().toISOString();
            const sepayActive = isSepayConfigured() && config.sepayBankCode && config.sepayAccountNumber;
            payment = {
                sessionId: result.sessionId,
                feeVnd: result.feeVnd,
                paymentCode,
                createdAt,
                ...(sepayActive
                    ? {
                          qrUrl: buildSepayQrUrl({
                              bankCode: config.sepayBankCode!,
                              accountNumber: config.sepayAccountNumber!,
                              amountVnd: result.feeVnd,
                              description: paymentCode,
                          }),
                          bankCode: config.sepayBankCode,
                          accountNumber: config.sepayAccountNumber,
                          accountName: config.sepayAccountName,
                      }
                    : {}),
            };
        }
        context.pending = payment
            ? { uid: input.uid, deviceId: input.deviceId, eventId: input.detection.eventId }
            : undefined;
        context.state = {
            ...previous,
            member: result.member,
            phase: payment ? "AWAITING_PAYMENT" : "SUCCESS",
            payment,
            message: result.message,
        };
        return result;
    } catch (error) {
        const message = error instanceof Error ? error.message : "Lỗi xử lý cổng";
        // Keep a valid quotation actionable if a rescan or the barrier command fails.
        context.state = previous.payment ? previous : { ...previous, phase: "ERROR", message };
        if (!previous.payment)
            publishRfidProcess({
                gateId: input.gateId,
                direction: input.direction,
                uid: input.uid,
                member: false,
                plate: input.detection.plate,
                feeVnd: null,
                accepted: false,
                message,
                occurredAt: new Date().toISOString(),
            });
        await sendLcdMessage(
            db,
            input.deviceId,
            input.gateId,
            "KHONG THE MO CONG",
            "KIEM TRA MAN HINH",
            input.direction,
        );
        throw error;
    } finally {
        context.busy = false;
    }
}

export async function handleGateRfid(
    input: Omit<HandleRfidScanInput, "detection" | "confirmation" | "gateId"> & { gateId?: string; scannedAt?: number },
) {
    const { scannedAt = Date.now(), ...scan } = input;
    const database = scan.dbClient ?? db;
    const [device] = scan.deviceId
        ? await database
              .select()
              .from(devices)
              .where(and(eq(devices.id, scan.deviceId), eq(devices.isActive, true)))
              .limit(1)
        : [];
    if (input.deviceId && !device) throw new TRPCError({ code: "FORBIDDEN", message: "Thiết bị không hoạt động" });
    const matches = [...current.values()].filter(
        ({ state, wire }) =>
            isLive(wire) &&
            scannedAt + 250 >= Date.parse(state.occurredAt) &&
            state.direction === scan.direction &&
            (!scan.gateId || state.gateId === scan.gateId) &&
            (!device?.gateId || state.gateId === device.gateId),
    );
    if (matches.length !== 1)
        throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message: "Cần nhận diện đúng một biển số ở làn của đầu đọc trước khi quẹt thẻ",
        });
    const match = matches[0]!;
    return executeGateScan(match, { ...scan, gateId: match.state.gateId, detection: match.wire });
}

export async function confirmExitPayment(input: { gateId: string; sessionId: string; feeVnd: number; userId: string }) {
    const context = current.get(keyOf(input.gateId, "EXIT"));
    const payment = context?.state.payment;
    const pending = context?.pending;
    if (
        !context ||
        !pending ||
        !isLive(context.wire) ||
        payment?.sessionId !== input.sessionId ||
        payment.feeVnd !== input.feeVnd
    )
        throw new TRPCError({ code: "CONFLICT", message: "Phiên chờ thanh toán đã thay đổi; vui lòng quẹt lại thẻ" });
    return executeGateScan(context, {
        direction: "EXIT",
        gateId: input.gateId,
        uid: pending.uid,
        deviceId: pending.deviceId,
        userId: input.userId,
        detection: context.wire,
        confirmation: { sessionId: input.sessionId, feeVnd: input.feeVnd, eventId: pending.eventId },
    });
}

export function listAwaitingExitPayments(): AwaitingExitPayment[] {
    const awaiting: AwaitingExitPayment[] = [];
    for (const context of current.values()) {
        if (context.busy || context.state.direction !== "EXIT" || !isPaymentHeld(context.state)) continue;
        const payment = context.state.payment;
        if (!payment?.paymentCode || !payment.createdAt) continue;
        awaiting.push({
            gateId: context.state.gateId,
            sessionId: payment.sessionId,
            feeVnd: payment.feeVnd,
            paymentCode: payment.paymentCode,
            createdAtMs: Date.parse(payment.createdAt),
        });
    }
    return awaiting;
}

export async function confirmExitPaymentFromSepay(input: {
    gateId: string;
    sessionId: string;
    feeVnd: number;
    providerRef: string;
}) {
    const context = current.get(keyOf(input.gateId, "EXIT"));
    const payment = context?.state.payment;
    const pending = context?.pending;
    if (
        !context ||
        !pending ||
        context.busy ||
        !isPaymentHeld(context.state) ||
        payment?.sessionId !== input.sessionId ||
        payment.feeVnd !== input.feeVnd
    )
        throw new TRPCError({ code: "CONFLICT", message: "Phiên chờ thanh toán đã thay đổi hoặc hết hạn" });
    return executeGateScan(context, {
        direction: "EXIT",
        gateId: input.gateId,
        uid: pending.uid,
        deviceId: pending.deviceId,
        detection: context.wire,
        confirmation: {
            sessionId: input.sessionId,
            feeVnd: input.feeVnd,
            eventId: pending.eventId,
            method: "TRANSFER",
            providerRef: input.providerRef,
            automatic: true,
        },
    });
}

export function startGateDisplays(): () => void {
    let busy = false;
    const tick = () => {
        if (busy) return;
        busy = true;
        void refreshIdleDisplays()
            .catch((error) => console.error("[GATE] idle display failed:", error))
            .finally(() => {
                busy = false;
            });
    };
    tick();
    const timer = setInterval(tick, 2000);
    return () => clearInterval(timer);
}
