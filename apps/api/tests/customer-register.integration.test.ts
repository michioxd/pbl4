import { afterAll, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { enabled, loadCustomerHarness } from "./customer-helpers.ts";

const harness = enabled ? await loadCustomerHarness() : null;
afterAll(async () => {
    if (harness) await harness.db.$client.end();
});

test.skipIf(!enabled)("register creates a logged-in CUSTOMER and never accepts a client role", async () => {
    const { anonymous, form, cleanup, db, schema } = harness!;
    const { caller, resHeaders } = anonymous();
    const input = form("a");
    const { user } = await caller.auth.register({ ...input, role: "ADMIN", id: "x" } as typeof input);
    try {
        expect(user.role).toBe("CUSTOMER");
        const cookie = resHeaders.get("set-cookie")!;
        expect(cookie).toContain("HttpOnly");
        expect(cookie).toContain("SameSite=Strict");
        const [row] = await db.select().from(schema.users).where(eq(schema.users.id, user.id));
        expect(row!.role).toBe("CUSTOMER");
        expect(row!.phone).toBe(input.phone);
        expect(row!.passwordHash).not.toContain(input.password);
        const logs = await db.select().from(schema.auditLogs).where(eq(schema.auditLogs.resourceId, user.id));
        expect(logs.some((log) => log.action === "auth.register")).toBe(true);
        const login = await anonymous().caller.auth.login({ username: input.username, password: input.password });
        expect(login.user.role).toBe("CUSTOMER");

        const dup = (patch: Partial<typeof input>) => anonymous().caller.auth.register({ ...form("b"), ...patch });
        await expect(dup({ username: input.username.toUpperCase() })).rejects.toThrow("Tên đăng nhập đã được sử dụng");
        await expect(dup({ email: input.email.toUpperCase() })).rejects.toThrow("Email đã được sử dụng");
        await expect(dup({ password: "1234567" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
        await expect(dup({ phone: "abc" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    } finally {
        await cleanup([user.id]);
    }
});

test.skipIf(!enabled)("concurrent registrations of one username create a single account", async () => {
    const { anonymous, form, cleanup } = harness!;
    const input = form("race");
    const results = await Promise.allSettled([
        anonymous().caller.auth.register(input),
        anonymous().caller.auth.register({ ...input, email: `other.${input.email}` }),
    ]);
    const ok = results.filter((r) => r.status === "fulfilled") as PromiseFulfilledResult<{ user: { id: string } }>[];
    expect(ok).toHaveLength(1);
    const failed = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(failed.reason.code).toBe("CONFLICT");
    await cleanup([ok[0]!.value.user.id]);
});

test.skipIf(!enabled)("registration is rate limited per client address", async () => {
    const { anonymous, form, stamp } = harness!;
    const ip = `limit-${stamp}`;
    const bad = { ...form("limit"), username: "admin" }; // always a conflict, so nothing is created
    for (let i = 0; i < 10; i++)
        await expect(anonymous(ip).caller.auth.register(bad)).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(anonymous(ip).caller.auth.register(bad)).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
    await expect(anonymous().caller.auth.register(bad)).rejects.toMatchObject({ code: "CONFLICT" });
});

test.skipIf(!enabled)("admin cannot convert between customer and staff accounts", async () => {
    const { anonymous, as, form, cleanup, db, schema, stamp } = harness!;
    const customer = (await anonymous().caller.auth.register(form("promote"))).user;
    try {
        const [adminRow] = await db.select().from(schema.users).where(eq(schema.users.username, "admin"));
        const admin = as({ id: adminRow!.id, username: "admin", fullName: "Admin", role: "ADMIN" });
        const base = { id: customer.id, username: customer.username, fullName: customer.fullName, isActive: true };
        await expect(admin.admin.saveUser({ ...base, role: "ADMIN" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
        await admin.admin.saveUser({ ...base, role: "CUSTOMER", isActive: false });
        const [row] = await db.select().from(schema.users).where(eq(schema.users.id, customer.id));
        expect(row!.role).toBe("CUSTOMER");
        expect(row!.isActive).toBe(false);
        await expect(
            admin.admin.saveUser({
                username: `x${stamp}`,
                fullName: "X",
                role: "CUSTOMER",
                password: "12345678",
                isActive: true,
            }),
        ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    } finally {
        await cleanup([customer.id]);
    }
});
