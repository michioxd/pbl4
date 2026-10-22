import { Hono } from "hono";
import { cors } from "hono/cors";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { appRouter } from "./trpc/router.ts";
import { createContext } from "./trpc/context.ts";
import { config } from "./config.ts";
import { hardwareController } from "./integrations/devices/hardware-controller.ts";

hardwareController.init();

const app = new Hono();

// app.use("/trpc/*", async (c, next) => {
//     if (c.req.method !== "GET" && c.req.method !== "OPTIONS" /*&& c.req.header("Origin") !== config.frontendOrigin*/) {
//         console.log(`Blocked request from ${c.req.header("Origin")}: ${c.req.method} ${c.req.url}`);
//         return c.json({ error: "Yêu cầu không hợp lệ" }, 403);
//     }
//     await next();
// });
app.use(
    "/trpc/*",
    cors({
        origin: config.frontendOrigin,
        credentials: true,
        allowMethods: ["GET", "POST", "OPTIONS"],
        allowHeaders: ["Content-Type", "x-trpc-source"],
    }),
);

app.all("/trpc/*", async (c) =>
    fetchRequestHandler({
        endpoint: "/trpc",
        req: c.req.raw,
        router: appRouter,
        createContext,
        onError({ error, path }) {
            if (error.code === "INTERNAL_SERVER_ERROR") console.error(`[tRPC] ${path}:`, error);
        },
    }),
);

app.get("/health", (c) => c.json({ ok: true, ts: new Date().toISOString() }));
console.log(`API listening at http://localhost:${config.port}`);
export default { port: config.port, fetch: app.fetch };
