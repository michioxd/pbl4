import { and, desc, eq, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { db, type DB } from "../../db/client.ts";
import {
    auditLogs,
    cameras,
    devices,
    gates,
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
import { deviceGateway } from "../../integrations/devices/gateway.ts";
import type { DetectorWireEvent } from "../../integrations/ai/detector-ws.ts";
import { calculateFeeVnd, type PricingSnapshot } from "./pricing.ts";
import { publishRfidProcess } from "./rfid-events.ts";
import { chargeSessionFromWallet } from "../customer/wallet.ts";

export const normalizePlate = (plate: string) => plate.toUpperCase().replace(/[^\p{L}\p{N}]/gu, "");
export const validVietnamesePlate = (plate: string) => /^[1-9]\d[A-Z]{1,2}\d{4,5}$/.test(normalizePlate(plate));

interface NormalizedBox {
    x: number;
    y: number;
    width: number;
    height: number;
    coordinateSpace: "normalized";
}

export const normalizeDetectorBox = (event: {
    bbox: { x1: number; y1: number; x2: number; y2: number };
    frame: { width: number; height: number };
}): NormalizedBox => ({
    x: event.bbox.x1 / event.frame.width,
    y: event.bbox.y1 / event.frame.height,
    width: (event.bbox.x2 - event.bbox.x1) / event.frame.width,
    height: (event.bbox.y2 - event.bbox.y1) / event.frame.height,
    coordinateSpace: "normalized" as const,
});

const snapshotOf = (rule: typeof pricingRules.$inferSelect): PricingSnapshot => ({
    baseFeeVnd: rule.baseFeeVnd,
    baseMinutes: rule.baseMinutes,
    additionalFeeVnd: rule.additionalFeeVnd,
    additionalMinutes: rule.additionalMinutes,
    maxDailyFeeVnd: rule.maxDailyFeeVnd,
});

const snapshotDataUrl = (snapshot: { mimeType: string; base64: string } | null): string | null =>
    snapshot ? `data:${snapshot.mimeType};base64,${snapshot.base64}` : null;

const cropSnapshotOf = (crop?: string | null): { mimeType: "image/jpeg"; base64: string } | null =>
    crop ? { mimeType: "image/jpeg", base64: crop } : null;

// A controller is assigned to this gate, or unassigned and shared by both lanes.
function resolveDevice(
    devList: { id: string; gateId: string | null; capabilities: string[] }[],
    deviceId: string | undefined,
    gateId: string,
    capability: string,
): { id: string; gateId: string | null; capabilities: string[] } | undefined {
    const capable = devList.filter((d) => (d.gateId === gateId || !d.gateId) && d.capabilities.includes(capability));
    const onlineIds = new Set(deviceGateway.listOnlineDeviceIds());
    const isOnline = (d: { id: string }) => onlineIds.has(d.id);
    const byId = deviceId ? capable.find((d) => d.id === deviceId) : undefined;
    return (
        byId ??
        capable.find((d) => d.gateId === gateId && isOnline(d)) ??
        capable.find((d) => isOnline(d)) ??
        capable.find((d) => d.gateId === gateId) ??
        capable[0]
    );
}

export async function sendLcdMessage(
    dbClient: DB,
    deviceId: string | undefined,
    gateId: string,
    line1: string,
    line2: string,
    direction?: "ENTRY" | "EXIT",
    idle = false,
): Promise<void> {
    const devList = await dbClient.select().from(devices).where(eq(devices.isActive, true));
    const target = resolveDevice(devList, deviceId, gateId, "display.show_message");
    if (!target) {
        console.warn("[RFID] No LCD display found to show message");
        return;
    }
    console.log(`[RFID] Sending LCD message to ${target.id}: "${line1}" / "${line2}"`);
    await deviceGateway
        .requestCommand({
            deviceId: target.id,
            capability: "display.show_message",
            payload: {
                line1: line1.slice(0, 16),
                line2: line2.slice(0, 16),
                durationMs: 5000,
                barrier: direction,
                idle,
            },
            timeoutMs: 5000,
        })
        .catch((err) => console.warn(`[RFID] LCD command error:`, err instanceof Error ? err.message : err));
}

export async function openBarrier(
    dbClient: DB,
    deviceId: string | undefined,
    gateId: string,
    direction: "ENTRY" | "EXIT",
    idempotencyKey: string,
): Promise<void> {
    const devList = await dbClient.select().from(devices).where(eq(devices.isActive, true));
    const target = resolveDevice(devList, deviceId, gateId, "barrier.open");
    if (!target) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Chưa cấu hình barrier ${direction}` });
    }
    console.log(`[RFID] Opening barrier on ${target.id} (${direction})`);
    const result = await deviceGateway.requestCommand({
        deviceId: target.id,
        capability: "barrier.open",
        payload: { barrier: direction },
        idempotencyKey,
        timeoutMs: 30000,
    });
    if (result.status !== "ACCEPTED") {
        throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message: `Barrier không mở: ${result.message ?? result.status}`,
        });
    }
    await scheduleBarrierClose(dbClient, target.id, gateId, direction);
}

const autoCloseTimer = new Map<string, NodeJS.Timeout>();
async function scheduleBarrierClose(
    dbClient: DB,
    deviceId: string,
    gateId: string,
    direction: "ENTRY" | "EXIT",
): Promise<void> {
    const [row] = await dbClient.select().from(systemSettings).where(eq(systemSettings.key, "preferences")).limit(1);
    const value = row?.value as
        { entryBarrierAutoCloseSeconds?: number | null; exitBarrierAutoCloseSeconds?: number | null } | undefined;
    const seconds =
        (direction === "ENTRY" ? value?.entryBarrierAutoCloseSeconds : value?.exitBarrierAutoCloseSeconds) ?? 5;
    const key = `${deviceId}:${direction}`;
    const existing = autoCloseTimer.get(key);
    if (existing) clearTimeout(existing);
    autoCloseTimer.delete(key);
    if (seconds === 0) return; // Only an explicit 0 disables auto-close.

    console.log(`[RFID] Scheduled auto-close ${direction} on ${deviceId} (gate ${gateId}) in ${seconds}s`);
    const timer = setTimeout(() => {
        autoCloseTimer.delete(key);
        console.log(`[RFID] Auto-closing barrier ${direction} on ${deviceId} after ${seconds}s`);
        void deviceGateway
            .requestCommand({
                deviceId,
                capability: "barrier.close",
                payload: { barrier: direction },
                timeoutMs: 30000,
            })
            .then((res) => {
                if (res.status !== "ACCEPTED")
                    console.warn(`[RFID] Barrier auto-close failed: ${res.message ?? res.status}`);
            })
            .catch((err) => console.warn(`[RFID] Barrier auto-close error:`, err instanceof Error ? err.message : err));
    }, seconds * 1000);
    autoCloseTimer.set(key, timer);
}

export interface HandleRfidScanInput {
    uid: string;
    direction: "ENTRY" | "EXIT";
    deviceId?: string;
    gateId: string;
    dbClient?: DB;
    userId?: string;
    detection: DetectorWireEvent;
    confirmation?: {
        sessionId: string;
        feeVnd: number;
        eventId: string;
        method?: "CASH" | "TRANSFER";
        providerRef?: string;
        automatic?: boolean;
    };
}

export interface HandleRfidScanResult {
    sessionId: string;
    direction: "ENTRY" | "EXIT";
    member: boolean;
    plate: string;
    entryPlate?: string | null;
    feeVnd: number | null;
    durationMinutes?: number | null;
    message: string;
    awaitingPayment?: boolean;
}

async function processExit({
    input,
    gate,
    uid,
    member,
    snapshotUrl,
    displayBox,
}: {
    input: HandleRfidScanInput & { dbClient: DB };
    gate: typeof gates.$inferSelect;
    uid: string;
    member: boolean;
    snapshotUrl: string | null;
    displayBox: NormalizedBox | null;
}): Promise<HandleRfidScanResult> {
    const { dbClient, detection, deviceId, confirmation, userId } = input;
    const { plate } = detection;
    const [session] = await dbClient
        .select()
        .from(parkingSessions)
        .where(
            and(
                eq(parkingSessions.lotId, gate.lotId),
                eq(parkingSessions.notes, `RFID:${uid}`),
                sql`${parkingSessions.status} NOT IN ('COMPLETED','CANCELLED')`,
            ),
        )
        .limit(1)
        .for("update");
    if (!session) throw new TRPCError({ code: "NOT_FOUND", message: "Không tìm thấy phiên đỗ với thẻ này" });
    if (normalizePlate(session.licensePlate) !== normalizePlate(plate))
        throw new TRPCError({
            code: "BAD_REQUEST",
            message: `Biển số xe không khớp với lúc vào (${session.licensePlate})`,
        });

    const snapshot = session.pricingSnapshot as PricingSnapshot | null;
    if (!snapshot) throw new TRPCError({ code: "BAD_REQUEST", message: "Phiên đỗ xe không có bảng giá" });
    const exitTime = session.exitTime ?? new Date();
    const durationMinutes = Math.max(0, Math.ceil((exitTime.getTime() - session.entryTime.getTime()) / 60000));
    // Legacy free-member sessions initialized finalFeeVnd=0 at entry; only freeze a quote from exit.
    const feeVnd =
        session.exitTime && session.finalFeeVnd !== null
            ? session.finalFeeVnd
            : calculateFeeVnd(snapshot, durationMinutes);
    const formattedFee = `${feeVnd.toLocaleString("vi-VN")} VND`;
    const [paid] = await dbClient
        .select()
        .from(payments)
        .where(and(eq(payments.sessionId, session.id), eq(payments.status, "PAID")))
        .limit(1);
    let exitDetectionId = session.exitDetectionId;
    let barrierKey = detection.eventId;
    if (confirmation) {
        const [quoted] = exitDetectionId
            ? await dbClient.select().from(plateDetections).where(eq(plateDetections.id, exitDetectionId)).limit(1)
            : [];
        if (
            session.id !== confirmation.sessionId ||
            session.exitGateId !== gate.id ||
            !["AWAITING_PAYMENT", "PAID"].includes(session.status) ||
            session.finalFeeVnd !== confirmation.feeVnd ||
            !quoted ||
            quoted.externalEventId !== confirmation.eventId ||
            normalizePlate(quoted.plateNumber ?? "") !== normalizePlate(plate)
        )
            throw new TRPCError({
                code: "CONFLICT",
                message: "Phiên chờ thanh toán đã thay đổi; vui lòng quẹt lại thẻ",
            });
        barrierKey = confirmation.eventId;
        if (!paid) {
            const values = {
                amountVnd: feeVnd,
                status: "PAID" as const,
                method: confirmation.method ?? ("CASH" as const),
                providerRef: confirmation.providerRef ?? null,
                processedBy: userId ?? null,
                processedAt: new Date(),
            };
            const [pending] = await dbClient
                .select({ id: payments.id })
                .from(payments)
                .where(and(eq(payments.sessionId, session.id), eq(payments.status, "PENDING")))
                .limit(1);
            if (pending)
                await dbClient
                    .update(payments)
                    .set(values)
                    .where(eq(payments.id, pending.id));
            else
                await dbClient
                    .insert(payments)
                    .values({ ...values, sessionId: session.id, idempotencyKey: `exit:${session.id}` });
        }
    } else {
        const [camera] = await dbClient
            .select({ id: cameras.id })
            .from(cameras)
            .where(and(eq(cameras.gateId, gate.id), eq(cameras.isActive, true)))
            .limit(1);
        const [evidence] = await dbClient
            .insert(plateDetections)
            .values({
                externalEventId: detection.eventId,
                cameraId: camera?.id,
                gateId: gate.id,
                plateNumber: plate,
                confidence: String(detection.confidence ?? 0),
                boundingBox: displayBox,
                snapshotUrl,
                capturedAt: new Date(detection.timestamp),
            })
            .onConflictDoUpdate({
                target: plateDetections.externalEventId,
                set: { plateNumber: plate, snapshotUrl, boundingBox: displayBox },
            })
            .returning({ id: plateDetections.id });
        exitDetectionId = evidence!.id;
    }

    const actor = confirmation?.automatic
        ? { id: null, username: "system-sepay" }
        : { id: userId ?? null, username: userId ? "operator" : "system-rfid" };
    const charge =
        !confirmation && member && !paid ? await chargeSessionFromWallet(dbClient, session, feeVnd, actor) : null;
    const awaitingPayment = !confirmation && (!member || (!paid && charge?.outcome !== "PAID"));
    const message = awaitingPayment
        ? charge?.outcome === "INSUFFICIENT"
            ? `Số dư ví không đủ (${charge.balanceVnd.toLocaleString("vi-VN")} VND). Thu ${formattedFee} và xác nhận thanh toán.`
            : `${member ? "Thành viên chưa có ví" : "Khách vãng lai"}. Thu ${formattedFee} và xác nhận thanh toán.`
        : charge?.outcome === "PAID"
          ? `Đã trừ ví ${formattedFee}. Mời xe ra.`
          : confirmation?.automatic
            ? `Đã nhận chuyển khoản ${formattedFee}. Mời xe ra.`
            : `Đã xác nhận thanh toán ${formattedFee}. Mời xe ra.`;

    if (!awaitingPayment) await openBarrier(dbClient, deviceId, gate.id, "EXIT", barrierKey);
    await dbClient
        .update(parkingSessions)
        .set({
            exitTime,
            exitGateId: gate.id,
            exitDetectionId,
            calculatedFeeVnd: feeVnd,
            finalFeeVnd: feeVnd,
            status: awaitingPayment ? "AWAITING_PAYMENT" : "COMPLETED",
            updatedAt: new Date(),
        })
        .where(eq(parkingSessions.id, session.id));
    if (!awaitingPayment) {
        if (session.spaceId)
            await dbClient
                .update(parkingSpaces)
                .set({ status: "AVAILABLE", updatedAt: new Date() })
                .where(eq(parkingSpaces.id, session.spaceId));
        await dbClient.insert(auditLogs).values({
            actorId: actor.id,
            actorUsername: actor.username,
            action: "SESSION_COMPLETED",
            resourceType: "parking_session",
            resourceId: session.id,
            reason: `RFID Exit (${formattedFee}): ${
                confirmation
                    ? confirmation.automatic
                        ? `SePay QR (${confirmation.providerRef ?? "transfer"})`
                        : "operator confirmation"
                    : "wallet"
            }`,
        });
    }

    const [entry] = session.entryDetectionId
        ? await dbClient.select().from(plateDetections).where(eq(plateDetections.id, session.entryDetectionId)).limit(1)
        : [];
    await sendLcdMessage(
        dbClient,
        deviceId,
        gate.id,
        charge?.outcome === "INSUFFICIENT" ? "SO DU KHONG DU" : formattedFee,
        awaitingPayment ? "CHO XAC NHAN" : "MOI XE RA",
        "EXIT",
    );
    const result = {
        sessionId: session.id,
        direction: "EXIT" as const,
        member,
        plate,
        entryPlate: session.licensePlate,
        feeVnd,
        durationMinutes,
        message,
        awaitingPayment,
    };
    publishRfidProcess({
        ...result,
        gateId: gate.id,
        uid,
        accepted: !awaitingPayment,
        occurredAt: new Date().toISOString(),
        snapshotUrl,
        boundingBox: displayBox,
        entrySnapshotUrl: entry?.snapshotUrl ?? null,
        entryBoundingBox: entry?.boundingBox ?? null,
    });
    return result;
}

export async function handleRfidScan(input: HandleRfidScanInput): Promise<HandleRfidScanResult> {
    return (input.dbClient ?? db).transaction(async (tx) => {
        // Serialize admission/card reuse and capacity checks across API instances.
        await tx.execute(sql`SELECT pg_advisory_xact_lock(724104)`);
        return processRfidScan({ ...input, dbClient: tx as unknown as DB });
    });
}

async function processRfidScan(input: HandleRfidScanInput): Promise<HandleRfidScanResult> {
    const dbClient = input.dbClient!;
    const upperUid = input.uid.trim().toUpperCase().replace(/:/g, "");
    if (!/^(?:[0-9A-F]{2}){2,32}$/.test(upperUid))
        throw new TRPCError({ code: "BAD_REQUEST", message: "Mã thẻ RFID không hợp lệ" });
    const { direction, detection: capture } = input;
    if (input.confirmation && (direction !== "EXIT" || (!input.userId && !input.confirmation.automatic)))
        throw new TRPCError({ code: "FORBIDDEN", message: "Chỉ nhân viên được xác nhận thu tiền" });
    if (
        capture.camera !== direction.toLowerCase() ||
        (!input.confirmation?.automatic && !(Math.abs(Date.now() - Date.parse(capture.timestamp)) < 5000))
    )
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Biển số nhận diện đã hết hạn hoặc sai cổng" });

    const [gate] = await dbClient.select().from(gates).where(eq(gates.id, input.gateId)).limit(1);
    if (!gate?.isActive || (gate.type !== direction && gate.type !== "BOTH"))
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Chưa cấu hình cổng kiểm soát" });
    const gateId = gate.id;
    const nowIso = new Date().toISOString();

    const [tag, duplicateTag] = await dbClient
        .select({ vehicle: vehicles, active: rfidTags.isActive })
        .from(rfidTags)
        .innerJoin(vehicles, eq(rfidTags.vehicleId, vehicles.id))
        .where(eq(sql`REPLACE(UPPER(${rfidTags.tagCode}), ':', '')`, upperUid))
        .limit(2);
    if (duplicateTag) throw new TRPCError({ code: "CONFLICT", message: "UID thẻ được đăng ký nhiều lần" });
    if (tag && (!tag.active || tag.vehicle.status !== "ACTIVE" || tag.vehicle.ownerRemovedAt))
        throw new TRPCError({ code: "FORBIDDEN", message: "Thẻ hoặc xe đăng ký không hoạt động" });
    const member = tag?.vehicle ?? null;

    const rawPlate = capture.plate;
    const normalizedPlate = normalizePlate(rawPlate);
    const snapshotUrl = snapshotDataUrl(cropSnapshotOf(capture.crop));
    const displayBox = capture.crop ? null : normalizeDetectorBox(capture);

    // 5. Validate Vietnamese Plate Format
    if (!validVietnamesePlate(normalizedPlate)) {
        console.warn(`[RFID] Invalid plate format: "${rawPlate}" (${normalizedPlate})`);
        await sendLcdMessage(dbClient, input.deviceId, gateId, "BIEN SO KHONG", "HOP LE", direction);
        publishRfidProcess({
            gateId,
            direction,
            uid: upperUid,
            member: Boolean(member),
            plate: rawPlate,
            entryPlate: member?.licensePlate ?? null,
            feeVnd: null,
            accepted: false,
            message: `Biển số xe "${rawPlate}" không đúng định dạng chuẩn Việt Nam`,
            occurredAt: nowIso,
        });
        throw new TRPCError({ code: "BAD_REQUEST", message: "Biển số xe không đúng định dạng Việt Nam" });
    }

    if (member && normalizedPlate !== member.normalizedPlate)
        throw new TRPCError({
            code: "BAD_REQUEST",
            message: `Biển số không khớp với thẻ thành viên (${member.licensePlate})`,
        });
    if (direction === "EXIT")
        return processExit({
            input: { ...input, dbClient },
            gate,
            uid: upperUid,
            member: !!member,
            snapshotUrl,
            displayBox,
        });

    {
        const [usedCard] = await dbClient
            .select({ id: parkingSessions.id })
            .from(parkingSessions)
            .where(
                and(
                    eq(parkingSessions.notes, `RFID:${upperUid}`),
                    sql`${parkingSessions.status} NOT IN ('COMPLETED','CANCELLED')`,
                ),
            )
            .limit(1);
        if (usedCard) {
            await sendLcdMessage(dbClient, input.deviceId, gateId, "THE DANG SU DUNG", "VUI LONG DOI THE", direction);
            throw new TRPCError({ code: "CONFLICT", message: "Thẻ đang gắn với xe trong bãi; vui lòng nhận thẻ khác" });
        }

        // A plate cannot acquire a second session by switching between a visitor and a member card.
        const activeWhere = eq(
            sql`regexp_replace(upper(${parkingSessions.licensePlate}), '[^A-Z0-9]', '', 'g')`,
            normalizedPlate,
        );
        const [alreadyParked] = await dbClient
            .select({ id: parkingSessions.id })
            .from(parkingSessions)
            .where(and(activeWhere, sql`${parkingSessions.status} NOT IN ('COMPLETED','CANCELLED')`))
            .limit(1);

        if (alreadyParked) {
            console.warn(`[RFID] Vehicle already in lot: ${rawPlate}`);
            await sendLcdMessage(dbClient, input.deviceId, gateId, "XE DANG TRONG BAI", "KHONG THE VAO", direction);
            publishRfidProcess({
                gateId,
                direction: "ENTRY",
                uid: upperUid,
                member: Boolean(member),
                plate: rawPlate,
                entryPlate: member?.licensePlate ?? rawPlate,
                feeVnd: null,
                accepted: false,
                message: "Xe đã có phiên đỗ đang hoạt động trong bãi",
                occurredAt: nowIso,
            });
            throw new TRPCError({ code: "CONFLICT", message: "Xe đã có phiên đỗ đang hoạt động trong bãi" });
        }

        // Check parking capacity
        const vehicleType = member?.vehicleType ?? "CAR";
        const [availableSpace] = await dbClient
            .select({ space: parkingSpaces })
            .from(parkingSpaces)
            .innerJoin(parkingZones, eq(parkingSpaces.zoneId, parkingZones.id))
            .where(
                and(
                    eq(parkingSpaces.status, "AVAILABLE"),
                    eq(parkingZones.lotId, gate.lotId),
                    eq(parkingSpaces.vehicleType, vehicleType),
                ),
            )
            .limit(1);

        if (!availableSpace) {
            console.warn(`[RFID] Parking lot full for ${vehicleType}`);
            await sendLcdMessage(dbClient, input.deviceId, gateId, "BAI DO DA DAY", "VUI LONG QUAY LAI", direction);
            publishRfidProcess({
                gateId,
                direction: "ENTRY",
                uid: upperUid,
                member: Boolean(member),
                plate: rawPlate,
                entryPlate: member?.licensePlate ?? rawPlate,
                feeVnd: null,
                accepted: false,
                message: "Bãi đỗ đã đầy, không còn vị trí trống",
                occurredAt: nowIso,
            });
            throw new TRPCError({ code: "CONFLICT", message: "Bãi đỗ đã đầy" });
        }

        // Look up pricing rule (free for member, rule for visitor)
        const [rule] = await dbClient
            .select()
            .from(pricingRules)
            .where(
                and(
                    eq(pricingRules.lotId, gate.lotId),
                    eq(pricingRules.vehicleType, vehicleType),
                    eq(pricingRules.isActive, true),
                ),
            )
            .orderBy(desc(pricingRules.updatedAt))
            .limit(1);

        if (!rule) {
            throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Chưa cấu hình bảng giá" });
        }

        // Create Entry Session in Transaction
        const sessionResult = await dbClient.transaction(async (tx) => {
            const [camera] = await tx
                .select({ id: cameras.id })
                .from(cameras)
                .where(and(eq(cameras.gateId, gateId), eq(cameras.isActive, true)))
                .limit(1);

            const [evidence] = await tx
                .insert(plateDetections)
                .values({
                    externalEventId: capture.eventId,
                    cameraId: camera?.id,
                    gateId,
                    plateNumber: rawPlate,
                    confidence: String(capture.confidence ?? 0),
                    boundingBox: displayBox,
                    snapshotUrl,
                    capturedAt: new Date(capture.timestamp),
                })
                .onConflictDoUpdate({
                    target: plateDetections.externalEventId,
                    set: { plateNumber: rawPlate, snapshotUrl, boundingBox: displayBox },
                })
                .returning({ id: plateDetections.id });
            const [session] = await tx
                .insert(parkingSessions)
                .values({
                    lotId: gate.lotId,
                    vehicleId: member?.id ?? null,
                    licensePlate: rawPlate,
                    vehicleType,
                    entryGateId: gateId,
                    spaceId: availableSpace.space.id,
                    entryDetectionId: evidence?.id,
                    pricingRuleId: rule.id,
                    pricingSnapshot: snapshotOf(rule),
                    calculatedFeeVnd: 0,
                    notes: `RFID:${upperUid}`,
                    createdBy: input.userId ?? null,
                })
                .returning({ id: parkingSessions.id });

            await tx
                .update(parkingSpaces)
                .set({ status: "OCCUPIED", updatedAt: new Date() })
                .where(eq(parkingSpaces.id, availableSpace.space.id));

            await tx.insert(auditLogs).values({
                actorId: input.userId ?? null,
                actorUsername: "system-rfid",
                action: "SESSION_ENTRY",
                resourceType: "parking_session",
                resourceId: session!.id,
                reason: `${rawPlate} / RFID:${upperUid}`,
            });
            return session;
        });

        // ESP32 Output
        await sendLcdMessage(dbClient, input.deviceId, gateId, rawPlate, "MOI XE VAO", direction);
        await openBarrier(dbClient, input.deviceId, gateId, "ENTRY", sessionResult!.id);

        const successMessage = member
            ? "Thành viên - Đã ghi nhận xe vào bãi"
            : "Khách vãng lai - Đã ghi nhận xe vào bãi";

        publishRfidProcess({
            gateId,
            direction: "ENTRY",
            uid: upperUid,
            member: Boolean(member),
            plate: rawPlate,
            entryPlate: rawPlate,
            feeVnd: null,
            accepted: true,
            message: successMessage,
            occurredAt: new Date().toISOString(),
            snapshotUrl,
            boundingBox: displayBox,
        });

        return {
            sessionId: sessionResult!.id,
            direction: "ENTRY",
            member: Boolean(member),
            plate: rawPlate,
            entryPlate: rawPlate,
            feeVnd: null,
            message: successMessage,
        };
    }
}
