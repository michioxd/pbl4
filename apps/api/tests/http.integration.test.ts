import { expect, test } from "bun:test";
const enabled = Boolean(process.env.TEST_API_URL && process.env.TEST_ADMIN_PASSWORD);
test.skipIf(!enabled)("HTTP cookie login, authorization, CSRF and logout", async () => {
    const base = process.env.TEST_API_URL!;
    const origin = process.env.FRONTEND_ORIGIN ?? "http://localhost:5173";
    const login = await fetch(`${base}/trpc/auth.login`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: origin },
        body: JSON.stringify({ username: "admin", password: process.env.TEST_ADMIN_PASSWORD }),
    });
    expect(login.status).toBe(200);
    const setCookie = login.headers.get("set-cookie")!;
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Strict");
    const result = (await login.json()) as { result: { data: { user: { username: string }; token?: string } } };
    expect(result.result.data.user.username).toBe("admin");
    expect(result.result.data.token).toBeUndefined();
    const cookie = setCookie.split(";")[0]!;
    expect((await fetch(`${base}/trpc/auth.me`, { headers: { Cookie: cookie } })).status).toBe(200);
    expect((await fetch(`${base}/trpc/dashboard.summary`, { headers: { Cookie: cookie } })).status).toBe(200);
    const report = encodeURIComponent(
        JSON.stringify({ from: "2026-10-01T00:00:00+07:00", to: "2026-10-31T23:59:59+07:00" }),
    );
    expect((await fetch(`${base}/trpc/analytics.report?input=${report}`, { headers: { Cookie: cookie } })).status).toBe(
        200,
    );
    expect(
        (
            await fetch(`${base}/trpc/auth.logout`, {
                method: "POST",
                headers: { Cookie: cookie, Origin: "https://untrusted.invalid" },
            })
        ).status,
    ).toBe(403);
    const logout = await fetch(`${base}/trpc/auth.logout`, {
        method: "POST",
        headers: { Cookie: cookie, Origin: origin, "Content-Type": "application/json" },
        body: "null",
    });
    expect(logout.status).toBe(200);
    expect(logout.headers.get("set-cookie")).toContain("Max-Age=0");
    expect((await fetch(`${base}/trpc/auth.me`, { headers: { Cookie: cookie } })).status).toBe(401);
    expect((await fetch(`${base}/trpc/auth.me`, { headers: { Cookie: "session=%malformed" } })).status).toBe(401);
});
