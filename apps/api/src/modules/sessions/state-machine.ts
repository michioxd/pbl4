import { z } from "zod";

// Valid session state transitions
const TRANSITIONS: Record<string, string[]> = {
    PARKED: ["AWAITING_PAYMENT", "EXITING", "DISPUTED", "CANCELLED"],
    AWAITING_PAYMENT: ["PAID", "DISPUTED", "CANCELLED"],
    PAID: ["EXITING", "COMPLETED"],
    EXITING: ["COMPLETED", "DISPUTED"],
    COMPLETED: [],
    DISPUTED: ["PARKED", "AWAITING_PAYMENT", "CANCELLED"],
    CANCELLED: [],
};

export function assertValidTransition(from: string, to: string): void {
    const allowed = TRANSITIONS[from] ?? [];
    if (!allowed.includes(to)) {
        throw new Error(`Invalid session transition from ${from} to ${to}`);
    }
}

export const sessionStatusSchema = z.enum([
    "PARKED",
    "AWAITING_PAYMENT",
    "PAID",
    "EXITING",
    "COMPLETED",
    "DISPUTED",
    "CANCELLED",
]);

export type SessionStatus = z.infer<typeof sessionStatusSchema>;
