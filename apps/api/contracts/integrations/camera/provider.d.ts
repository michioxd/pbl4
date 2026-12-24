import { z } from "zod";
export declare const cameraStreamAccessSchema: z.ZodObject<
    {
        protocol: z.ZodLiteral<"websocket">;
        streamUrl: z.ZodEffects<z.ZodString, string, string>;
        expiresAt: z.ZodOptional<z.ZodString>;
        metadata: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodUnknown>>;
    },
    "strip",
    z.ZodTypeAny,
    {
        protocol: "websocket";
        streamUrl: string;
        expiresAt?: string | undefined;
        metadata?: Record<string, unknown> | undefined;
    },
    {
        protocol: "websocket";
        streamUrl: string;
        expiresAt?: string | undefined;
        metadata?: Record<string, unknown> | undefined;
    }
>;
export declare const cameraStatusSchema: z.ZodObject<
    {
        status: z.ZodEnum<["online", "offline", "unknown"]>;
        lastSeenAt: z.ZodOptional<z.ZodString>;
    },
    "strip",
    z.ZodTypeAny,
    {
        status: "unknown" | "online" | "offline";
        lastSeenAt?: string | undefined;
    },
    {
        status: "unknown" | "online" | "offline";
        lastSeenAt?: string | undefined;
    }
>;
export type CameraStreamAccess = z.infer<typeof cameraStreamAccessSchema>;
export type CameraStatus = z.infer<typeof cameraStatusSchema>;
export declare function cameraRelayStreamUrl(cameraId: string): string;
export interface CameraStreamProvider {
    getStreamAccess(cameraId: string): Promise<CameraStreamAccess | null>;
    getCameraStatus(cameraId: string): Promise<CameraStatus>;
}
export declare class MockCameraProvider implements CameraStreamProvider {
    getStreamAccess(_cameraId: string): Promise<CameraStreamAccess | null>;
    getCameraStatus(_cameraId: string): Promise<CameraStatus>;
}
export declare class RustCameraProvider implements CameraStreamProvider {
    private readonly baseUrl;
    getStreamAccess(cameraId: string): Promise<CameraStreamAccess | null>;
    getCameraStatus(cameraId: string): Promise<CameraStatus>;
}
export declare const cameraProvider: CameraStreamProvider;
