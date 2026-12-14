import { z } from "zod";
import type { DB } from "../../db/client.ts";
import { type DetectorWireEvent } from "./detector-ws.ts";
export declare const boundingBoxSchema: z.ZodEffects<
    z.ZodObject<
        {
            x: z.ZodNumber;
            y: z.ZodNumber;
            width: z.ZodNumber;
            height: z.ZodNumber;
            coordinateSpace: z.ZodLiteral<"normalized">;
        },
        "strip",
        z.ZodTypeAny,
        {
            width: number;
            height: number;
            x: number;
            y: number;
            coordinateSpace: "normalized";
        },
        {
            width: number;
            height: number;
            x: number;
            y: number;
            coordinateSpace: "normalized";
        }
    >,
    {
        width: number;
        height: number;
        x: number;
        y: number;
        coordinateSpace: "normalized";
    },
    {
        width: number;
        height: number;
        x: number;
        y: number;
        coordinateSpace: "normalized";
    }
>;
export declare const plateDetectionEventSchema: z.ZodObject<
    {
        schemaVersion: z.ZodLiteral<1>;
        eventId: z.ZodString;
        cameraId: z.ZodString;
        capturedAt: z.ZodString;
        plateNumber: z.ZodNullable<z.ZodString>;
        confidence: z.ZodNumber;
        boundingBox: z.ZodNullable<
            z.ZodEffects<
                z.ZodObject<
                    {
                        x: z.ZodNumber;
                        y: z.ZodNumber;
                        width: z.ZodNumber;
                        height: z.ZodNumber;
                        coordinateSpace: z.ZodLiteral<"normalized">;
                    },
                    "strip",
                    z.ZodTypeAny,
                    {
                        width: number;
                        height: number;
                        x: number;
                        y: number;
                        coordinateSpace: "normalized";
                    },
                    {
                        width: number;
                        height: number;
                        x: number;
                        y: number;
                        coordinateSpace: "normalized";
                    }
                >,
                {
                    width: number;
                    height: number;
                    x: number;
                    y: number;
                    coordinateSpace: "normalized";
                },
                {
                    width: number;
                    height: number;
                    x: number;
                    y: number;
                    coordinateSpace: "normalized";
                }
            >
        >;
        snapshotUrl: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    },
    "strip",
    z.ZodTypeAny,
    {
        cameraId: string;
        plateNumber: string | null;
        confidence: number;
        boundingBox: {
            width: number;
            height: number;
            x: number;
            y: number;
            coordinateSpace: "normalized";
        } | null;
        capturedAt: string;
        eventId: string;
        schemaVersion: 1;
        snapshotUrl?: string | undefined;
    },
    {
        cameraId: string;
        plateNumber: string | null;
        confidence: number;
        boundingBox: {
            width: number;
            height: number;
            x: number;
            y: number;
            coordinateSpace: "normalized";
        } | null;
        capturedAt: string;
        eventId: string;
        schemaVersion: 1;
        snapshotUrl?: string | undefined;
    }
>;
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
export declare function subscribePlatePreviews(listener: (event: PlateDetectionEvent) => void): () => void;
export declare class MockDetectionProvider implements PlateDetectionProvider {
    listRecentDetections(_input: DetectionQuery): Promise<PlateDetectionEvent[]>;
    normalizeExternalEvent(payload: unknown): PlateDetectionEvent;
}
export declare function normalizeDetectorEvent(payload: unknown, cameraId: string): PlateDetectionEvent;
export declare class DetectorDetectionProvider implements PlateDetectionProvider {
    private consumer?;
    private db?;
    private readonly cameraCache;
    private readonly previewStats;
    start(db: DB, url: string): void;
    stop(): void;
    ingest(wire: DetectorWireEvent): Promise<void>;
    private publishPreview;
    listRecentDetections(input: DetectionQuery): Promise<PlateDetectionEvent[]>;
    normalizeExternalEvent(payload: unknown): PlateDetectionEvent;
}
export declare const detectionProvider: MockDetectionProvider | DetectorDetectionProvider;
