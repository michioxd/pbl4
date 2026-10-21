import type { Context } from "../trpc/context.ts";
import { auditLogs } from "../db/schema/index.ts";

export async function audit(ctx: Context, action: string, resourceType: string, resourceId: string, reason?: string) {
    await ctx.db
        .insert(auditLogs)
        .values({ actorId: ctx.user?.id, actorUsername: ctx.user?.username, action, resourceType, resourceId, reason });
}
