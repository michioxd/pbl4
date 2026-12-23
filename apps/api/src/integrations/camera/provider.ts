import { z } from "zod";
import { config } from "../../config.ts";

export const cameraStreamAccessSchema = z.object({
    protocol: z.literal("websocket"),
    streamUrl: z.string().refine((value) => /^\/trpc\/camera\/live\/[\da-f-]+$/i.test(value)),
    expiresAt: z.string().datetime().optional(),
    metadata: z.record(z.unknown()).optional(),
});

export const cameraStatusSchema = z.object({
    status: z.enum(["online", "offline", "unknown"]),
    lastSeenAt: z.string().datetime().optional(),
});

export type CameraStreamAccess = z.infer<typeof cameraStreamAccessSchema>;
export type CameraStatus = z.infer<typeof cameraStatusSchema>;

const canonicalCameraId = (cameraId: string) => {
    if (cameraId === "seed-camera-entry") return "camera-entry";
    if (cameraId === "seed-camera-exit") return "camera-exit";
    return cameraId;
};

export function cameraRelayStreamUrl(cameraId: string): string {
    return `${config.cameraRelayUrl.replace(/\/+$/, "").replace(/^http/, "ws")}/feed/${encodeURIComponent(canonicalCameraId(cameraId))}/live`;
}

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

export class RustCameraProvider implements CameraStreamProvider {
    private readonly baseUrl = config.cameraRelayUrl.replace(/\/+$/, "");

    async getStreamAccess(cameraId: string): Promise<CameraStreamAccess | null> {
        if (!config.cameraRelayToken) return null;
        return cameraStreamAccessSchema.parse({
            protocol: "websocket",
            streamUrl: `/trpc/camera/live/${cameraId}`,
        });
    }

    async getCameraStatus(cameraId: string): Promise<CameraStatus> {
        if (!config.cameraRelayToken) return { status: "unknown" };
        try {
            const response = await fetch(`${this.baseUrl}/metrics`, {
                signal: AbortSignal.timeout(2000),
            });
            if (!response.ok) return { status: "offline" };
            const metrics = await response.text();
            const active = metrics.match(/^active_cameras\s+(\d+)$/m)?.[1];
            return { status: active && Number(active) > 0 ? "online" : "offline" };
        } catch {
            return { status: "offline" };
        }
    }
}

export const cameraProvider: CameraStreamProvider =
    config.cameraMode === "rust" ? new RustCameraProvider() : new MockCameraProvider();
