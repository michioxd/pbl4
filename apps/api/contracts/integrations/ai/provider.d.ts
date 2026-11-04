import { z } from "zod";
import { type DB } from "../../db/client.ts";
import { type DetectorWireEvent } from "./detector-ws.ts";
export declare const boundingBoxSchema: z.ZodEffects<z.ZodObject<{
    x: z.ZodNumber;
    y: z.ZodNumber;
    width: z.ZodNumber;
    height: z.ZodNumber;
    coordinateSpace: z.ZodDefault<z.ZodLiteral<"normalized">>;
}, "strip", z.ZodTypeAny, {
    width: number;
    height: number;
    x: number;
    y: number;
    coordinateSpace: "normalized";
}, {
    width: number;
    height: number;
    x: number;
    y: number;
    coordinateSpace?: "normalized" | undefined;
}>, {
    width: number;
    height: number;
    x: number;
    y: number;
    coordinateSpace: "normalized";
}, {
    width: number;
    height: number;
    x: number;
    y: number;
    coordinateSpace?: "normalized" | undefined;
}>;
export declare const plateDetectionEventSchema: z.ZodObject<{
    schemaVersion: z.ZodDefault<z.ZodLiteral<1>>;
    eventId: z.ZodString;
    cameraId: z.ZodString;
    capturedAt: z.ZodString;
    plateNumber: z.ZodNullable<z.ZodString>;
    confidence: z.ZodNumber;
    boundingBox: z.ZodEffects<z.ZodObject<{
        x: z.ZodNumber;
        y: z.ZodNumber;
        width: z.ZodNumber;
        height: z.ZodNumber;
        coordinateSpace: z.ZodDefault<z.ZodLiteral<"normalized">>;
    }, "strip", z.ZodTypeAny, {
        width: number;
        height: number;
        x: number;
        y: number;
        coordinateSpace: "normalized";
    }, {
        width: number;
        height: number;
        x: number;
        y: number;
        coordinateSpace?: "normalized" | undefined;
    }>, {
        width: number;
        height: number;
        x: number;
        y: number;
        coordinateSpace: "normalized";
    }, {
        width: number;
        height: number;
        x: number;
        y: number;
        coordinateSpace?: "normalized" | undefined;
    }>;
    snapshotUrl: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    rawPayload: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodUnknown>>;
}, "strip", z.ZodTypeAny, {
    cameraId: string;
    plateNumber: string | null;
    confidence: number;
    boundingBox: {
        width: number;
        height: number;
        x: number;
        y: number;
        coordinateSpace: "normalized";
    };
    capturedAt: string;
    schemaVersion: 1;
    eventId: string;
    snapshotUrl?: string | undefined;
    rawPayload?: Record<string, unknown> | undefined;
}, {
    cameraId: string;
    plateNumber: string | null;
    confidence: number;
    boundingBox: {
        width: number;
        height: number;
        x: number;
        y: number;
        coordinateSpace?: "normalized" | undefined;
    };
    capturedAt: string;
    eventId: string;
    snapshotUrl?: string | undefined;
    schemaVersion?: 1 | undefined;
    rawPayload?: Record<string, unknown> | undefined;
}>;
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
    snapshot: {
        mimeType: "image/jpeg";
        base64: string;
    };
};
export declare function subscribePlatePreviews(listener: (event: PlateDetectionEvent) => void): () => void;
export declare function emitPlatePreview(event: PlateDetectionEvent): void;
export declare class MockDetectionProvider implements PlateDetectionProvider {
    listRecentDetections(_input: DetectionQuery): Promise<PlateDetectionEvent[]>;
    normalizeExternalEvent(payload: unknown): PlateDetectionEvent;
}
export declare function normalizeDetectorEvent(payload: unknown, cameraId: string): PlateDetectionEvent;
export declare class DetectorDetectionProvider implements PlateDetectionProvider {
    private consumer?;
    private db?;
    private url?;
    private readonly cameraCache;
    private readonly previewStats;
    start(dbClient: DB, url: string): void;
    stop(): void;
    ingest(wire: DetectorWireEvent): Promise<void>;
    private publishPreview;
    getLatestDetection(camera: "entry" | "exit"): DetectorWireEvent | undefined;
    captureAndRecognize(camera: "entry" | "exit"): Promise<FreshRecognition>;
    listRecentDetections(input: DetectionQuery): Promise<PlateDetectionEvent[]>;
    normalizeExternalEvent(payload: unknown): PlateDetectionEvent;
}
export declare const detectionProvider: MockDetectionProvider | DetectorDetectionProvider;
export declare function captureAndRecognize(camera: "entry" | "exit"): Promise<FreshRecognition>;
export declare function getLatestRealtimeDetection(camera: "entry" | "exit"): DetectorWireEvent | undefined;
export declare function resolvePlateDetection(camera: "entry" | "exit"): Promise<DetectorWireEvent>;
