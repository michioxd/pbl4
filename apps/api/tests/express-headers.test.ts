import { expect, test } from "bun:test";
import express from "express";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { once } from "node:events";
import { createExpressContext, expressResponseMeta } from "../src/trpc/context.ts";
import { publicProcedure, router } from "../src/trpc/trpc.ts";

test("Express forwards session cookies written to context response headers", async () => {
    const app = express();
    const testRouter = router({
        cookie: publicProcedure.query(({ ctx }) => {
            ctx.resHeaders.append("Set-Cookie", "session=test-token; Path=/; HttpOnly; SameSite=Strict");
            return { ok: true };
        }),
    });
    app.use(
        "/trpc",
        createExpressMiddleware({
            router: testRouter,
            createContext: createExpressContext,
            responseMeta: expressResponseMeta,
        }),
    );
    const server = app.listen(0, "127.0.0.1");
    try {
        await once(server, "listening");
        const address = server.address();
        if (!address || typeof address === "string") throw new Error("Expected TCP address");
        const response = await fetch(`http://127.0.0.1:${address.port}/trpc/cookie`);
        expect(response.status).toBe(200);
        expect(response.headers.get("set-cookie")).toBe("session=test-token; Path=/; HttpOnly; SameSite=Strict");
        expect(await response.json()).toEqual({ result: { data: { ok: true } } });
    } finally {
        await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
    }
});
