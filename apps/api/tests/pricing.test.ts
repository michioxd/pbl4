import { describe, expect, test } from "bun:test";
import { calculateFeeVnd, type PricingSnapshot } from "../src/modules/sessions/pricing.ts";

const car: PricingSnapshot = {
    baseFeeVnd: 5000,
    baseMinutes: 60,
    additionalFeeVnd: 3000,
    additionalMinutes: 60,
    maxDailyFeeVnd: 100000,
};
const moto: PricingSnapshot = {
    baseFeeVnd: 2000,
    baseMinutes: 60,
    additionalFeeVnd: 1000,
    additionalMinutes: 60,
    maxDailyFeeVnd: 30000,
};

describe("calculateFeeVnd", () => {
    test("zero duration = 0", () => expect(calculateFeeVnd(car, 0)).toBe(0));
    test("negative duration = 0", () => expect(calculateFeeVnd(car, -5)).toBe(0));
    test("within base period = base fee", () => expect(calculateFeeVnd(car, 30)).toBe(5000));
    test("exactly base period = base fee", () => expect(calculateFeeVnd(car, 60)).toBe(5000));
    test("61 min = base + 1 additional period", () => expect(calculateFeeVnd(car, 61)).toBe(8000));
    test("120 min = base + 1 additional period", () => expect(calculateFeeVnd(car, 120)).toBe(8000));
    test("121 min = base + 2 additional periods", () => expect(calculateFeeVnd(car, 121)).toBe(11000));
    test("daily cap resets rather than capping the entire stay", () => expect(calculateFeeVnd(car, 9999)).toBe(515000));
    test("motorbike base", () => expect(calculateFeeVnd(moto, 45)).toBe(2000));
    test("motorbike 90 min", () => expect(calculateFeeVnd(moto, 90)).toBe(3000));
    test("no cap when null", () => {
        const nocap: PricingSnapshot = { ...car, maxDailyFeeVnd: null };
        expect(calculateFeeVnd(nocap, 9999)).toBeGreaterThan(100000);
    });
});
