export const TOP_UP_PRESETS = [20_000, 50_000, 100_000, 200_000];

const MIN_TOP_UP_VND = 1_000;
const MAX_TOP_UP_VND = 100_000_000;

/** Accepts "50000", "50.000" or "50,000"; money stays an integer, so decimals are rejected rather than rounded. */
export function parseTopUpAmount(input: string): { amountVnd?: number; error?: string } {
    const compact = input.trim().replace(/[.,\s]/g, "");
    if (!/^\d+$/.test(compact)) return { error: "Vui lòng nhập số tiền là số nguyên" };
    const amountVnd = Number(compact);
    if (amountVnd < MIN_TOP_UP_VND) return { error: "Số tiền nạp tối thiểu là 1.000 đ" };
    if (amountVnd > MAX_TOP_UP_VND) return { error: "Số tiền nạp vượt quá hạn mức" };
    return { amountVnd };
}

/** crypto.randomUUID needs a secure context, which a LAN address over http (Vite `host: true`) is not. */
export function newIdempotencyKey(): string {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
