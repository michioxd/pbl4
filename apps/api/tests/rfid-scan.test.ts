import { describe, expect, test } from "bun:test";
import { normalizePlate, validVietnamesePlate } from "../src/modules/sessions/rfid-service.ts";

describe("RFID Service plate validation and normalization", () => {
    test("normalizes plates correctly", () => {
        expect(normalizePlate("51G-12345")).toBe("51G12345");
        expect(normalizePlate(" 30A-999.99 ")).toBe("30A99999");
        expect(normalizePlate("29AB-1234")).toBe("29AB1234");
    });

    test("validates Vietnamese plates", () => {
        expect(validVietnamesePlate("51G-12345")).toBe(true);
        expect(validVietnamesePlate("29AB-1234")).toBe(true);
        expect(validVietnamesePlate("30A-11111")).toBe(true);
        expect(validVietnamesePlate("43C-9999")).toBe(true);
        expect(validVietnamesePlate("59P-67890")).toBe(true);

        // Invalid cases
        expect(validVietnamesePlate("ABC-12345")).toBe(false);
        expect(validVietnamesePlate("01A-12345")).toBe(false);
        expect(validVietnamesePlate("51G-12")).toBe(false);
        expect(validVietnamesePlate("")).toBe(false);
    });
});
