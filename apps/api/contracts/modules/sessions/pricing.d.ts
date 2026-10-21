/**
 * Pricing calculator — pure functions, no DB calls.
 * Fee stored as integer VND; never use floating point.
 */
export interface PricingSnapshot {
    baseFeeVnd: number;
    baseMinutes: number;
    additionalFeeVnd: number;
    additionalMinutes: number;
    maxDailyFeeVnd: number | null;
}
export declare function calculateFeeVnd(snapshot: PricingSnapshot, durationMinutes: number): number;
