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

export function calculateFeeVnd(snapshot: PricingSnapshot, durationMinutes: number): number {
    if (durationMinutes <= 0) return 0;

    const periodFee = (minutes: number) => {
        let fee = snapshot.baseFeeVnd;
        const remaining = minutes - snapshot.baseMinutes;
        if (remaining > 0 && snapshot.additionalFeeVnd > 0 && snapshot.additionalMinutes > 0) {
            fee += Math.ceil(remaining / snapshot.additionalMinutes) * snapshot.additionalFeeVnd;
        }
        return snapshot.maxDailyFeeVnd === null ? fee : Math.min(fee, snapshot.maxDailyFeeVnd);
    };

    const fullDays = Math.floor(durationMinutes / 1440);
    const remainder = durationMinutes % 1440;
    return fullDays * periodFee(1440) + (remainder ? periodFee(remainder) : 0);
}
