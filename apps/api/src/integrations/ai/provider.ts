import { z } from "zod";
import { and, desc, eq, gte, lte, or } from "drizzle-orm";
import { config } from "../../config.ts";
import type { DB } from "../../db/client.ts";
import { cameras, plateDetections } from "../../db/schema/index.ts";
import { DetectorWsConsumer, detectorWireSchema, type DetectorWireEvent } from "./detector-ws.ts";
import { handleGateDetection } from "../../modules/sessions/gate-workflow.ts";

export const boundingBoxSchema = z
    .object({
        x: z.number().min(0).max(1),
        y: z.number().min(0).max(1),
        width: z.number().positive().max(1),
        height: z.number().positive().max(1),
        coordinateSpace: z.literal("normalized"),
    })
    .refine((b) => b.x + b.width <= 1 && b.y + b.height <= 1, "Khung nhận diện nằm ngoài ảnh");

export const plateDetectionEventSchema = z.object({
    schemaVersion: z.literal(1),
    eventId: z.string().min(1).max(128),
    cameraId: z.string().uuid(),
    capturedAt: z.string().datetime(),
    plateNumber: z.string().max(20).nullable(),
    confidence: z.number().min(0).max(1),
    boundingBox: boundingBoxSchema.nullable(),
    snapshotUrl: z
        .string()
        .url()
        .refine((value) => {
            const u = new URL(value);
            return u.protocol === "https:" && !u.username && !u.password;
        }, "Đường dẫn ảnh không hợp lệ")
        .optional(),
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

const previewSubscribers = new Set<(event: PlateDetectionEvent) => void>();
export function subscribePlatePreviews(listener: (event: PlateDetectionEvent) => void): () => void {
    previewSubscribers.add(listener);
    return () => previewSubscribers.delete(listener);
}

// ponytail: AI backend adapter; implement when external AI backend protocol is known
export class MockDetectionProvider implements PlateDetectionProvider {
    async listRecentDetections(_input: DetectionQuery): Promise<PlateDetectionEvent[]> {
        return []; // explicit: not configured
    }

    normalizeExternalEvent(payload: unknown): PlateDetectionEvent {
        // Validates external payload strictly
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
    private readonly cameraCache = new Map<string, { id: string }>();
    private readonly previewStats = new Map<string, { count: number; loggedAt: number }>();

    start(db: DB, url: string): void {
        if (this.consumer) return;
        this.db = db;
        this.consumer = new DetectorWsConsumer(url, (wire) => this.publishPreview(wire));
        this.consumer.start();
    }

    stop(): void {
        this.consumer?.stop();
        this.consumer = undefined;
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
        void handleGateDetection(wire).catch((error) => console.error("[GATE] detection workflow failed:", error));
        for (const listener of previewSubscribers) {
            try {
                listener(event);
            } catch (err) {
                console.error("[detector-preview] Listener error:", err);
            }
        }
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
