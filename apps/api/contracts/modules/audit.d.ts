import type { Context } from "../trpc/context.ts";
export declare function audit(
    ctx: Context,
    action: string,
    resourceType: string,
    resourceId: string,
    reason?: string,
): Promise<void>;
