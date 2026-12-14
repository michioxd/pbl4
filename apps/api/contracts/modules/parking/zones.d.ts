import type { Context } from "../../trpc/context.ts";
export declare function saveZone(
    ctx: Context,
    input: {
        id?: string;
        name: string;
        floor: number;
    },
): Promise<{
    id: string;
}>;
export declare function removeZone(
    ctx: Context,
    id: string,
): Promise<{
    ok: boolean;
}>;
