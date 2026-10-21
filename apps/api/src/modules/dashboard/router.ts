import { z } from "zod";
import { router, protectedProcedure } from "../../trpc/trpc.ts";
import { parkingLots, parkingSpaces, parkingSessions, payments, gates, devices } from "../../db/schema/index.ts";
import { count, sum, eq, gte, and, sql } from "drizzle-orm";

export const dashboardRouter = router({
    summary: protectedProcedure.query(async ({ ctx }) => {
        const today = new Date();
        const day = new Intl.DateTimeFormat("en-CA", {
            timeZone: "Asia/Ho_Chi_Minh",
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
        }).format(today);
        const startOfDay = new Date(`${day}T00:00:00+07:00`);

        const [spaces, activeSessions, todaySessions, todayRevenue, gateStats, deviceStats] = await Promise.all([
            ctx.db
                .select({
                    total: count(parkingSpaces.id),
                    available: sql<number>`count(*) filter (where status = 'AVAILABLE')`,
                    occupied: sql<number>`count(*) filter (where status = 'OCCUPIED')`,
                })
                .from(parkingSpaces),

            ctx.db
                .select({ total: count(parkingSessions.id) })
                .from(parkingSessions)
                .where(sql`${parkingSessions.status} IN ('PARKED','AWAITING_PAYMENT','PAID','EXITING','DISPUTED')`),

            ctx.db
                .select({ total: count(parkingSessions.id) })
                .from(parkingSessions)
                .where(gte(parkingSessions.entryTime, startOfDay)),

            ctx.db
                .select({ total: sum(payments.amountVnd) })
                .from(payments)
                .where(and(eq(payments.status, "PAID"), gte(payments.processedAt, startOfDay))),

            ctx.db
                .select({ total: count(gates.id), active: sql<number>`count(*) filter (where is_active = true)` })
                .from(gates),

            ctx.db
                .select({ total: count(devices.id), online: sql<number>`count(*) filter (where status = 'ONLINE')` })
                .from(devices),
        ]);

        return {
            spaces: spaces[0] ?? { total: 0, available: 0, occupied: 0 },
            activeSessions: Number(activeSessions[0]?.total ?? 0),
            todaySessions: Number(todaySessions[0]?.total ?? 0),
            todayExits: Number(
                (
                    await ctx.db
                        .select({ total: count() })
                        .from(parkingSessions)
                        .where(and(eq(parkingSessions.status, "COMPLETED"), gte(parkingSessions.exitTime, startOfDay)))
                )[0]?.total ?? 0,
            ),
            todayRevenueVnd: Number(todayRevenue[0]?.total ?? 0),
            gates: gateStats[0] ?? { total: 0, active: 0 },
            devices: deviceStats[0] ?? { total: 0, online: 0 },
        };
    }),
});
