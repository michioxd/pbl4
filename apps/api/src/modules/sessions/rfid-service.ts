import { and, desc, eq, or, sql } from "drizzle-orm";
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
    plateDetections,
    pricingRules,
    rfidTags,
    vehicles,
} from "../../db/schema/index.ts";
import { deviceGateway } from "../../integrations/devices/gateway.ts";
import { hardwareController } from "../../integrations/devices/hardware-controller.ts";
import { resolvePlateDetection } from "../../integrations/ai/provider.ts";
import { calculateFeeVnd, type PricingSnapshot } from "./pricing.ts";
import { publishRfidProcess } from "./rfid-events.ts";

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

export interface HandleRfidScanInput {
    uid: string;
    direction?: "ENTRY" | "EXIT";
    deviceId?: string;
    gateId?: string;
    dbClient?: DB;
    userId?: string;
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
}

export async function handleRfidScan(input: HandleRfidScanInput): Promise<HandleRfidScanResult> {
    const dbClient = input.dbClient ?? db;
    const cleanUid = input.uid.trim();
    const upperUid = cleanUid.toUpperCase();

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
    let capture;
    try {
        capture = await resolvePlateDetection(direction === "ENTRY" ? "entry" : "exit");
    } catch (err) {
        const errorMsg = (err as Error).message ?? "Không nhận diện được biển số trước camera";
        await sendLcdMessage(dbClient, input.deviceId, gateId, "BIEN SO KHONG", "HOP LE");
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
        // Kiểm tra xem biển số này có thuộc xe đã đăng ký không
        const [plateRegisteredVehicle] = await dbClient
            .select()
            .from(vehicles)
            .where(and(eq(vehicles.normalizedPlate, normalizedPlate), eq(vehicles.status, "ACTIVE")))
            .limit(1);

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
            plateRegisteredVehicle && (!cardRegisteredVehicle || cardRegisteredVehicle.id !== plateRegisteredVehicle.id);
        const memberCardUsedByVisitor = !plateRegisteredVehicle && Boolean(cardRegisteredVehicle);

        if (alreadyParked || wrongCardForRegisteredPlate || memberCardUsedByVisitor) {
            const rejectMsg = "Xin vui lòng nhận thẻ khác";
            await sendLcdMessage(dbClient, input.deviceId, gateId, "XIN VUI LONG", "NHAN THE KHAC");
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
                member: Boolean(plateRegisteredVehicle || cardRegisteredVehicle),
                plate: rawPlate,
                entryPlate: cardRegisteredVehicle?.licensePlate ?? plateRegisteredVehicle?.licensePlate ?? rawPlate,
                feeVnd: null,
                accepted: false,
                message: rejectMsg,
                occurredAt: nowIso,
            });
            throw new TRPCError({ code: "CONFLICT", message: rejectMsg });
        }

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
                    finalFeeVnd: isRegistered ? 0 : null,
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
        await openBarrier(dbClient, input.deviceId, gateId, "ENTRY", sessionResult!.id);

        publishRfidProcess({
            gateId,
            direction: "ENTRY",
            uid: upperUid,
            member: isRegistered,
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
            member: isRegistered,
            plate: rawPlate,
            entryPlate: rawPlate,
            feeVnd: null,
            message: successMessage,
        };
    } else {
        // EXIT WORKFLOW (Áp dụng cho cả Đã đăng ký & Chưa đăng ký)
        if (cardRegisteredVehicle && normalizedPlate !== cardRegisteredVehicle.normalizedPlate) {
            await sendLcdMessage(dbClient, input.deviceId, gateId, "BIEN SO KHONG", "KHOP VOI THE");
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
