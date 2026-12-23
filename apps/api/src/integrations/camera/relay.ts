import { eq } from "drizzle-orm";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import WebSocket, { WebSocketServer } from "ws";
import { z } from "zod";
import { config } from "../../config.ts";
import { cameras } from "../../db/schema/index.ts";
import { createWebSocketContext } from "../../trpc/context.ts";
import { cameraRelayStreamUrl } from "./provider.ts";

const viewers = new WebSocketServer({ noServer: true, maxPayload: 256 });
const cameraIdSchema = z.string().uuid();

function relayFrames(viewer: WebSocket, url: string, token: string) {
    const source = new WebSocket(url, {
        headers: { Authorization: `Bearer ${token}` },
        handshakeTimeout: 5000,
        perMessageDeflate: false,
    });
    source.on("message", (data, binary) => {
        // Drop stale frames instead of buffering them for slow viewers.
        if (binary && viewer.readyState === WebSocket.OPEN && viewer.bufferedAmount === 0) {
            viewer.send(data, { binary: true }, (error) => {
                if (error) viewer.terminate();
            });
        }
    });
    source.on("error", () => viewer.terminate());
    source.on("close", () => viewer.terminate());
    viewer.on("error", () => source.terminate());
    viewer.on("close", () => source.terminate());
}

export async function handleCameraUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer) {
    const reject = (status: string) => {
        if (!socket.destroyed) socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    };
    const destroyOnError = () => socket.destroy();
    socket.on("error", destroyOnError);
    try {
        const origin = req.headers.origin;
        if (origin !== config.frontendOrigin && (config.production || origin !== `http://${req.headers.host}`)) {
            return reject("403 Forbidden");
        }
        const id = cameraIdSchema.safeParse(req.url?.match(/^\/trpc\/camera\/live\/([^/?]+)$/)?.[1]);
        const token = config.cameraRelayToken;
        if (!id.success || config.cameraMode !== "rust" || !token) return reject("404 Not Found");

        const { db, user } = await createWebSocketContext(req);
        if (!user) return reject("401 Unauthorized");
        if (user.role !== "ADMIN" && user.role !== "OPERATOR" && user.role !== "VIEWER") {
            return reject("403 Forbidden");
        }
        const [camera] = await db.select().from(cameras).where(eq(cameras.id, id.data));
        if (!camera?.isActive) return reject("404 Not Found");
        if (socket.destroyed) return;

        const url = cameraRelayStreamUrl(camera.providerCameraId ?? camera.id);
        viewers.handleUpgrade(req, socket, head, (viewer) => {
            socket.off("error", destroyOnError);
            try {
                relayFrames(viewer, url, token);
            } catch {
                viewer.terminate();
            }
        });
    } catch {
        reject("500 Internal Server Error");
    }
}
