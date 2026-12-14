import { z } from "zod";
export declare function assertValidTransition(from: string, to: string): void;
export declare const sessionStatusSchema: z.ZodEnum<
    ["PARKED", "AWAITING_PAYMENT", "PAID", "EXITING", "COMPLETED", "DISPUTED", "CANCELLED"]
>;
export type SessionStatus = z.infer<typeof sessionStatusSchema>;
