import express from "express";
import cors from "cors";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { applyWSSHandler } from "@trpc/server/adapters/ws";
import { WebSocketServer } from "ws";
import { appRouter } from "./trpc/router.ts";
import { createExpressContext, createWebSocketContext, expressResponseMeta } from "./trpc/context.ts";
import { config } from "./config.ts";
import { detectionProvider, DetectorDetectionProvider } from "./integrations/ai/provider.ts";
import { hardwareController } from "./integrations/devices/hardware-controller.ts";
import { db } from "./db/client.ts";

hardwareController.init();

const app = express();

app.use(
    cors({
        origin: config.frontendOrigin,
        credentials: true,
        methods: ["GET", "POST", "OPTIONS"],
        allowedHeaders: ["Content-Type", "x-trpc-source"],
    }),
);
app.use(
    "/trpc",
    createExpressMiddleware({
        router: appRouter,
        createContext: createExpressContext,
        responseMeta: expressResponseMeta,
        onError({ error, path }) {
            if (error.code === "INTERNAL_SERVER_ERROR") console.error(`[tRPC] ${path}:`, error);
        },
    }),
);
app.get("/health", (_req, res) => res.json({ ok: true, ts: new Date().toISOString() }));
app.get("/", (_req, res) =>
    res.json({
        service: "PBL4 Smart Parking API",
        status: "running",
        frontend: config.frontendOrigin,
        endpoints: { trpc: "/trpc", health: "/health" },
        ts: new Date().toISOString(),
    }),
);

const server = app.listen(config.port, () => {
    console.log(`API listening at http://localhost:${config.port}`);
    console.log(`tRPC WebSocket listening at ws://localhost:${config.port}/trpc`);
});

const wss = new WebSocketServer({ noServer: true });
applyWSSHandler({
    wss,
    router: appRouter,
    createContext: ({ req }) => createWebSocketContext(req),
    keepAlive: { enabled: true, pingMs: 30000, pongWaitMs: 5000 },
});
server.on("upgrade", (req, socket, head) => {
    if (req.url?.startsWith("/trpc")) {
        wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
    } else {
        socket.destroy();
    }
});

if (detectionProvider instanceof DetectorDetectionProvider && config.detectorWsUrl) {
    const detector = detectionProvider;
    detector.start(db, config.detectorWsUrl);
    server.on("close", () => detector.stop());
}

export default server;
