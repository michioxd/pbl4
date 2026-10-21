import { z } from "zod";

export const cameraStreamAccessSchema = z.object({
    protocol: z.literal("webrtc"),
    playbackUrl: z
        .string()
        .url()
        .refine((value) => {
            const u = new URL(value);
            return u.protocol === "https:" && !u.username && !u.password;
        }, "Đường dẫn phát camera không hợp lệ"),
    expiresAt: z.string().datetime().optional(),
    metadata: z.record(z.unknown()).optional(),
});

export const cameraStatusSchema = z.object({
    status: z.enum(["online", "offline", "unknown"]),
    lastSeenAt: z.string().datetime().optional(),
});

export type CameraStreamAccess = z.infer<typeof cameraStreamAccessSchema>;
export type CameraStatus = z.infer<typeof cameraStatusSchema>;

export interface CameraStreamProvider {
    getStreamAccess(cameraId: string): Promise<CameraStreamAccess | null>;
    getCameraStatus(cameraId: string): Promise<CameraStatus>;
}

// ponytail: WebRTC provider; implement when external camera backend URL is known
export class MockCameraProvider implements CameraStreamProvider {
    async getStreamAccess(_cameraId: string): Promise<CameraStreamAccess | null> {
        return null; // explicit: not configured
    }

    async getCameraStatus(_cameraId: string): Promise<CameraStatus> {
        return { status: "unknown" };
    }
}

export const cameraProvider: CameraStreamProvider = new MockCameraProvider();
