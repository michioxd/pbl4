import { and, desc, eq, isNull, or, sql } from "drizzle-orm";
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
import { resolvePlateDetection, type ResolvedPlateEvidence } from "../../integrations/ai/provider.ts";
import { calculateFeeVnd, type PricingSnapshot } from "./pricing.ts";
import { publishRfidProcess } from "./rfid-events.ts";
import { chargeSessionFromWallet, customerOwnerOf } from "../customer/wallet.ts";

export const normalizePlate = (plate: string) => plate.toUpperCase().replace(/[^\p{L}\p{N}]/gu, "");
export const validVietnamesePlate = (plate: string) => /^[1-9]\d[A-Z]{1,2}\d{4,5}$/.test(normalizePlate(plate));

export const normalizeDetectorBox = (event: {
    bbox: { x1: number; y1: number; x2: number; y2: number };
    frame: { width: number; height: number };
}) => ({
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

// Resolve the device a capability command should target. Order of preference:
//   1. the explicit deviceId (when it has the capability),
//   2. an actually-online device (live MQTT snapshot) with the capability — gate match preferred,
//   3. any active device with the capability (last resort).
// This prevents commands from being sent to stale DB rows (e.g. the seed device) that
// never actually registered over MQTT, which caused 30s timeouts and dead barriers.
function resolveDevice(
    devList: { id: string; gateId: string | null; capabilities: string[] }[],
    deviceId: string | undefined,
    gateId: string,
    capability: string,
): { id: string; gateId: string | null; capabilities: string[] } | undefined {
    const capable = devList.filter((d) => d.capabilities.includes(capability));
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
            payload: { line1: line1.slice(0, 16), line2: line2.slice(0, 16), durationMs: 5000, barrier: direction, idle },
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
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Barrier không mở: ${result.message ?? result.status}` });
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
        | { entryBarrierAutoCloseSeconds?: number | null; exitBarrierAutoCloseSeconds?: number | null }
        | undefined;
    const seconds = (direction === "ENTRY" ? value?.entryBarrierAutoCloseSeconds : value?.exitBarrierAutoCloseSeconds) ?? 5;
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
    direction?: "ENTRY" | "EXIT";
    deviceId?: string;
    gateId?: string;
    dbClient?: DB;
    userId?: string;
    detection?: import("../../integrations/ai/detector-ws.ts").DetectorWireEvent;
    visitorButton?: boolean;
    confirmPayment?: boolean;
    expectedSessionId?: string;
    expectedFeeVnd?: number;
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

/**
 * Runs inside the scan transaction. A short wallet keeps the barrier closed and leaves the session
 * AWAITING_PAYMENT (returned, not thrown, so it is committed); the fee is fixed by that first attempt.
 * After a top-up or a counter payment, scanning again completes the exit.
 */
async function exitCustomerVehicle({
    dbClient,
    input,
    gateId,
    sessionId,
    capture,
    rawPlate,
    upperUid,
    member,
    snapshotUrl,
    displayBox,
}: {
    dbClient: DB;
    input: HandleRfidScanInput;
    gateId: string;
    sessionId: string;
    capture: ResolvedPlateEvidence["detection"];
    rawPlate: string;
    upperUid: string;
    member: boolean;
    snapshotUrl: string | null;
    displayBox: ReturnType<typeof normalizeDetectorBox> | null;
}): Promise<HandleRfidScanResult> {
    const [session] = await dbClient.select().from(parkingSessions).where(eq(parkingSessions.id, sessionId)).for("update");
    if (!session || session.status === "COMPLETED" || session.status === "CANCELLED")
        throw new TRPCError({ code: "CONFLICT", message: "Phiên đỗ xe đã kết thúc" });
    const [camera] = await dbClient
        .select({ id: cameras.id })
        .from(cameras)
        .where(and(eq(cameras.gateId, gateId), eq(cameras.isActive, true)))
        .limit(1);
    const [evidence] = await dbClient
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
        .onConflictDoUpdate({ target: plateDetections.externalEventId, set: { plateNumber: rawPlate, snapshotUrl, boundingBox: displayBox } })
        .returning({ id: plateDetections.id });

    const exitTime = session.exitTime ?? new Date();
    const durationMinutes = Math.max(0, Math.ceil((exitTime.getTime() - session.entryTime.getTime()) / 60000));
    const snapshot = session.pricingSnapshot as PricingSnapshot | null;
    if (!snapshot) throw new TRPCError({ code: "BAD_REQUEST", message: "Phiên đỗ xe không có bảng giá" });
    const feeVnd =
        session.exitTime && session.finalFeeVnd !== null ? session.finalFeeVnd : calculateFeeVnd(snapshot, durationMinutes);
    const formattedFee = `${feeVnd.toLocaleString("vi-VN")} VND`;
    const details = {
        exitTime,
        exitGateId: gateId,
        exitDetectionId: evidence?.id ?? session.exitDetectionId,
        calculatedFeeVnd: feeVnd,
        finalFeeVnd: feeVnd,
        updatedAt: new Date(),
    };
    const actor = { id: input.userId ?? null, username: input.userId ? "operator" : "system-rfid" };
    const report = {
        gateId,
        direction: "EXIT" as const,
        uid: upperUid,
        member,
        plate: rawPlate,
        entryPlate: session.licensePlate,
        feeVnd,
        durationMinutes,
        snapshotUrl,
        boundingBox: displayBox,
    };

    const charge = await chargeSessionFromWallet(dbClient, session, feeVnd, actor);
    if (charge.outcome !== "PAID") {
        await dbClient
            .update(parkingSessions)
            .set({ ...details, status: "AWAITING_PAYMENT" })
            .where(eq(parkingSessions.id, session.id));
        const message = `Khách đăng ký ${rawPlate}: số dư ví không đủ ${formattedFee}. Thu tại quầy (trang Phiên đỗ xe) hoặc chờ khách nạp ví, rồi quẹt lại thẻ.`;
        await sendLcdMessage(dbClient, input.deviceId, gateId, "SO DU KHONG DU", formattedFee, "EXIT");
        // No sessionId: the gate panel's "confirm visitor payment" button only serves ticket visitors.
        publishRfidProcess({ ...report, accepted: false, awaitingPayment: true, message, occurredAt: new Date().toISOString() });
        return { sessionId: session.id, direction: "EXIT", member, plate: rawPlate, entryPlate: session.licensePlate, feeVnd, durationMinutes, message, awaitingPayment: true };
    }

    // The barrier must open before the exit is committed; a failure rolls back the wallet charge too.
    await openBarrier(dbClient, input.deviceId, gateId, "EXIT", capture.eventId);
    await dbClient.update(parkingSessions).set({ ...details, status: "COMPLETED" }).where(eq(parkingSessions.id, session.id));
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
        reason: `RFID Customer Exit (${feeVnd} VND)`,
    });
    await sendLcdMessage(dbClient, input.deviceId, gateId, "DA TRU VI:", formattedFee, "EXIT");
    const message = `Khách đăng ký - Đã trừ ví ${formattedFee} (${durationMinutes} phút)`;
    publishRfidProcess({ ...report, accepted: true, message, occurredAt: new Date().toISOString() });
    return { sessionId: session.id, direction: "EXIT", member, plate: rawPlate, entryPlate: session.licensePlate, feeVnd, durationMinutes, message };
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
    const cleanUid = input.uid.trim();
    const upperUid = cleanUid.toUpperCase().replace(/:/g, "");
    if (!input.visitorButton && !/^[0-9A-F]{4,64}$/.test(upperUid))
        throw new TRPCError({ code: "BAD_REQUEST", message: "Mã thẻ RFID không hợp lệ" });
    console.log(`[RFID] handleRfidScan starting: UID=${cleanUid}, direction=${input.direction ?? "auto"}, deviceId=${input.deviceId ?? "N/A"}`);

    // 1. Look up RFID tag in DB (to determine if member)
    const [tag] = input.visitorButton ? [] : await dbClient
        .select({ vehicle: vehicles })
        .from(rfidTags)
        .innerJoin(vehicles, eq(rfidTags.vehicleId, vehicles.id))
        .where(
            and(
                or(
                    eq(rfidTags.tagCode, cleanUid),
                    eq(rfidTags.tagCode, upperUid),
                    eq(sql`REPLACE(UPPER(${rfidTags.tagCode}), ':', '')`, upperUid.replace(/:/g, "")),
                ),
                eq(rfidTags.isActive, true),
            ),
        )
        .limit(1);

    const member = tag?.vehicle.status === "ACTIVE" ? tag.vehicle : null;

    // 2. Resolve direction if not specified
    let direction = input.direction;
    if (!direction) {
        // If member or visitor has an active session, default to EXIT; otherwise ENTRY
        const activeWhere = member
            ? eq(parkingSessions.vehicleId, member.id)
            : eq(parkingSessions.notes, `RFID:${upperUid}`);
        const [activeSession] = await dbClient
            .select({ id: parkingSessions.id })
            .from(parkingSessions)
            .where(and(activeWhere, sql`${parkingSessions.status} NOT IN ('COMPLETED','CANCELLED')`))
            .limit(1);
        direction = activeSession ? "EXIT" : "ENTRY";
    }

    // 3. Resolve Gate
    let gate;
    if (input.gateId) {
        [gate] = await dbClient.select().from(gates).where(eq(gates.id, input.gateId)).limit(1);
    }
    if (!gate) {
        [gate] = await dbClient
            .select()
            .from(gates)
            .where(and(eq(gates.isActive, true), or(eq(gates.type, direction), eq(gates.type, "BOTH"))))
            .limit(1);
    }
    if (!gate || !gate.isActive || (gate.type !== direction && gate.type !== "BOTH")) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Chưa cấu hình cổng kiểm soát" });
    }

    const gateId = gate.id;
    const nowIso = new Date().toISOString();

    // 4. Capture & Detect Plate from Camera
    let evidence: ResolvedPlateEvidence;
    try {
        evidence = input.detection
            ? { detection: input.detection, snapshot: cropSnapshotOf(input.detection.crop), snapshotIsCrop: true }
            : await resolvePlateDetection(direction === "ENTRY" ? "entry" : "exit");
        const detected = evidence.detection;
        if (detected.camera !== direction.toLowerCase() || Math.abs(Date.now() - Date.parse(detected.timestamp)) > 5000)
            throw new Error("Biển số nhận diện đã hết hạn hoặc sai cổng");
    } catch (err) {
        const errorMsg = (err as Error).message ?? "Không nhận diện được biển số trước camera";
        console.warn(`[RFID] Plate detection failed: ${errorMsg}`);
        await sendLcdMessage(dbClient, input.deviceId, gateId, "BIEN SO KHONG", "HOP LE", direction);
        publishRfidProcess({
            gateId,
            direction,
            uid: upperUid,
            member: Boolean(member),
            plate: null,
            entryPlate: member?.licensePlate ?? null,
            feeVnd: null,
            accepted: false,
            message: errorMsg,
            occurredAt: nowIso,
        });
        throw new TRPCError({ code: "BAD_REQUEST", message: errorMsg });
    }

    const capture = evidence.detection;
    const rawPlate = capture.plate;
    const normalizedPlate = normalizePlate(rawPlate);
    const snapshotUrl = snapshotDataUrl(evidence.snapshot);
    // When the snapshot is already a server-side plate crop, there is no full-frame bbox
    // to apply on the client; render the crop as-is (contain) instead of double-cropping.
    const displayBox = evidence.snapshotIsCrop ? null : normalizeDetectorBox(capture);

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

    const [registeredVehicle] = await dbClient.select().from(vehicles)
        .where(and(eq(vehicles.normalizedPlate, normalizedPlate), isNull(vehicles.ownerRemovedAt))).limit(1);
    // A customer's self-registered vehicle without its own tag may use any card not bound to another vehicle;
    // once the vehicle has a tag, that tag is required like any other registered vehicle.
    const [registeredTag] = registeredVehicle
        ? await dbClient.select({ id: rfidTags.id }).from(rfidTags).where(eq(rfidTags.vehicleId, registeredVehicle.id)).limit(1)
        : [];
    const customerVehicle =
        registeredVehicle && !member && !tag && !input.visitorButton && !registeredTag &&
        registeredVehicle.status === "ACTIVE" && (await customerOwnerOf(dbClient, registeredVehicle.id))
            ? registeredVehicle
            : null;
    if (registeredVehicle && !customerVehicle && (!member || member.id !== registeredVehicle.id)) {
        await sendLcdMessage(dbClient, input.deviceId, gateId, "THE KHONG KHOP", "VUI LONG DOI THE", direction);
        throw new TRPCError({ code: "BAD_REQUEST", message: "Xe đã đăng ký: vui lòng quẹt đúng thẻ của xe" });
    }
    if (tag && !member)
        throw new TRPCError({ code: "FORBIDDEN", message: "Thẻ gắn với xe không hoạt động" });
    if (input.visitorButton && !input.direction)
        throw new TRPCError({ code: "BAD_REQUEST", message: "Nút khách phải xác định hướng vào/ra" });

    // 6. Branch on Direction: ENTRY or EXIT
    if (direction === "ENTRY") {
        const [usedCard] = input.visitorButton ? [] : await dbClient.select({ id: parkingSessions.id }).from(parkingSessions)
            .where(and(eq(parkingSessions.notes, `RFID:${upperUid}`), sql`${parkingSessions.status} NOT IN ('COMPLETED','CANCELLED')`)).limit(1);
        if (usedCard) {
            await sendLcdMessage(dbClient, input.deviceId, gateId, "THE DANG SU DUNG", "VUI LONG DOI THE", direction);
            throw new TRPCError({ code: "CONFLICT", message: "Thẻ đang gắn với xe trong bãi; vui lòng nhận thẻ khác" });
        }
        // Case: Member entering
        if (member) {
            if (normalizedPlate !== member.normalizedPlate) {
                console.warn(`[RFID] Member plate mismatch: detected="${rawPlate}", expected="${member.licensePlate}"`);
                await sendLcdMessage(dbClient, input.deviceId, gateId, "BIEN SO KHONG", "KHOP VOI THE", direction);
                publishRfidProcess({
                    gateId,
                    direction: "ENTRY",
                    uid: upperUid,
                    member: true,
                    plate: rawPlate,
                    entryPlate: member.licensePlate,
                    feeVnd: null,
                    accepted: false,
                    message: `Biển số "${rawPlate}" không khớp với thẻ thành viên (${member.licensePlate})`,
                    occurredAt: nowIso,
                });
                throw new TRPCError({ code: "BAD_REQUEST", message: `Biển số không khớp với thẻ thành viên (${member.licensePlate})` });
            }
        }

        // Check if vehicle already has an active session
        const activeWhere = member
            ? eq(parkingSessions.vehicleId, member.id)
            : eq(sql`regexp_replace(upper(${parkingSessions.licensePlate}), '[^A-Z0-9]', '', 'g')`, normalizedPlate);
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
        const entryVehicle = member ?? customerVehicle;
        const entryOwner = await customerOwnerOf(dbClient, entryVehicle?.id ?? null);
        const vehicleType = entryVehicle?.vehicleType ?? "CAR";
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
                .onConflictDoUpdate({ target: plateDetections.externalEventId, set: { plateNumber: rawPlate, snapshotUrl, boundingBox: displayBox } })
                .returning({ id: plateDetections.id });

            const [session] = await tx
                .insert(parkingSessions)
                .values({
                    lotId: gate.lotId,
                    vehicleId: entryVehicle?.id ?? null,
                    licensePlate: rawPlate,
                    vehicleType,
                    entryGateId: gateId,
                    spaceId: availableSpace.space.id,
                    entryDetectionId: evidence?.id,
                    pricingRuleId: rule.id,
                    pricingSnapshot: snapshotOf(rule),
                    calculatedFeeVnd: 0,
                    finalFeeVnd: member && !entryOwner ? 0 : null,
                    notes: input.visitorButton ? "VISITOR_BUTTON" : `RFID:${upperUid}`,
                    createdBy: input.userId ?? null,
                })
                .returning({ id: parkingSessions.id });

            await tx
                .update(parkingSpaces)
                .set({ status: "OCCUPIED", updatedAt: new Date() })
                .where(eq(parkingSpaces.id, availableSpace.space.id));

            await tx.insert(auditLogs).values({
                actorId: input.userId ?? null, actorUsername: "system-rfid", action: "SESSION_ENTRY",
                resourceType: "parking_session", resourceId: session!.id,
                reason: `${rawPlate} / RFID:${upperUid}`,
            });
            return session;
        });

        // ESP32 Output
        await sendLcdMessage(
            dbClient,
            input.deviceId,
            gateId,
            rawPlate,
            "MOI XE VAO",
            direction,
        );
        await openBarrier(dbClient, input.deviceId, gateId, "ENTRY", sessionResult!.id);

        const successMessage = entryOwner
            ? "Khách đăng ký - Đã ghi nhận xe vào bãi (phí trừ vào ví khi ra)"
            : member
              ? "Thành viên - Đã xác nhận xe vào (Miễn phí)"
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
    } else {
        // EXIT WORKFLOW
        // 1. If Member: verify plate matches member registered plate
        if (member && normalizedPlate !== member.normalizedPlate) {
            console.warn(`[RFID] Member exit plate mismatch: detected="${rawPlate}", expected="${member.licensePlate}"`);
            await sendLcdMessage(dbClient, input.deviceId, gateId, "BIEN SO KHONG", "KHOP VOI THE", direction);
            publishRfidProcess({
                gateId,
                direction: "EXIT",
                uid: upperUid,
                member: true,
                plate: rawPlate,
                entryPlate: member.licensePlate,
                feeVnd: null,
                accepted: false,
                message: `Biển số lúc ra "${rawPlate}" không khớp với thẻ thành viên (${member.licensePlate})`,
                occurredAt: nowIso,
            });
            throw new TRPCError({ code: "BAD_REQUEST", message: `Biển số lúc ra không khớp với thẻ thành viên (${member.licensePlate})` });
        }

        // 2. Find active session
        let activeSession;
        if (member) {
            [activeSession] = await dbClient
                .select()
                .from(parkingSessions)
                .where(and(eq(parkingSessions.vehicleId, member.id), sql`${parkingSessions.status} NOT IN ('COMPLETED','CANCELLED')`))
                .limit(1);
        } else if (!input.visitorButton) {
            // Visitor: find session tagged with this RFID UID
            [activeSession] = await dbClient
                .select()
                .from(parkingSessions)
                .where(
                    and(
                        or(
                            eq(parkingSessions.notes, `RFID:${upperUid}`),
                            eq(parkingSessions.notes, `RFID:${cleanUid}`),
                        ),
                        sql`${parkingSessions.status} NOT IN ('COMPLETED','CANCELLED')`,
                    ),
                )
                .limit(1);
        }

        // If not found by RFID UID, look up by detected license plate
        if (!activeSession && input.visitorButton) {
            [activeSession] = await dbClient
                .select()
                .from(parkingSessions)
                .where(
                    and(
                        or(
                            eq(parkingSessions.licensePlate, rawPlate),
                            eq(sql`regexp_replace(upper(${parkingSessions.licensePlate}), '[^A-Z0-9]', '', 'g')`, normalizedPlate),
                        ),
                        sql`${parkingSessions.status} NOT IN ('COMPLETED','CANCELLED')`,
                        eq(parkingSessions.lotId, gate.lotId),
                    ),
                )
                .limit(1);
        }

        if (input.expectedSessionId && activeSession?.id !== input.expectedSessionId)
            throw new TRPCError({ code: "CONFLICT", message: "Xe hoặc phiên đỗ đã thay đổi; vui lòng bấm nút ra lại" });
        if (!activeSession) {
            console.warn(`[RFID] No active session found for exit: "${rawPlate}", RFID=${upperUid}`);
            await sendLcdMessage(dbClient, input.deviceId, gateId, "KHONG TIM THAY", "XE TRONG BAI", direction);
            publishRfidProcess({
                gateId,
                direction: "EXIT",
                uid: upperUid,
                member: Boolean(member),
                plate: rawPlate,
                entryPlate: member?.licensePlate ?? null,
                feeVnd: null,
                accepted: false,
                message: "Không tìm thấy phiên đỗ xe trong bãi hoặc xe chưa quét thẻ vào",
                occurredAt: nowIso,
            });
            throw new TRPCError({ code: "NOT_FOUND", message: "Không tìm thấy phiên đỗ xe trong bãi" });
        }

        // 3. Compare Exit Plate with Entry Plate
        const entryNormalized = normalizePlate(activeSession.licensePlate);
        const exactMatch = entryNormalized === normalizedPlate;
        if (!exactMatch || (input.visitorButton && activeSession.vehicleId)) {
            console.warn(`[RFID] Exit plate "${rawPlate}" does not match entry plate "${activeSession.licensePlate}"`);
            await sendLcdMessage(dbClient, input.deviceId, gateId, "BIEN SO KHONG", "KHOP LUC VAO", direction);
            publishRfidProcess({
                gateId,
                direction: "EXIT",
                uid: upperUid,
                member: Boolean(member),
                plate: rawPlate,
                entryPlate: activeSession.licensePlate,
                feeVnd: null,
                accepted: false,
                message: `Biển số lúc ra (${rawPlate}) không khớp với lúc vào (${activeSession.licensePlate})`,
                occurredAt: nowIso,
            });
            throw new TRPCError({
                code: "BAD_REQUEST",
                message: `Biển số xe không khớp với lúc vào (${activeSession.licensePlate})`,
            });
        }

        // A registered customer's vehicle pays from the wallet, even when it also has an RFID tag.
        if (await customerOwnerOf(dbClient, activeSession.vehicleId)) {
            return exitCustomerVehicle({
                dbClient,
                input,
                gateId,
                sessionId: activeSession.id,
                capture,
                rawPlate,
                upperUid,
                member: Boolean(member),
                snapshotUrl,
                displayBox,
            });
        }

        // 4. Calculate Fee
        const exitTime = new Date();
        const durationMinutes = Math.max(0, Math.ceil((exitTime.getTime() - activeSession.entryTime.getTime()) / 60000));
        let feeVnd = 0;
        if (!member) {
            const snapshot = (activeSession.pricingSnapshot as PricingSnapshot) ?? {
                baseFeeVnd: 5000,
                baseMinutes: 60,
                additionalFeeVnd: 3000,
                additionalMinutes: 60,
                maxDailyFeeVnd: 100000,
            };
            feeVnd = calculateFeeVnd(snapshot, durationMinutes);
        }

        if (input.visitorButton && feeVnd > 0 && (!input.confirmPayment || input.expectedFeeVnd !== feeVnd)) {
            const [entry] = activeSession.entryDetectionId
                ? await dbClient.select().from(plateDetections).where(eq(plateDetections.id, activeSession.entryDetectionId)).limit(1)
                : [];
            const message = `Khách ra: ${rawPlate} — cần thu ${feeVnd.toLocaleString("vi-VN")} VND`;
            publishRfidProcess({ gateId, direction, uid: "", member: false, plate: rawPlate,
                entryPlate: activeSession.licensePlate, feeVnd, durationMinutes, accepted: false,
                awaitingPayment: true, sessionId: activeSession.id, message, occurredAt: new Date().toISOString(),
                snapshotUrl, boundingBox: displayBox, entrySnapshotUrl: entry?.snapshotUrl ?? null,
                entryBoundingBox: entry?.boundingBox ?? null });
            await sendLcdMessage(dbClient, input.deviceId, gateId, `${feeVnd} VND`, "CHO THU TIEN", direction);
            return { sessionId: activeSession.id, direction, member: false, plate: rawPlate,
                entryPlate: activeSession.licensePlate, feeVnd, durationMinutes, message, awaitingPayment: true };
        }
        if (input.confirmPayment && (!input.visitorButton || !input.userId || !input.expectedSessionId))
            throw new TRPCError({ code: "FORBIDDEN", message: "Chỉ nhân viên được xác nhận thu tiền" });

        // 5. Confirm barrier before committing exit, so a rejected open never frees the space.
        await openBarrier(dbClient, input.deviceId, gateId, "EXIT", capture.eventId);

        // 6. Update Session & Complete in DB
        await dbClient.transaction(async (tx) => {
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
                .onConflictDoUpdate({ target: plateDetections.externalEventId, set: { plateNumber: rawPlate, snapshotUrl, boundingBox: displayBox } })
                .returning({ id: plateDetections.id });

            await tx
                .update(parkingSessions)
                .set({
                    status: "COMPLETED",
                    exitTime,
                    exitGateId: gateId,
                    exitDetectionId: evidence?.id,
                    calculatedFeeVnd: feeVnd,
                    finalFeeVnd: feeVnd,
                    updatedAt: exitTime,
                })
                .where(eq(parkingSessions.id, activeSession.id));

            if (feeVnd > 0) {
                await tx.insert(payments).values({
                    sessionId: activeSession.id, amountVnd: feeVnd, status: input.confirmPayment ? "PAID" : "PENDING", method: "CASH",
                    processedBy: input.confirmPayment ? input.userId : null,
                    processedAt: input.confirmPayment ? exitTime : null,
                    idempotencyKey: `exit:${activeSession.id}`,
                }).onConflictDoNothing();
            }
            if (activeSession.spaceId) {
                await tx
                    .update(parkingSpaces)
                    .set({ status: "AVAILABLE", updatedAt: exitTime })
                    .where(eq(parkingSpaces.id, activeSession.spaceId));
            }

            await tx.insert(auditLogs).values({
                actorId: input.userId ?? null,
                actorUsername: input.userId ? "operator" : "system-rfid",
                action: "SESSION_COMPLETED",
                resourceType: "parking_session",
                resourceId: activeSession.id,
                reason: member ? "RFID Member Exit" : `RFID Visitor Exit (${feeVnd} VND)`,
            });
        });

        // 7. ESP32 Output
        if (member) {
            await sendLcdMessage(dbClient, input.deviceId, gateId, "XE THANH VIEN", "HEN GAP LAI", direction);
        } else {
            await sendLcdMessage(dbClient, input.deviceId, gateId, `${feeVnd.toLocaleString("vi-VN")} VND`, "THUONG LO BINH AN", direction);
        }

        const successMessage = member
            ? `Thành viên - Đã ra khỏi bãi (Miễn phí) - ${durationMinutes} phút`
            : `Khách vãng lai - Đã ra khỏi bãi - Phí: ${feeVnd.toLocaleString("vi-VN")} VND (${durationMinutes} phút)`;

        const [entryEvidenceRow] = activeSession.entryDetectionId
            ? await dbClient
                  .select({ snapshotUrl: plateDetections.snapshotUrl, boundingBox: plateDetections.boundingBox })
                  .from(plateDetections)
                  .where(eq(plateDetections.id, activeSession.entryDetectionId))
                  .limit(1)
            : [];

        publishRfidProcess({
            gateId,
            direction: "EXIT",
            uid: upperUid,
            member: Boolean(member),
            plate: rawPlate,
            entryPlate: activeSession.licensePlate,
            feeVnd,
            durationMinutes,
            accepted: true,
            message: successMessage,
            occurredAt: new Date().toISOString(),
            snapshotUrl,
            boundingBox: displayBox,
            entrySnapshotUrl: entryEvidenceRow?.snapshotUrl ?? null,
            entryBoundingBox: entryEvidenceRow?.boundingBox ?? null,
        });

        return {
            sessionId: activeSession.id,
            direction: "EXIT",
            member: Boolean(member),
            plate: rawPlate,
            entryPlate: activeSession.licensePlate,
            feeVnd,
            durationMinutes,
            message: successMessage,
        };
    }
}
