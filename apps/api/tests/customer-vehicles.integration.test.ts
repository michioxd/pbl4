import { afterAll, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { enabled, loadCustomerHarness } from "./customer-helpers.ts";

const harness = enabled ? await loadCustomerHarness() : null;
afterAll(async () => {
    if (harness) await harness.db.$client.end();
});

const base = Date.now() % 80000;
const plate = (n: number) => `${10 + (Date.now() % 80)}A-${10000 + ((base + n) % 80000)}`;

test.skipIf(!enabled)("customers manage only their own vehicles and sessions", async () => {
    const { anonymous, as, form, cleanup, db, schema, stamp } = harness!;
    const a = (await anonymous().caller.auth.register(form("own"))).user;
    const b = (await anonymous().caller.auth.register(form("other"))).user;
    const sessionIds: string[] = [];
    const [p1, p2, p3, p4, p5] = [plate(1), plate(2), plate(3), plate(4), plate(5)];
    try {
        const alice = as(a);
        const bob = as(b);
        const added = await alice.customer.addVehicle({ licensePlate: p1, vehicleType: "CAR" });
        const [row] = await db.select().from(schema.vehicles).where(eq(schema.vehicles.id, added.id));
        expect(row!.ownerUserId).toBe(a.id);
        expect(row!.ownerName).toBe(a.fullName);

        // A client-supplied owner is ignored.
        const spoof = await alice.customer.addVehicle({
            licensePlate: p2,
            vehicleType: "CAR",
            ownerUserId: b.id,
        } as never);
        expect((await db.select().from(schema.vehicles).where(eq(schema.vehicles.id, spoof.id)))[0]!.ownerUserId).toBe(
            a.id,
        );
        expect(await bob.customer.myVehicles()).toHaveLength(0);
        expect(await alice.customer.myVehicles()).toHaveLength(2);
        expect(Object.keys((await alice.customer.myVehicles())[0]!)).not.toContain("notes");

        // IDOR: the other customer gets the same answer as for a missing vehicle.
        const update = { id: added.id, licensePlate: p3, vehicleType: "MOTORBIKE" as const };
        await expect(bob.customer.updateVehicle(update)).rejects.toMatchObject({ code: "NOT_FOUND" });
        await expect(bob.customer.removeVehicle({ id: added.id })).rejects.toMatchObject({ code: "NOT_FOUND" });

        // The same plate in another spelling is refused without revealing the owner.
        const refused = await bob.customer
            .addVehicle({ licensePlate: p1.replace("-", ".").toLowerCase(), vehicleType: "CAR" })
            .catch((error) => error);
        expect(refused.code).toBe("CONFLICT");
        expect(refused.message).not.toContain(a.fullName);
        await expect(
            alice.customer.addVehicle({ licensePlate: "KHONGHOPLE", vehicleType: "CAR" }),
        ).rejects.toMatchObject({
            code: "BAD_REQUEST",
        });
        const raced = await Promise.allSettled([
            alice.customer.addVehicle({ licensePlate: p4, vehicleType: "CAR" }),
            bob.customer.addVehicle({ licensePlate: p4, vehicleType: "CAR" }),
        ]);
        expect(raced.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
        expect((raced.find((r) => r.status === "rejected") as PromiseRejectedResult).reason.code).toBe("CONFLICT");

        await alice.customer.updateVehicle(update);
        expect((await db.select().from(schema.vehicles).where(eq(schema.vehicles.id, added.id)))[0]!.vehicleType).toBe(
            "MOTORBIKE",
        );

        // Sessions match on vehicle_id only: a visitor session with the same plate text stays private.
        const [lot] = await db.select().from(schema.parkingLots).limit(1);
        const insertSession = async (vehicleId: string | null, status: "PARKED" | "COMPLETED") => {
            const [session] = await db
                .insert(schema.parkingSessions)
                .values({ lotId: lot!.id, vehicleId, licensePlate: p3, status })
                .returning({ id: schema.parkingSessions.id });
            sessionIds.push(session!.id);
            return session!.id;
        };
        await insertSession(null, "COMPLETED");
        const active = await insertSession(added.id, "PARKED");
        expect((await bob.customer.mySessions({})).total).toBe(0);
        const mine = await alice.customer.mySessions({});
        expect(mine.items.map((s) => s.id)).toEqual([active]);
        expect(Object.keys(mine.items[0]!)).not.toContain("notes");
        expect((await alice.customer.mySessions({ activeOnly: true })).total).toBe(1);

        // Parked vehicles are locked; finished ones are hidden, not deleted, and keep history and tags.
        await expect(alice.customer.removeVehicle({ id: added.id })).rejects.toMatchObject({ code: "CONFLICT" });
        await db
            .update(schema.parkingSessions)
            .set({ status: "COMPLETED" })
            .where(eq(schema.parkingSessions.id, active));
        await db.insert(schema.rfidTags).values({ vehicleId: added.id, tagCode: `TAG${stamp}` });
        await expect(alice.customer.updateVehicle({ ...update, licensePlate: p5 })).rejects.toMatchObject({
            code: "CONFLICT",
        });
        await alice.customer.removeVehicle({ id: added.id });
        expect((await alice.customer.myVehicles()).some((v) => v.id === added.id)).toBe(false);
        expect((await alice.customer.mySessions({})).total).toBe(1);
        expect(await db.select().from(schema.rfidTags).where(eq(schema.rfidTags.vehicleId, added.id))).toHaveLength(1);
        await expect(bob.customer.addVehicle({ licensePlate: p3, vehicleType: "CAR" })).rejects.toMatchObject({
            code: "CONFLICT",
        });
        await alice.customer.addVehicle({ licensePlate: p3, vehicleType: "CAR" });
        expect((await alice.customer.myVehicles()).some((v) => v.id === added.id)).toBe(true);

        // A vehicle with no history is deleted; a blacklisted one cannot be removed to escape the block.
        await alice.customer.removeVehicle({ id: spoof.id });
        expect(await db.select().from(schema.vehicles).where(eq(schema.vehicles.id, spoof.id))).toHaveLength(0);
        await db.update(schema.vehicles).set({ status: "BLACKLISTED" }).where(eq(schema.vehicles.id, added.id));
        await expect(alice.customer.removeVehicle({ id: added.id })).rejects.toMatchObject({ code: "CONFLICT" });
    } finally {
        for (const id of sessionIds) await db.delete(schema.parkingSessions).where(eq(schema.parkingSessions.id, id));
        await cleanup([a.id, b.id]);
    }
});
