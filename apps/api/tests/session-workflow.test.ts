import { describe, expect, test } from "bun:test";
import { calculateFeeVnd, type PricingSnapshot } from "../src/modules/sessions/pricing.ts";
import { assertValidTransition } from "../src/modules/sessions/state-machine.ts";

const capped: PricingSnapshot = {
    baseFeeVnd: 5_000,
    baseMinutes: 60,
    additionalFeeVnd: 5_000,
    additionalMinutes: 60,
    maxDailyFeeVnd: 100_000,
};

describe("session workflow", () => {
    test("daily cap resets at each 24-hour boundary", () => {
        expect(calculateFeeVnd(capped, 1_440)).toBe(100_000);
        expect(calculateFeeVnd(capped, 1_441)).toBe(105_000);
        expect(calculateFeeVnd(capped, 2_880)).toBe(200_000);
    });

    test("only valid core workflow transitions are accepted", () => {
        expect(() => assertValidTransition("PARKED", "AWAITING_PAYMENT")).not.toThrow();
        expect(() => assertValidTransition("AWAITING_PAYMENT", "PAID")).not.toThrow();
        expect(() => assertValidTransition("PAID", "COMPLETED")).not.toThrow();
        expect(() => assertValidTransition("PARKED", "COMPLETED")).toThrow();
    });
});
