import { z } from "zod";
export declare const cameraStreamAccessSchema: z.ZodObject<{
    protocol: z.ZodLiteral<"webrtc">;
    playbackUrl: z.ZodEffects<z.ZodString, string, string>;
    expiresAt: z.ZodOptional<z.ZodString>;
    metadata: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodUnknown>>;
}, "strip", z.ZodTypeAny, {
    protocol: "webrtc";
    playbackUrl: string;
    expiresAt?: string | undefined;
    metadata?: Record<string, unknown> | undefined;
}, {
    protocol: "webrtc";
    playbackUrl: string;
    expiresAt?: string | undefined;
    metadata?: Record<string, unknown> | undefined;
}>;
export declare const cameraStatusSchema: z.ZodObject<{
    status: z.ZodEnum<["online", "offline", "unknown"]>;
    lastSeenAt: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    status: "online" | "unknown" | "offline";
    lastSeenAt?: string | undefined;
}, {
    status: "online" | "unknown" | "offline";
    lastSeenAt?: string | undefined;
}>;
export type CameraStreamAccess = z.infer<typeof cameraStreamAccessSchema>;
export type CameraStatus = z.infer<typeof cameraStatusSchema>;
export interface CameraStreamProvider {
    getStreamAccess(cameraId: string): Promise<CameraStreamAccess | null>;
    getCameraStatus(cameraId: string): Promise<CameraStatus>;
}
export declare class MockCameraProvider implements CameraStreamProvider {
    getStreamAccess(_cameraId: string): Promise<CameraStreamAccess | null>;
    getCameraStatus(_cameraId: string): Promise<CameraStatus>;
}
export declare const cameraProvider: CameraStreamProvider;
