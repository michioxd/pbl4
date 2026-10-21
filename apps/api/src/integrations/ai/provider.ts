import { z } from "zod";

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

export const detectionProvider: PlateDetectionProvider = new MockDetectionProvider();
