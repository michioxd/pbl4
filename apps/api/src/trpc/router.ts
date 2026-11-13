import { router } from "../trpc/trpc.ts";
import { authRouter } from "../modules/auth/router.ts";
import { dashboardRouter } from "../modules/dashboard/router.ts";
import { parkingRouter } from "../modules/parking/router.ts";
import { vehiclesRouter } from "../modules/vehicles/router.ts";
import { sessionsRouter } from "../modules/sessions/router.ts";
import { gatesRouter } from "../modules/gates/router.ts";
import { devicesRouter } from "../modules/devices/router.ts";
import { analyticsRouter } from "../modules/analytics/router.ts";
import { settingsRouter } from "../modules/settings/router.ts";
import { adminRouter } from "../modules/admin/router.ts";
import { customerRouter } from "../modules/customer/router.ts";

export const appRouter = router({
    auth: authRouter,
    dashboard: dashboardRouter,
    parking: parkingRouter,
    vehicles: vehiclesRouter,
    sessions: sessionsRouter,
    gates: gatesRouter,
    devices: devicesRouter,
    analytics: analyticsRouter,
    settings: settingsRouter,
    admin: adminRouter,
    customer: customerRouter,
});

export type AppRouter = typeof appRouter;
