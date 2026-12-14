import { describe, expect, test } from "bun:test";
import { db } from "../src/db/client.ts";
import { appRouter } from "../src/trpc/router.ts";
import type { AuthUser, Context } from "../src/trpc/context.ts";

// Every check is rejected by middleware before input parsing or any query, so no database is needed.
const callerFor = (role: AuthUser["role"] | null) =>
    appRouter.createCaller({
        db,
        user: role && { id: "00000000-0000-4000-8000-000000000099", username: "test", fullName: "Test", role },
        sessionHash: null,
        req: new Request("http://localhost/trpc"),
        resHeaders: new Headers(),
    } satisfies Context);

const call = async (caller: ReturnType<typeof callerFor>, path: string) => {
    let target: unknown = caller;
    for (const part of path.split(".")) target = (target as Record<string, unknown>)[part];
    try {
        await (target as (input?: unknown) => Promise<unknown>)(undefined);
        return "OK";
    } catch (error) {
        return (error as { code?: string }).code ?? "UNKNOWN";
    }
};

const allPaths = Object.keys(appRouter._def.procedures);
const publicPaths = allPaths.filter((path) => ["auth.login", "auth.register"].includes(path));
const authenticatedPaths = ["auth.me", "auth.logout"];
const customerPaths = allPaths.filter((path) => path.startsWith("customer."));
const staffPaths = allPaths.filter(
    (path) => !publicPaths.includes(path) && !authenticatedPaths.includes(path) && !customerPaths.includes(path),
);

describe("role separation", () => {
    test("the router exposes the expected staff endpoints", () => {
        for (const path of ["dashboard.summary", "sessions.list", "gates.stream", "devices.onUpdate", "vehicles.get"])
            expect(staffPaths).toContain(path);
    });

    test.each(staffPaths)("CUSTOMER is forbidden from %s", async (path) => {
        expect(await call(callerFor("CUSTOMER"), path)).toBe("FORBIDDEN");
    });

    test.each(staffPaths)("anonymous is unauthorized for %s", async (path) => {
        expect(await call(callerFor(null), path)).toBe("UNAUTHORIZED");
    });

    test.each(
        customerPaths.flatMap((path) =>
            (["ADMIN", "OPERATOR", "VIEWER"] as const).map((role) => [role, path] as const),
        ),
    )("%s is forbidden from %s", async (role, path) => {
        expect(await call(callerFor(role), path)).toBe("FORBIDDEN");
    });

    test("an unlisted role cannot pass the operator allow-list", async () => {
        expect(await call(callerFor("CUSTOMER"), "devices.command")).toBe("FORBIDDEN");
        expect(await call(callerFor("VIEWER"), "devices.command")).toBe("FORBIDDEN");
    });

    test("staff roles still pass the staff check", async () => {
        for (const role of ["ADMIN", "OPERATOR", "VIEWER"] as const)
            expect(await call(callerFor(role), "sessions.get")).toBe("BAD_REQUEST"); // past auth, rejected by input
    });
});
