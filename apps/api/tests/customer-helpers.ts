import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import type { AuthUser } from "../src/trpc/context.ts";

export const enabled = Boolean(process.env.TEST_DATABASE_URL);
if (enabled) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;

const stamp = Date.now().toString().slice(-8);
let counter = 0;

/** Loaded lazily: the database client must not be imported before DATABASE_URL points at the test database. */
export async function loadCustomerHarness() {
    const [{ appRouter }, schema] = await Promise.all([
        import("../src/trpc/router.ts"),
        import("../src/db/schema/index.ts"),
    ]);
    // Own pool: bun test shares modules between files, and other files close the shared client in afterAll.
    const db = drizzle(postgres(process.env.TEST_DATABASE_URL!, { max: 10 }), { schema });
    const anonymous = (clientIp = `test-${stamp}-${counter++}`) => {
        const resHeaders = new Headers();
        return {
            resHeaders,
            caller: appRouter.createCaller({
                db,
                user: null,
                sessionHash: null,
                clientIp,
                req: new Request("http://localhost/trpc"),
                resHeaders,
            }),
        };
    };
    const as = (user: AuthUser) =>
        appRouter.createCaller({
            db,
            user,
            sessionHash: null,
            req: new Request("http://localhost/trpc"),
            resHeaders: new Headers(),
        });
    const form = (name: string) => {
        const unique = `${name}${stamp}${counter++}`;
        return {
            username: `kh_${unique}`,
            password: "mat-khau-kiem-thu",
            fullName: `Khách ${name}`,
            email: `${unique}@example.test`,
            phone: "0912345678",
        };
    };
    const cleanup = async (ids: string[]) => {
        for (const id of ids) {
            await db.delete(schema.vehicles).where(eq(schema.vehicles.ownerUserId, id));
            await db.delete(schema.auditLogs).where(eq(schema.auditLogs.actorId, id));
            await db.delete(schema.auditLogs).where(eq(schema.auditLogs.resourceId, id));
            await db.delete(schema.users).where(eq(schema.users.id, id));
        }
    };
    return { anonymous, as, form, cleanup, db, schema, stamp };
}
