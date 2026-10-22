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
    if (!target) {
        console.warn("[RFID] No LCD display found to show message");
        return;
    }
    console.log(`[RFID] Sending LCD message to ${target.id}: "${line1}" / "${line2}"`);
    await deviceGateway
        .requestCommand({
            deviceId: target.id,
            capability: "display.show_message",
            payload: { line1: line1.slice(0, 16), line2: line2.slice(0, 16), durationMs: 5000 },
            timeoutMs: 5000,
        })
        .catch((err) => console.warn(`[RFID] LCD command error:`, err instanceof Error ? err.message : err));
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
    if (!target) {
        console.warn(`[RFID] No barrier device found for direction ${direction}`);
        return;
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
        console.warn(`[RFID] Barrier open failed: ${result.message ?? result.status}`);
    }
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
    console.log(`[RFID] handleRfidScan starting: UID=${cleanUid}, direction=${input.direction ?? "auto"}, deviceId=${input.deviceId ?? "N/A"}`);

    // 1. Look up RFID tag in DB (to determine if member)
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

    const member = tag?.vehicle.status === "ACTIVE" ? tag.vehicle : null;

    // 2. Resolve direction if not specified
    let direction = input.direction;
    if (!direction) {
        // If member or visitor has an active session, default to EXIT; otherwise ENTRY
        const activeWhere = member
            ? eq(parkingSessions.vehicleId, member.id)
            : eq(sql`REPLACE(UPPER(${parkingSessions.licensePlate}), '-', '')`, upperUid.replace(/:/g, ""));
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
    if (!gate) {
        [gate] = await dbClient.select().from(gates).where(eq(gates.isActive, true)).limit(1);
    }
    if (!gate) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Chưa cấu hình cổng kiểm soát" });
    }

    const gateId = gate.id;
    const nowIso = new Date().toISOString();

    // 4. Capture & Detect Plate from Camera
    let capture;
    try {
        capture = await resolvePlateDetection(direction === "ENTRY" ? "entry" : "exit");
    } catch (err) {
        const errorMsg = (err as Error).message ?? "Không nhận diện được biển số trước camera";
        console.warn(`[RFID] Plate detection failed: ${errorMsg}`);
        await sendLcdMessage(dbClient, input.deviceId, gateId, "BIEN SO KHONG", "HOP LE");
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

    const rawPlate = capture.plate;
    const normalizedPlate = normalizePlate(rawPlate);

    // 5. Validate Vietnamese Plate Format
    if (!validVietnamesePlate(normalizedPlate)) {
        console.warn(`[RFID] Invalid plate format: "${rawPlate}" (${normalizedPlate})`);
        await sendLcdMessage(dbClient, input.deviceId, gateId, "BIEN SO KHONG", "HOP LE");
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

    // 6. Branch on Direction: ENTRY or EXIT
    if (direction === "ENTRY") {
        // Case: Member entering
        if (member) {
            if (normalizedPlate !== member.normalizedPlate) {
                console.warn(`[RFID] Member plate mismatch: detected="${rawPlate}", expected="${member.licensePlate}"`);
                await sendLcdMessage(dbClient, input.deviceId, gateId, "BIEN SO KHONG", "KHOP VOI THE");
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
            : eq(parkingSessions.licensePlate, rawPlate);
        const [alreadyParked] = await dbClient
            .select({ id: parkingSessions.id })
            .from(parkingSessions)
            .where(and(activeWhere, sql`${parkingSessions.status} NOT IN ('COMPLETED','CANCELLED')`))
            .limit(1);

        if (alreadyParked) {
            console.warn(`[RFID] Vehicle already in lot: ${rawPlate}`);
            await sendLcdMessage(dbClient, input.deviceId, gateId, "XE DANG TRONG BAI", "KHONG THE VAO");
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
            await sendLcdMessage(dbClient, input.deviceId, gateId, "BAI DO DA DAY", "VUI LONG QUAY LAI");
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
                    boundingBox: normalizeDetectorBox(capture),
                    capturedAt: new Date(capture.timestamp),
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
                    finalFeeVnd: member ? 0 : null,
                    notes: `RFID:${upperUid}`,
                    createdBy: input.userId ?? null,
                })
                .returning({ id: parkingSessions.id });

            await tx
                .update(parkingSpaces)
                .set({ status: "OCCUPIED", updatedAt: new Date() })
                .where(eq(parkingSpaces.id, availableSpace.space.id));

            return session;
        });

        // ESP32 Output
        await sendLcdMessage(
            dbClient,
            input.deviceId,
            gateId,
            "MOI VAO BAI",
            member ? "THE THANH VIEN" : "KHACH VANG LAI",
        );
        await openBarrier(dbClient, input.deviceId, gateId, "ENTRY", sessionResult!.id);

        const successMessage = member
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
            await sendLcdMessage(dbClient, input.deviceId, gateId, "BIEN SO KHONG", "KHOP VOI THE");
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
        } else {
            // Visitor: find session tagged with this RFID UID
            [activeSession] = await dbClient
                .select()
                .from(parkingSessions)
                .where(
                    and(
                        or(
                            eq(parkingSessions.notes, `RFID:${upperUid}`),
                            eq(parkingSessions.notes, `RFID:${cleanUid}`),
                            sql`${parkingSessions.notes} ILIKE ${'%' + cleanUid + '%'}`,
                            sql`${parkingSessions.notes} ILIKE ${'%' + upperUid.replace(/:/g, "") + '%'}`,
                        ),
                        sql`${parkingSessions.status} NOT IN ('COMPLETED','CANCELLED')`,
                    ),
                )
                .limit(1);
        }

        // If not found by RFID UID, look up by detected license plate
        if (!activeSession) {
            [activeSession] = await dbClient
                .select()
                .from(parkingSessions)
                .where(
                    and(
                        or(
                            eq(parkingSessions.licensePlate, rawPlate),
                            eq(sql`REPLACE(UPPER(${parkingSessions.licensePlate}), '-', '')`, normalizedPlate),
                        ),
                        sql`${parkingSessions.status} NOT IN ('COMPLETED','CANCELLED')`,
                    ),
                )
                .limit(1);
        }

        if (!activeSession) {
            console.warn(`[RFID] No active session found for exit: "${rawPlate}", RFID=${upperUid}`);
            await sendLcdMessage(dbClient, input.deviceId, gateId, "KHONG TIM THAY", "XE TRONG BAI");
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
        // Also support partial match when same RFID card is used (e.g. 29A2265 vs 29AB22658)
        const partialMatch =
            (entryNormalized.startsWith(normalizedPlate.slice(0, 3)) &&
                entryNormalized.slice(-4) === normalizedPlate.slice(-4)) ||
            (normalizedPlate.startsWith(entryNormalized.slice(0, 3)) &&
                normalizedPlate.slice(-4) === entryNormalized.slice(-4)) ||
            (entryNormalized.startsWith(normalizedPlate.slice(0, 3)) && entryNormalized.includes(normalizedPlate.slice(3))) ||
            (normalizedPlate.startsWith(entryNormalized.slice(0, 3)) && normalizedPlate.includes(entryNormalized.slice(3)));

        if (!exactMatch && !partialMatch) {
            console.warn(`[RFID] Exit plate "${rawPlate}" does not match entry plate "${activeSession.licensePlate}"`);
            await sendLcdMessage(dbClient, input.deviceId, gateId, "BIEN SO KHONG", "KHOP LUC VAO");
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

        // If matched partially with entry plate, use the full official plate from session
        const finalPlate = exactMatch ? rawPlate : activeSession.licensePlate;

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

        // 5. Update Session & Complete in DB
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
                reason: member ? "RFID Member Exit" : `RFID Visitor Exit (${feeVnd} VND)`,
            });
        });

        // 6. ESP32 Output
        if (member) {
            await sendLcdMessage(dbClient, input.deviceId, gateId, "XE THANH VIEN", "HEN GAP LAI");
        } else {
            await sendLcdMessage(dbClient, input.deviceId, gateId, "SO TIEN:", `${feeVnd.toLocaleString("vi-VN")} VND`);
        }
        await openBarrier(dbClient, input.deviceId, gateId, "EXIT", activeSession.id);

        const successMessage = member
            ? `Thành viên - Đã ra khỏi bãi (Miễn phí) - ${durationMinutes} phút`
            : `Khách vãng lai - Đã ra khỏi bãi - Phí: ${feeVnd.toLocaleString("vi-VN")} VND (${durationMinutes} phút)`;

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
