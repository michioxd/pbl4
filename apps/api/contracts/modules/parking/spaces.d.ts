import type { Context } from "../../trpc/context.ts";
export declare function addSpace(
    ctx: Context,
    input: {
        zoneId: string;
        code: string;
        vehicleType: "CAR" | "MOTORBIKE" | "TRUCK" | "BUS" | "OTHER";
    },
): Promise<{
    id: string;
}>;
export declare function removeSpace(
    ctx: Context,
    id: string,
): Promise<{
    ok: boolean;
}>;
