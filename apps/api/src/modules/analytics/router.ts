import { z } from "zod";
import { sql } from "drizzle-orm";
import { router, protectedProcedure } from "../../trpc/trpc.ts";

export const analyticsRouter = router({
    report: protectedProcedure
        .input(
            z
                .object({ from: z.string().datetime({ offset: true }), to: z.string().datetime({ offset: true }) })
                .refine((i) => new Date(i.from) <= new Date(i.to), "Khoảng ngày không hợp lệ"),
        )
        .query(async ({ ctx, input }) => {
            const from = new Date(input.from).toISOString(),
                to = new Date(input.to).toISOString();
            const daily = await ctx.db.execute<{
                date: string;
                sessions: number;
                exits: number;
                revenueVnd: number;
                occupancy: number;
            }>(sql`
     WITH days AS (SELECT generate_series((${from}::timestamptz AT TIME ZONE 'Asia/Ho_Chi_Minh')::date,(${to}::timestamptz AT TIME ZONE 'Asia/Ho_Chi_Minh')::date,'1 day')::date AS day)
     SELECT day::text AS date,
       (SELECT count(*)::int FROM parking_sessions s WHERE s.entry_time BETWEEN ${from} AND ${to} AND (s.entry_time AT TIME ZONE 'Asia/Ho_Chi_Minh')::date=day) AS sessions,
       (SELECT count(*)::int FROM parking_sessions s WHERE s.exit_time BETWEEN ${from} AND ${to} AND s.status='COMPLETED' AND (s.exit_time AT TIME ZONE 'Asia/Ho_Chi_Minh')::date=day) AS exits,
       (SELECT coalesce(sum(p.amount_vnd),0)::int FROM payments p WHERE p.status='PAID' AND p.processed_at BETWEEN ${from} AND ${to} AND (p.processed_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date=day) AS "revenueVnd",
       (SELECT count(*)::int FROM parking_sessions s WHERE s.entry_time < (day+1)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh' AND (s.exit_time IS NULL OR s.exit_time >= (day+1)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh') AND s.status NOT IN ('CANCELLED')) AS occupancy
     FROM days ORDER BY day`);
            const stats = await ctx.db.execute<{
                total: number;
                completed: number;
                visitors: number;
                registered: number;
            }>(
                sql`SELECT count(*)::int AS total,count(*) FILTER(WHERE status='COMPLETED')::int AS completed,count(*) FILTER(WHERE vehicle_id IS NULL)::int AS visitors,count(*) FILTER(WHERE vehicle_id IS NOT NULL)::int AS registered FROM parking_sessions WHERE entry_time BETWEEN ${from} AND ${to}`,
            );
            const peakHours = await ctx.db.execute<{ hour: number; count: number }>(
                sql`SELECT extract(hour FROM entry_time AT TIME ZONE 'Asia/Ho_Chi_Minh')::int AS hour,count(*)::int AS count FROM parking_sessions WHERE entry_time BETWEEN ${from} AND ${to} GROUP BY hour ORDER BY count DESC LIMIT 24`,
            );
            return {
                period: input,
                sessions: stats[0] ?? { total: 0, completed: 0, visitors: 0, registered: 0 },
                revenueVnd: daily.reduce((sum, d) => sum + Number(d.revenueVnd), 0),
                daily: Array.from(daily),
                peakHours: Array.from(peakHours),
            };
        }),
});
