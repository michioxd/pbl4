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
    vehicles,
} from "../../db/schema/index.ts";
import { deviceGateway } from "../../integrations/devices/gateway.ts";
import { hardwareController } from "../../integrations/devices/hardware-controller.ts";
import { resolvePlateDetection } from "../../integrations/ai/provider.ts";
import type { DetectorWireEvent } from "../../integrations/ai/detector-ws.ts";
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

async function sendLcdMessage(
    dbClient: DB,
    deviceId: string | undefined,
    gateId: string,
    line1: string,
    line2: string,
): Promise<void> {
    const devList = await dbClient.select().from(devices).where(eq(devices.isActive, true));
    const target =
        (deviceId && devList.find((d) => d.id === deviceId && d.capabilities.includes("display.show_message"))) ??
        devList.find((d) => d.gateId === gateId && d.capabilities.includes("display.show_message")) ??
        devList.find((d) => d.capabilities.includes("display.show_message"));
    if (!target) return;
    await deviceGateway
        .requestCommand({
            deviceId: target.id,
            capability: "display.show_message",
            payload: { line1: line1.slice(0, 16), line2: line2.slice(0, 16), durationMs: 5000 },
            timeoutMs: 5000,
        })
        .catch(() => {});
}

async function openBarrier(
    dbClient: DB,
    deviceId: string | undefined,
    gateId: string,
    direction: "ENTRY" | "EXIT",
    idempotencyKey: string,
): Promise<void> {
    const devList = await dbClient.select().from(devices).where(eq(devices.isActive, true));
    const target =
        (deviceId && devList.find((d) => d.id === deviceId && d.capabilities.includes("barrier.open"))) ??
        devList.find((d) => d.gateId === gateId && d.capabilities.includes("barrier.open")) ??
        devList.find((d) => d.capabilities.includes("barrier.open"));
    if (!target) return;
    await deviceGateway
        .requestCommand({
            deviceId: target.id,
            capability: "barrier.open",
            payload: { barrier: direction },
            idempotencyKey,
            timeoutMs: 30000,
        })
        .catch(() => {});
}

function notifyBuzzer(pattern: "tap" | "success" | "error"): void {
    hardwareController.sendRfidFeedbackBeep(pattern);
}

export interface HandleRfidScanInput {
    uid: string;
    direction?: "ENTRY" | "EXIT";
    deviceId?: string;
    gateId?: string;
    dbClient?: DB;
    userId?: string;
    detection?: DetectorWireEvent;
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

async function exitCustomerVehicle({
    dbClient,
    input,
    gateId,
    sessionId,
    capture,
    rawPlate,
    upperUid,
    member,
}: {
    dbClient: DB;
    input: HandleRfidScanInput;
    gateId: string;
    sessionId: string;
    capture: DetectorWireEvent;
    rawPlate: string;
    upperUid: string;
    member: boolean;
}): Promise<HandleRfidScanResult> {
    const [session] = await dbClient
        .select()
        .from(parkingSessions)
        .where(eq(parkingSessions.id, sessionId))
        .for("update");
    if (!session || session.status === "COMPLETED" || session.status === "CANCELLED")
        throw new TRPCError({ code: "CONFLICT", message: "Phiên đỗ xe đã kết thúc" });
    const [camera] = await dbClient
        .select({ id: cameras.id })
        .from(cameras)
        .where(and(eq(cameras.gateId, gateId), eq(cameras.isActive, true)))
        .limit(1);
    const displayBox = normalizeDetectorBox(capture);
    const [evidence] = await dbClient
        .insert(plateDetections)
        .values({
            externalEventId: capture.eventId,
            cameraId: camera?.id,
            gateId,
            plateNumber: rawPlate,
            confidence: String(capture.confidence ?? 0),
            boundingBox: displayBox,
            capturedAt: new Date(capture.timestamp),
        })
        .onConflictDoUpdate({
            target: plateDetections.externalEventId,
            set: { plateNumber: rawPlate, boundingBox: displayBox },
        })
        .returning({ id: plateDetections.id });

    const exitTime = session.exitTime ?? new Date();
    const durationMinutes = Math.max(0, Math.ceil((exitTime.getTime() - session.entryTime.getTime()) / 60000));
    const snapshot = session.pricingSnapshot as PricingSnapshot | null;
    if (!snapshot) throw new TRPCError({ code: "BAD_REQUEST", message: "Phiên đỗ xe không có bảng giá" });
    const feeVnd =
        session.exitTime && session.finalFeeVnd !== null
            ? session.finalFeeVnd
            : calculateFeeVnd(snapshot, durationMinutes);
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
    };

    const charge = await chargeSessionFromWallet(dbClient, session, feeVnd, actor);
    if (charge.outcome !== "PAID") {
        await dbClient
            .update(parkingSessions)
            .set({ ...details, status: "AWAITING_PAYMENT" })
            .where(eq(parkingSessions.id, session.id));
        const message = `Khách đăng ký ${rawPlate}: số dư ví không đủ ${formattedFee}. Thu tại quầy (trang Phiên đỗ xe) hoặc chờ khách nạp ví, rồi quẹt lại thẻ.`;
        await sendLcdMessage(dbClient, input.deviceId, gateId, "SO DU KHONG DU", formattedFee);
        notifyBuzzer("error");
        publishRfidProcess({
            ...report,
            accepted: false,
            awaitingPayment: true,
            message,
            occurredAt: new Date().toISOString(),
        });
        return {
            sessionId: session.id,
            direction: "EXIT",
            member,
            plate: rawPlate,
            entryPlate: session.licensePlate,
            feeVnd,
            durationMinutes,
            message,
            awaitingPayment: true,
        };
    }

    await openBarrier(dbClient, input.deviceId, gateId, "EXIT", capture.eventId);
    await dbClient
        .update(parkingSessions)
        .set({ ...details, status: "COMPLETED" })
        .where(eq(parkingSessions.id, session.id));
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
        reason: `Chi phí: ${formattedFee} (Đã trừ ví), chúc thượng lộ bình an`,
    });
    await sendLcdMessage(dbClient, input.deviceId, gateId, "DA TRU VI:", formattedFee);
    notifyBuzzer("success");
    await hardwareController.refreshIdleDisplays().catch(() => {});
    const message = `Chi phí: ${feeVnd.toLocaleString("vi-VN")} đ (Đã trừ ví), chúc thượng lộ bình an`;
    publishRfidProcess({ ...report, accepted: true, message, occurredAt: new Date().toISOString() });
    return {
        sessionId: session.id,
        direction: "EXIT",
        member,
        plate: rawPlate,
        entryPlate: session.licensePlate,
        feeVnd,
        durationMinutes,
        message,
    };
}

export async function handleRfidScan(input: HandleRfidScanInput): Promise<HandleRfidScanResult> {
    return (input.dbClient ?? db).transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(724104)`);
        return processRfidScan({ ...input, dbClient: tx as unknown as DB });
    });
}

async function processRfidScan(input: HandleRfidScanInput): Promise<HandleRfidScanResult> {
    const dbClient = input.dbClient ?? db;
    const cleanUid = input.uid.trim();
    const upperUid = cleanUid.toUpperCase();

    const recorded = hardwareController.recordRfidRead(upperUid);
    if (recorded.capturedByEnroll) {
        notifyBuzzer("success");
        return {
            sessionId: "",
            direction: "ENTRY",
            member: false,
            plate: "",
            feeVnd: null,
            message: `Đã quét mã thẻ RFID: ${upperUid}`,
        };
    }

    // 1. Tra cứu thẻ RFID trong bảng rfid_tags
    const [tag] = await dbClient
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

    const cardRegisteredVehicle = tag?.vehicle.status === "ACTIVE" ? tag.vehicle : null;

    // 2. Xác định hướng cổng (ENTRY / EXIT)
    let direction = input.direction;
    if (!direction) {
        const activeWhere = cardRegisteredVehicle
            ? eq(parkingSessions.vehicleId, cardRegisteredVehicle.id)
            : or(
                  eq(parkingSessions.notes, `RFID:${upperUid}`),
                  sql`${parkingSessions.notes} ILIKE ${"%" + upperUid + "%"}`,
              );
        const [activeSession] = await dbClient
            .select({ id: parkingSessions.id })
            .from(parkingSessions)
            .where(and(activeWhere, sql`${parkingSessions.status} NOT IN ('COMPLETED','CANCELLED')`))
            .limit(1);
        direction = activeSession ? "EXIT" : "ENTRY";
    }

    // 3. Xác định cổng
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
    if (!gate) {
        [gate] = await dbClient.select().from(gates).where(eq(gates.isActive, true)).limit(1);
    }
    if (!gate) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Chưa cấu hình cổng kiểm soát" });
    }

    const gateId = gate.id;
    const nowIso = new Date().toISOString();

    // 4. Nhận diện biển số từ Camera
    let capture: DetectorWireEvent;
    try {
        capture = input.detection ?? (await resolvePlateDetection(direction === "ENTRY" ? "entry" : "exit"));
    } catch (err) {
        const errorMsg = (err as Error).message ?? "Không nhận diện được biển số trước camera";
        await sendLcdMessage(dbClient, input.deviceId, gateId, "BIEN SO KHONG", "HOP LE");
        notifyBuzzer("error");
        publishRfidProcess({
            gateId,
            direction,
            uid: upperUid,
            member: Boolean(cardRegisteredVehicle),
            plate: null,
            entryPlate: cardRegisteredVehicle?.licensePlate ?? null,
            feeVnd: null,
            accepted: false,
            message: errorMsg,
            occurredAt: nowIso,
        });
        throw new TRPCError({ code: "BAD_REQUEST", message: errorMsg });
    }

    const rawPlate = capture.plate;
    const normalizedPlate = normalizePlate(rawPlate);

    if (!validVietnamesePlate(normalizedPlate)) {
        await sendLcdMessage(dbClient, input.deviceId, gateId, "BIEN SO KHONG", "HOP LE");
        notifyBuzzer("error");
        publishRfidProcess({
            gateId,
            direction,
            uid: upperUid,
            member: Boolean(cardRegisteredVehicle),
            plate: rawPlate,
            entryPlate: cardRegisteredVehicle?.licensePlate ?? null,
            feeVnd: null,
            accepted: false,
            message: `Biển số xe "${rawPlate}" không đúng định dạng chuẩn Việt Nam`,
            occurredAt: nowIso,
        });
        throw new TRPCError({ code: "BAD_REQUEST", message: "Biển số xe không đúng định dạng Việt Nam" });
    }

    if (direction === "ENTRY") {
        // Kiểm tra xem biển số này có thuộc xe đã đăng ký không (bỏ qua xe khách đã tự xóa)
        const [plateRegisteredVehicle] = await dbClient
            .select()
            .from(vehicles)
            .where(
                and(
                    eq(vehicles.normalizedPlate, normalizedPlate),
                    eq(vehicles.status, "ACTIVE"),
                    isNull(vehicles.ownerRemovedAt),
                ),
            )
            .limit(1);

        const [registeredTag] = plateRegisteredVehicle
            ? await dbClient
                  .select({ id: rfidTags.id })
                  .from(rfidTags)
                  .where(and(eq(rfidTags.vehicleId, plateRegisteredVehicle.id), eq(rfidTags.isActive, true)))
                  .limit(1)
            : [];

        const customerOwnerId = plateRegisteredVehicle
            ? await customerOwnerOf(dbClient, plateRegisteredVehicle.id)
            : null;

        // Xe của khách hàng tự đăng ký nhưng chưa được cấp thẻ RFID riêng có thể dùng thẻ vãng lai bất kỳ
        const customerSelfRegisteredWithoutTag =
            plateRegisteredVehicle &&
            !cardRegisteredVehicle &&
            !tag &&
            !registeredTag &&
            Boolean(customerOwnerId);

        // Kiểm tra xem xe này hoặc thẻ này đã ở bên trong bãi chưa
        const [alreadyParked] = await dbClient
            .select({ id: parkingSessions.id })
            .from(parkingSessions)
            .where(
                and(
                    or(
                        eq(parkingSessions.licensePlate, rawPlate),
                        eq(sql`REPLACE(UPPER(${parkingSessions.licensePlate}), '-', '')`, normalizedPlate),
                        eq(parkingSessions.notes, `RFID:${upperUid}`),
                        sql`${parkingSessions.notes} ILIKE ${"%" + upperUid + "%"}`,
                        plateRegisteredVehicle ? eq(parkingSessions.vehicleId, plateRegisteredVehicle.id) : undefined,
                        cardRegisteredVehicle ? eq(parkingSessions.vehicleId, cardRegisteredVehicle.id) : undefined,
                    ),
                    sql`${parkingSessions.status} NOT IN ('COMPLETED','CANCELLED')`,
                ),
            )
            .limit(1);

        // Kiểm tra tính khớp của TH1 (Đã đăng ký) và TH2 (Chưa đăng ký):
        // - Nếu xe đã ở bên trong, hoặc xe đã đăng ký nhưng quẹt thẻ không khớp, hoặc thẻ của xe khác -> từ chối: "xin vui lòng nhận thẻ khác"
        const wrongCardForRegisteredPlate =
            plateRegisteredVehicle &&
            !customerSelfRegisteredWithoutTag &&
            (!cardRegisteredVehicle || cardRegisteredVehicle.id !== plateRegisteredVehicle.id);
        const memberCardUsedByVisitor = !plateRegisteredVehicle && Boolean(cardRegisteredVehicle);

        if (alreadyParked || wrongCardForRegisteredPlate || memberCardUsedByVisitor) {
            const rejectMsg = "Xin vui lòng nhận thẻ khác";
            await sendLcdMessage(dbClient, input.deviceId, gateId, "XIN VUI LONG", "NHAN THE KHAC");
            notifyBuzzer("error");
            await dbClient.insert(auditLogs).values({
                actorId: input.userId ?? null,
                actorUsername: input.userId ? "operator" : "system-rfid",
                action: "ENTRY_REJECTED",
                resourceType: "parking_session",
                resourceId: upperUid,
                reason: `${rawPlate} (Thẻ ${upperUid}): ${rejectMsg}`,
            });
            publishRfidProcess({
                gateId,
                direction: "ENTRY",
                uid: upperUid,
                member: Boolean(cardRegisteredVehicle),
                plate: rawPlate,
                entryPlate: cardRegisteredVehicle?.licensePlate ?? plateRegisteredVehicle?.licensePlate ?? rawPlate,
                feeVnd: null,
                accepted: false,
                message: rejectMsg,
                occurredAt: nowIso,
            });
            throw new TRPCError({
                code: wrongCardForRegisteredPlate || memberCardUsedByVisitor ? "BAD_REQUEST" : "CONFLICT",
                message: rejectMsg,
            });
        }

        const isMemberCard = Boolean(cardRegisteredVehicle);
        const isRegistered = Boolean(plateRegisteredVehicle);
        const vehicleType = plateRegisteredVehicle?.vehicleType ?? "CAR";

        const [availableSpace] = await dbClient
            .select({ space: parkingSpaces })
            .from(parkingSpaces)
            .innerJoin(parkingZones, eq(parkingSpaces.zoneId, parkingZones.id))
            .where(and(eq(parkingSpaces.status, "AVAILABLE"), eq(parkingZones.lotId, gate.lotId)))
            .limit(1);

        if (!availableSpace) {
            await sendLcdMessage(dbClient, input.deviceId, gateId, "BAI DO DA DAY", "VUI LONG QUAY LAI");
            notifyBuzzer("error");
            publishRfidProcess({
                gateId,
                direction: "ENTRY",
                uid: upperUid,
                member: isRegistered,
                plate: rawPlate,
                entryPlate: rawPlate,
                feeVnd: null,
                accepted: false,
                message: "Bãi đỗ đã đầy, không còn vị trí trống",
                occurredAt: nowIso,
            });
            throw new TRPCError({ code: "CONFLICT", message: "Bãi đỗ đã đầy" });
        }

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
                    boundingBox: normalizeDetectorBox(capture),
                    capturedAt: new Date(capture.timestamp),
                })
                .returning({ id: plateDetections.id });

            const [session] = await tx
                .insert(parkingSessions)
                .values({
                    lotId: gate.lotId,
                    vehicleId: plateRegisteredVehicle?.id ?? null,
                    licensePlate: rawPlate,
                    vehicleType,
                    entryGateId: gateId,
                    spaceId: null,
                    entryDetectionId: evidence?.id,
                    pricingRuleId: rule.id,
                    pricingSnapshot: snapshotOf(rule),
                    calculatedFeeVnd: 0,
                    finalFeeVnd: isRegistered && !customerOwnerId ? 0 : null,
                    notes: `RFID:${upperUid}`,
                    createdBy: input.userId ?? null,
                })
                .returning({ id: parkingSessions.id });

            await tx.insert(auditLogs).values({
                actorId: input.userId ?? null,
                actorUsername: input.userId ? "operator" : "system-rfid",
                action: isRegistered ? "ENTRY_REGISTERED_SUCCESS" : "ENTRY_VISITOR_SAVED",
                resourceType: "parking_session",
                resourceId: session!.id,
                reason: isRegistered
                    ? `TH1 (Đã đăng ký): Xe ${rawPlate} quẹt thẻ ${upperUid} -> Quẹt thẻ thành công`
                    : `TH2 (Chưa đăng ký): Lưu biển số ${rawPlate} + thẻ ${upperUid} -> Quẹt thẻ thành công`,
            });

            return session;
        });

        const successMessage = "Quẹt thẻ thành công";
        await sendLcdMessage(dbClient, input.deviceId, gateId, "QUET THE", "THANH CONG");
        notifyBuzzer("success");
        await openBarrier(dbClient, input.deviceId, gateId, "ENTRY", sessionResult!.id);

        publishRfidProcess({
            gateId,
            direction: "ENTRY",
            uid: upperUid,
            member: isMemberCard,
            plate: rawPlate,
            entryPlate: rawPlate,
            feeVnd: null,
            accepted: true,
            message: successMessage,
            occurredAt: new Date().toISOString(),
        });

        return {
            sessionId: sessionResult!.id,
            direction: "ENTRY",
            member: isMemberCard,
            plate: rawPlate,
            entryPlate: rawPlate,
            feeVnd: null,
            message: successMessage,
        };
    } else {
        // EXIT WORKFLOW (Áp dụng cho cả Đã đăng ký & Chưa đăng ký)
        if (cardRegisteredVehicle && normalizedPlate !== cardRegisteredVehicle.normalizedPlate) {
            await sendLcdMessage(dbClient, input.deviceId, gateId, "BIEN SO KHONG", "KHOP VOI THE");
            notifyBuzzer("error");
            publishRfidProcess({
                gateId,
                direction: "EXIT",
                uid: upperUid,
                member: true,
                plate: rawPlate,
                entryPlate: cardRegisteredVehicle.licensePlate,
                feeVnd: null,
                accepted: false,
                message: `Biển số lúc ra "${rawPlate}" không khớp với thẻ (${cardRegisteredVehicle.licensePlate})`,
                occurredAt: nowIso,
            });
            throw new TRPCError({
                code: "BAD_REQUEST",
                message: `Biển số lúc ra không khớp với thẻ (${cardRegisteredVehicle.licensePlate})`,
            });
        }

        let activeSession;
        if (cardRegisteredVehicle) {
            [activeSession] = await dbClient
                .select()
                .from(parkingSessions)
                .where(
                    and(
                        eq(parkingSessions.vehicleId, cardRegisteredVehicle.id),
                        sql`${parkingSessions.status} NOT IN ('COMPLETED','CANCELLED')`,
                    ),
                )
                .limit(1);
        } else {
            [activeSession] = await dbClient
                .select()
                .from(parkingSessions)
                .where(
                    and(
                        or(
                            eq(parkingSessions.notes, `RFID:${upperUid}`),
                            eq(parkingSessions.notes, `RFID:${cleanUid}`),
                            sql`${parkingSessions.notes} ILIKE ${"%" + cleanUid + "%"}`,
                            sql`${parkingSessions.notes} ILIKE ${"%" + upperUid.replace(/:/g, "") + "%"}`,
                        ),
                        sql`${parkingSessions.status} NOT IN ('COMPLETED','CANCELLED')`,
                    ),
                )
                .limit(1);
        }

        if (!activeSession) {
            await sendLcdMessage(dbClient, input.deviceId, gateId, "KHONG TIM THAY", "XE TRONG BAI");
            notifyBuzzer("error");
            publishRfidProcess({
                gateId,
                direction: "EXIT",
                uid: upperUid,
                member: Boolean(cardRegisteredVehicle),
                plate: rawPlate,
                entryPlate: cardRegisteredVehicle?.licensePlate ?? null,
                feeVnd: null,
                accepted: false,
                message: "Không tìm thấy phiên đỗ xe trong bãi cho thẻ này",
                occurredAt: nowIso,
            });
            throw new TRPCError({ code: "NOT_FOUND", message: "Không tìm thấy phiên đỗ xe trong bãi" });
        }

        const entryNormalized = normalizePlate(activeSession.licensePlate);
        const exactMatch = entryNormalized === normalizedPlate;
        const partialMatch =
            (entryNormalized.startsWith(normalizedPlate.slice(0, 3)) &&
                entryNormalized.slice(-4) === normalizedPlate.slice(-4)) ||
            (normalizedPlate.startsWith(entryNormalized.slice(0, 3)) &&
                normalizedPlate.slice(-4) === entryNormalized.slice(-4)) ||
            (entryNormalized.startsWith(normalizedPlate.slice(0, 3)) &&
                entryNormalized.includes(normalizedPlate.slice(3))) ||
            (normalizedPlate.startsWith(entryNormalized.slice(0, 3)) &&
                normalizedPlate.includes(entryNormalized.slice(3)));

        if (!exactMatch && !partialMatch) {
            await sendLcdMessage(dbClient, input.deviceId, gateId, "BIEN SO KHONG", "KHOP LUC VAO");
            notifyBuzzer("error");
            publishRfidProcess({
                gateId,
                direction: "EXIT",
                uid: upperUid,
                member: Boolean(cardRegisteredVehicle),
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

        // Nếu xe thuộc tài khoản khách hàng (CUSTOMER), tự động trừ phí vào ví của khách hàng
        if (await customerOwnerOf(dbClient, activeSession.vehicleId)) {
            return exitCustomerVehicle({
                dbClient,
                input,
                gateId,
                sessionId: activeSession.id,
                capture,
                rawPlate,
                upperUid,
                member: Boolean(cardRegisteredVehicle),
            });
        }

        const exitTime = new Date();
        const durationMinutes = Math.max(1, Math.ceil((exitTime.getTime() - activeSession.entryTime.getTime()) / 60000));
        let feeVnd = 0;
        if (!cardRegisteredVehicle && !activeSession.vehicleId) {
            const snapshot = (activeSession.pricingSnapshot as PricingSnapshot) ?? {
                baseFeeVnd: 5000,
                baseMinutes: 60,
                additionalFeeVnd: 3000,
                additionalMinutes: 60,
                maxDailyFeeVnd: 100000,
            };
            feeVnd = calculateFeeVnd(snapshot, durationMinutes);
        }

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
                    boundingBox: normalizeDetectorBox(capture),
                    capturedAt: new Date(capture.timestamp),
                })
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
                reason: `Chi phí: ${feeVnd.toLocaleString("vi-VN")} VND, chúc thượng lộ bình an`,
            });
        });

        const successMessage = `Chi phí: ${feeVnd.toLocaleString("vi-VN")} đ, chúc thượng lộ bình an`;
        await sendLcdMessage(
            dbClient,
            input.deviceId,
            gateId,
            `PHI: ${feeVnd.toLocaleString("en-US")}`,
            "THUONG LO BINH AN",
        );
        notifyBuzzer("success");
        await openBarrier(dbClient, input.deviceId, gateId, "EXIT", activeSession.id);
        await hardwareController.refreshIdleDisplays().catch(() => {});

        publishRfidProcess({
            gateId,
            direction: "EXIT",
            uid: upperUid,
            member: Boolean(cardRegisteredVehicle || activeSession.vehicleId),
            plate: rawPlate,
            entryPlate: activeSession.licensePlate,
            feeVnd,
            durationMinutes,
            accepted: true,
            message: successMessage,
            occurredAt: new Date().toISOString(),
        });

        return {
            sessionId: activeSession.id,
            direction: "EXIT",
            member: Boolean(cardRegisteredVehicle || activeSession.vehicleId),
            plate: rawPlate,
            entryPlate: activeSession.licensePlate,
            feeVnd,
            durationMinutes,
            message: successMessage,
        };
    }
}
