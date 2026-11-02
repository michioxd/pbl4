import WebSocket from "ws";
import { z } from "zod";

export const detectorWireSchema = z
    .object({
        schemaVersion: z.literal(1),
        type: z.literal("license_plate_detected"),
        eventId: z.string().uuid(),
        camera: z.enum(["entry", "exit"]),
        plate: z.string().regex(/^[1-9]\d[A-Z]{1,2}-\d{4,5}$/),
        bbox: z
            .object({
                x1: z.number().int().nonnegative(),
                y1: z.number().int().nonnegative(),
                x2: z.number().int().positive(),
                y2: z.number().int().positive(),
            })
            .strict(),
        frame: z.object({ width: z.number().int().positive(), height: z.number().int().positive() }).strict(),
        confidence: z.number().min(0).max(1).optional(),
        timestamp: z.string().datetime({ offset: false }),
    })
    .strict()
    .refine(
        ({ bbox, frame }) =>
            bbox.x1 < bbox.x2 && bbox.x2 <= frame.width && bbox.y1 < bbox.y2 && bbox.y2 <= frame.height,
        "Bounding box must fit inside frame",
    );

export type DetectorWireEvent = z.infer<typeof detectorWireSchema>;

const log = (level: "info" | "warn" | "error", msg: string, ...args: unknown[]) =>
    console[level](`[detector-ws] ${msg}`, ...args);

// ponytail: keep only the latest 100 wire events for diagnostics; add a durable queue when replay is required.
export class DetectorWsConsumer {
    readonly recent: DetectorWireEvent[] = [];
    private socket?: WebSocket;
    private timer?: ReturnType<typeof setTimeout>;
    private running = false;
    private readonly url: string;
    private readonly onDetection?: (event: DetectorWireEvent) => unknown;
    private readonly retryMs: number;

    constructor(
        url: string,
        onDetection?: (event: DetectorWireEvent) => unknown,
        retryMs = 1000,
    ) {
        this.url = url;
        this.onDetection = onDetection;
        this.retryMs = retryMs;
    }

    start(): void {
        if (this.running) return;
        this.running = true;
        log("info", "Starting consumer → %s", this.url);
        this.connect();
    }

    stop(): void {
        this.running = false;
        if (this.timer) clearTimeout(this.timer);
        this.timer = undefined;
        this.socket?.terminate();
        this.socket = undefined;
        log("info", "Consumer stopped");
    }

    private connect(): void {
        if (!this.running) return;
        log("info", "Connecting to %s", this.url);
        const socket = new WebSocket(this.url, { maxPayload: 16 * 1024 });
        this.socket = socket;
        socket.on("open", () => log("info", "Connected to detector"));
        socket.on("message", (data, isBinary) => {
            if (isBinary) return;
            let payload: unknown;
            try {
                payload = JSON.parse(data.toString());
            } catch {
                log("warn", "Received non-JSON message, ignoring");
                return;
            }
            const parsed = detectorWireSchema.safeParse(payload);
            if (!parsed.success) {
                log("warn", "Invalid wire event: %s", parsed.error.issues.map((i) => i.message).join("; "));
                return;
            }
            // log("info", "[%s] %s (confidence=%s)", parsed.data.camera, parsed.data.plate, parsed.data.confidence ?? "N/A");
            this.recent.push(parsed.data);
            if (this.recent.length > 100) this.recent.shift();
            try {
                Promise.resolve(this.onDetection?.(parsed.data)).catch((error) => {
                    log("error", "Callback failed:", error);
                });
            } catch (error) {
                log("error", "Callback threw:", error);
            }
        });
        socket.on("error", (error) => log("warn", "WebSocket error: %s", error.message));
        socket.on("close", (code) => {
            log("warn", "Disconnected (code=%d), reconnecting in %dms", code, this.retryMs);
            if (this.socket !== socket || !this.running) return;
            this.socket = undefined;
            this.timer = setTimeout(() => {
                this.timer = undefined;
                this.connect();
            }, this.retryMs);
        });
    }
}
