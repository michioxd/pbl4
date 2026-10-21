import { z } from "zod";
export declare const boundingBoxSchema: z.ZodEffects<z.ZodObject<{
    x: z.ZodNumber;
    y: z.ZodNumber;
    width: z.ZodNumber;
    height: z.ZodNumber;
    coordinateSpace: z.ZodLiteral<"normalized">;
}, "strip", z.ZodTypeAny, {
    x: number;
    y: number;
    width: number;
    height: number;
    coordinateSpace: "normalized";
}, {
    x: number;
    y: number;
    width: number;
    height: number;
    coordinateSpace: "normalized";
}>, {
    x: number;
    y: number;
    width: number;
    height: number;
    coordinateSpace: "normalized";
}, {
    x: number;
    y: number;
    width: number;
    height: number;
    coordinateSpace: "normalized";
}>;
export declare const plateDetectionEventSchema: z.ZodObject<{
    schemaVersion: z.ZodLiteral<1>;
    eventId: z.ZodString;
    cameraId: z.ZodString;
    capturedAt: z.ZodString;
    plateNumber: z.ZodNullable<z.ZodString>;
    confidence: z.ZodNumber;
    boundingBox: z.ZodNullable<z.ZodEffects<z.ZodObject<{
        x: z.ZodNumber;
        y: z.ZodNumber;
        width: z.ZodNumber;
        height: z.ZodNumber;
        coordinateSpace: z.ZodLiteral<"normalized">;
    }, "strip", z.ZodTypeAny, {
        x: number;
        y: number;
        width: number;
        height: number;
        coordinateSpace: "normalized";
    }, {
        x: number;
        y: number;
        width: number;
        height: number;
        coordinateSpace: "normalized";
    }>, {
        x: number;
        y: number;
        width: number;
        height: number;
        coordinateSpace: "normalized";
    }, {
        x: number;
        y: number;
        width: number;
        height: number;
        coordinateSpace: "normalized";
    }>>;
    snapshotUrl: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
}, "strip", z.ZodTypeAny, {
    cameraId: string;
    plateNumber: string | null;
    confidence: number;
    boundingBox: {
        x: number;
        y: number;
        width: number;
        height: number;
        coordinateSpace: "normalized";
    } | null;
    capturedAt: string;
    schemaVersion: 1;
    eventId: string;
    snapshotUrl?: string | undefined;
}, {
    cameraId: string;
    plateNumber: string | null;
    confidence: number;
    boundingBox: {
        x: number;
        y: number;
        width: number;
        height: number;
        coordinateSpace: "normalized";
    } | null;
    capturedAt: string;
    schemaVersion: 1;
    eventId: string;
    snapshotUrl?: string | undefined;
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
export declare class MockDetectionProvider implements PlateDetectionProvider {
    listRecentDetections(_input: DetectionQuery): Promise<PlateDetectionEvent[]>;
    normalizeExternalEvent(payload: unknown): PlateDetectionEvent;
}
export declare const detectionProvider: PlateDetectionProvider;
