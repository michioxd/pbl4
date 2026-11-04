import { z } from "zod";
import { and, desc, eq, gte, lte, or } from "drizzle-orm";
import { config } from "../../config.ts";
import { db, type DB } from "../../db/client.ts";
import { cameras, plateDetections } from "../../db/schema/index.ts";
import { DetectorWsConsumer, detectorWireSchema, type DetectorWireEvent } from "./detector-ws.ts";
import { hardwareController } from "../devices/hardware-controller.ts";
import WebSocket from "ws";

export const boundingBoxSchema = z
    .object({
        x: z.number().min(0).max(1),
        y: z.number().min(0).max(1),
        width: z.number().positive().max(1),
        height: z.number().positive().max(1),
        coordinateSpace: z.literal("normalized").default("normalized"),
    })
    .refine((b) => b.x + b.width <= 1 && b.y + b.height <= 1, "Khung nhận diện vượt quá kích thước ảnh");

export const plateDetectionEventSchema = z.object({
    schemaVersion: z.literal(1).default(1),
    eventId: z.string().min(1).max(128),
    cameraId: z.string().uuid(),
    capturedAt: z.string().datetime(),
    plateNumber: z.string().trim().min(1).max(20).nullable(),
    confidence: z.number().min(0).max(1),
    boundingBox: boundingBoxSchema,
    snapshotUrl: z
        .string()
        .max(512)
        .refine(
            (v) => v.startsWith("/") || (URL.canParse(v) && !new URL(v).username && !new URL(v).password),
            "Đường dẫn ảnh chụp không hợp lệ",
        )
        .optional(),
    rawPayload: z.record(z.unknown()).optional(),
});

export type PlateDetectionEvent = z.infer<typeof plateDetectionEventSchema>;

export interface DetectionQuery {
    cameraId?: string;
    from?: Date;
    to?: Date;
    limit?: number;
}

export interface PlateDetectionProvider {
    listRecentDetections(input: DetectionQuery): Promise<PlateDetectionEvent[]>;
    normalizeExternalEvent(payload: unknown): PlateDetectionEvent;
}

export type FreshRecognition = {
    detection: DetectorWireEvent;
    snapshot: { mimeType: "image/jpeg"; base64: string };
};

const previewSubscribers = new Set<(event: PlateDetectionEvent) => void>();

export function subscribePlatePreviews(listener: (event: PlateDetectionEvent) => void): () => void {
    previewSubscribers.add(listener);
    return () => previewSubscribers.delete(listener);
}

export function emitPlatePreview(event: PlateDetectionEvent): void {
    for (const listener of previewSubscribers) {
        try {
            listener(event);
        } catch (err) {
            console.error("[detector-preview] Listener error:", err);
        }
    }
}

export class MockDetectionProvider implements PlateDetectionProvider {
    async listRecentDetections(_input: DetectionQuery): Promise<PlateDetectionEvent[]> {
        return [];
    }

    normalizeExternalEvent(payload: unknown): PlateDetectionEvent {
        return plateDetectionEventSchema.parse(payload);
    }
}

export function normalizeDetectorEvent(payload: unknown, cameraId: string): PlateDetectionEvent {
    const wire = detectorWireSchema.parse(payload);
    return plateDetectionEventSchema.parse({
        schemaVersion: 1,
        eventId: wire.eventId,
        cameraId,
        capturedAt: wire.timestamp,
        plateNumber: wire.plate,
        confidence: wire.confidence ?? 0,
        boundingBox: {
            x: wire.bbox.x1 / wire.frame.width,
            y: wire.bbox.y1 / wire.frame.height,
            width: (wire.bbox.x2 - wire.bbox.x1) / wire.frame.width,
            height: (wire.bbox.y2 - wire.bbox.y1) / wire.frame.height,
            coordinateSpace: "normalized",
        },
    });
}

export class DetectorDetectionProvider implements PlateDetectionProvider {
    private consumer?: DetectorWsConsumer;
    private db?: DB;
    private url?: string;
    private readonly cameraCache = new Map<string, { id: string }>();
    private readonly previewStats = new Map<string, { count: number; loggedAt: number }>();

    start(dbClient: DB, url: string): void {
        if (this.consumer) return;
        this.db = dbClient;
        this.url = url;
        this.consumer = new DetectorWsConsumer(url, (wire) => this.publishPreview(wire));
        this.consumer.start();
    }

    stop(): void {
        this.consumer?.stop();
        this.consumer = undefined;
        this.url = undefined;
        this.cameraCache.clear();
        this.previewStats.clear();
    }

    async ingest(wire: DetectorWireEvent): Promise<void> {
        const validated = detectorWireSchema.parse(wire);
        if (!this.db) throw new Error("Detector provider is not started");
        const matches = await this.db
            .select({ id: cameras.id, gateId: cameras.gateId })
            .from(cameras)
            .where(and(eq(cameras.providerCameraId, `camera-${validated.camera}`), eq(cameras.isActive, true)))
            .limit(2);
        if (matches.length !== 1) throw new Error(`Expected one active camera for detector ${validated.camera}`);
        const camera = matches[0]!;
        const event = normalizeDetectorEvent(validated, camera.id);
        await this.db
            .insert(plateDetections)
            .values({
                externalEventId: event.eventId,
                cameraId: camera.id,
                gateId: camera.gateId,
                plateNumber: event.plateNumber,
                confidence: String(event.confidence),
                boundingBox: event.boundingBox,
                capturedAt: new Date(event.capturedAt),
            })
            .onConflictDoNothing({ target: plateDetections.externalEventId });
        if (event.plateNumber) {
            await hardwareController.onPlateDetected({
                direction: validated.camera === "exit" ? "EXIT" : "ENTRY",
                plateNumber: event.plateNumber,
                confidence: event.confidence,
            });
        }
    }

    private async publishPreview(wire: DetectorWireEvent): Promise<void> {
        if (!this.db) return;
        let camera = this.cameraCache.get(wire.camera);
        if (!camera) {
            const [resolved] = await this.db
                .select({ id: cameras.id })
                .from(cameras)
                .where(
                    and(
                        or(
                            eq(cameras.providerCameraId, `camera-${wire.camera}`),
                            eq(cameras.providerCameraId, `seed-camera-${wire.camera}`),
                        ),
                        eq(cameras.isActive, true),
                    ),
                )
                .limit(1);
            if (resolved) {
                camera = resolved;
                this.cameraCache.set(wire.camera, camera);
            }
        }
        if (!camera) {
            console.warn(`[detector-preview] No active camera found for detector "${wire.camera}"`);
            return;
        }
        const event = normalizeDetectorEvent(wire, camera.id);
        const now = Date.now();
        const stats = this.previewStats.get(wire.camera) ?? { count: 0, loggedAt: now };
        stats.count += 1;
        if (now - stats.loggedAt >= 10_000) {
            console.log(
                `[detector-preview] ${wire.camera}: ${stats.count} frame updates in 10s (${previewSubscribers.size} subscriber(s))`,
            );
            stats.count = 0;
            stats.loggedAt = now;
        }
        this.previewStats.set(wire.camera, stats);
        emitPlatePreview(event);
        if (event.plateNumber) {
            void hardwareController.onPlateDetected({
                direction: wire.camera === "exit" ? "EXIT" : "ENTRY",
                plateNumber: event.plateNumber,
                confidence: event.confidence,
            });
        }
    }

    getLatestDetection(camera: "entry" | "exit"): DetectorWireEvent | undefined {
        return this.consumer?.recent.filter((e) => e.camera === camera).at(-1);
    }

    async captureAndRecognize(camera: "entry" | "exit"): Promise<FreshRecognition> {
        if (!this.url) throw new Error("Detector provider is not started");
        const url = this.url.replace(/\/ws\/detections$/, "/ws/recognize");
        const requestId = crypto.randomUUID();
        return await new Promise((resolve, reject) => {
            const socket = new WebSocket(url, { maxPayload: 16 * 1024 * 1024 });
            const timer = setTimeout(() => {
                socket.terminate();
                reject(new Error("Detector recognition timeout"));
            }, 10000);
            socket.on("error", (error) => {
                clearTimeout(timer);
                reject(error);
            });
            socket.on("message", (data, isBinary) => {
                if (isBinary) return;
                let payload: unknown;
                try {
                    payload = JSON.parse(data.toString());
                } catch {
                    return;
                }
                const response = z
                    .object({
                        requestId: z.literal(requestId),
                        status: z.enum(["recognized", "no_plate", "ambiguous", "error"]),
                        detection: detectorWireSchema.optional(),
                        snapshot: z
                            .object({ mimeType: z.literal("image/jpeg"), base64: z.string().min(1) })
                            .optional(),
                        error: z.string().optional(),
                    })
                    .safeParse(payload);
                if (!response.success) return;
                clearTimeout(timer);
                socket.close();
                if (response.data.status !== "recognized" || !response.data.detection || !response.data.snapshot) {
                    reject(new Error(response.data.error ?? `Detector returned ${response.data.status}`));
                    return;
                }
                resolve({ detection: response.data.detection, snapshot: response.data.snapshot });
            });
            socket.once("open", () => socket.send(JSON.stringify({ requestId, camera })));
        });
    }

    async listRecentDetections(input: DetectionQuery): Promise<PlateDetectionEvent[]> {
        if (!this.db) return [];
        const query = z
            .object({
                cameraId: z.string().uuid().optional(),
                from: z.date().optional(),
                to: z.date().optional(),
                limit: z.number().int().min(1).max(100).default(100),
            })
            .parse(input);
        const rows = await this.db
            .select()
            .from(plateDetections)
            .where(
                and(
                    query.cameraId ? eq(plateDetections.cameraId, query.cameraId) : undefined,
                    query.from ? gte(plateDetections.capturedAt, query.from) : undefined,
                    query.to ? lte(plateDetections.capturedAt, query.to) : undefined,
                ),
            )
            .orderBy(desc(plateDetections.capturedAt))
            .limit(query.limit);
        return rows
            .filter((row) => row.cameraId && row.externalEventId)
            .map((row) =>
                plateDetectionEventSchema.parse({
                    schemaVersion: 1,
                    eventId: row.externalEventId,
                    cameraId: row.cameraId,
                    capturedAt: row.capturedAt.toISOString(),
                    plateNumber: row.plateNumber,
                    confidence: Number(row.confidence ?? 0),
                    boundingBox: row.boundingBox,
                    ...(row.snapshotUrl ? { snapshotUrl: row.snapshotUrl } : {}),
                }),
            );
    }

    normalizeExternalEvent(payload: unknown): PlateDetectionEvent {
        return plateDetectionEventSchema.parse(payload);
    }
}

export const detectionProvider = config.detectorWsUrl ? new DetectorDetectionProvider() : new MockDetectionProvider();

export async function captureAndRecognize(camera: "entry" | "exit"): Promise<FreshRecognition> {
    if (!(detectionProvider instanceof DetectorDetectionProvider))
        throw new Error("Fresh detector recognition is not configured");
    return detectionProvider.captureAndRecognize(camera);
}

export function getLatestRealtimeDetection(camera: "entry" | "exit"): DetectorWireEvent | undefined {
    if (detectionProvider instanceof DetectorDetectionProvider) {
        return detectionProvider.getLatestDetection(camera);
    }
    return undefined;
}

function formatAsCanonicalPlate(raw: string): string {
    const clean = raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
    const m = clean.match(/^([1-9]\d[A-Z]{1,2})(\d{4,5})$/);
    if (m) return `${m[1]}-${m[2]}`;
    return raw.toUpperCase().trim();
}

export async function resolvePlateDetection(camera: "entry" | "exit"): Promise<DetectorWireEvent> {
    const recent = getLatestRealtimeDetection(camera);
    let fresh: DetectorWireEvent | undefined;
    try {
        const result = await captureAndRecognize(camera);
        fresh = result.detection;
    } catch (err) {
        console.warn(
            `[AI] Fresh capture failed for ${camera} (${(err as Error).message}), checking recent realtime detections`,
        );
    }

    if (fresh && recent) {
        const cleanFresh = fresh.plate.replace(/[^A-Z0-9]/gi, "");
        const cleanRecent = recent.plate.replace(/[^A-Z0-9]/gi, "");
        const ageMs = Date.now() - Date.parse(recent.timestamp);

        if (
            ageMs < 10_000 &&
            cleanRecent.length > cleanFresh.length &&
            (cleanRecent.startsWith(cleanFresh.slice(0, 3)) || cleanFresh.startsWith(cleanRecent.slice(0, 3)))
        ) {
            console.log(
                `[AI] Preferring more complete recent plate "${recent.plate}" (${cleanRecent.length} chars) over truncated fresh plate "${fresh.plate}" (${cleanFresh.length} chars)`,
            );
            return recent;
        }
        return fresh;
    }
    if (fresh) return fresh;
    if (recent && Date.now() - Date.parse(recent.timestamp) < 30_000) return recent;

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
            if (topPlate) {
                const formatted = formatAsCanonicalPlate(topPlate);
                return {
                    schemaVersion: 1,
                    type: "license_plate_detected",
                    eventId: crypto.randomUUID(),
                    camera,
                    plate: formatted,
                    bbox: { x1: 120, y1: 150, x2: 420, y2: 260 },
                    frame: { width: 640, height: 480 },
                    confidence: Math.min(1, Math.max(0, Number(topConf))),
                    timestamp: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
                };
            }
        }
    } catch {
        // HTTP detector not reachable
    }

    try {
        const cutoff = new Date(Date.now() - 60_000);
        const [recentDb] = await db
            .select()
            .from(plateDetections)
            .where(gte(plateDetections.capturedAt, cutoff))
            .orderBy(desc(plateDetections.capturedAt))
            .limit(1);
        if (recentDb?.plateNumber) {
            return {
                schemaVersion: 1,
                type: "license_plate_detected",
                eventId: crypto.randomUUID(),
                camera,
                plate: formatAsCanonicalPlate(recentDb.plateNumber),
                bbox: { x1: 120, y1: 150, x2: 420, y2: 260 },
                frame: { width: 640, height: 480 },
                confidence: Math.min(1, Math.max(0, Number(recentDb.confidence ?? 0.9))),
                timestamp: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
            };
        }
    } catch {
        // DB not available
    }

    throw new Error("Không nhận diện được biển số xe trước camera");
}
