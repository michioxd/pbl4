import { describe, expect, test } from "bun:test";
import { assertValidTransition } from "../src/modules/sessions/state-machine.ts";

describe("assertValidTransition", () => {
    test("PARKED -> AWAITING_PAYMENT ok", () =>
        expect(() => assertValidTransition("PARKED", "AWAITING_PAYMENT")).not.toThrow());
    test("PARKED -> COMPLETED throws", () => expect(() => assertValidTransition("PARKED", "COMPLETED")).toThrow());
    test("AWAITING_PAYMENT -> PAID ok", () =>
        expect(() => assertValidTransition("AWAITING_PAYMENT", "PAID")).not.toThrow());
    test("PAID -> EXITING ok", () => expect(() => assertValidTransition("PAID", "EXITING")).not.toThrow());
    test("COMPLETED -> anything throws", () => {
        expect(() => assertValidTransition("COMPLETED", "PARKED")).toThrow();
        expect(() => assertValidTransition("COMPLETED", "CANCELLED")).toThrow();
    });
    test("CANCELLED -> anything throws", () => expect(() => assertValidTransition("CANCELLED", "PAID")).toThrow());
    test("PARKED -> CANCELLED ok", () => expect(() => assertValidTransition("PARKED", "CANCELLED")).not.toThrow());
    test("DISPUTED -> PARKED ok (reinstate)", () =>
        expect(() => assertValidTransition("DISPUTED", "PARKED")).not.toThrow());
});
