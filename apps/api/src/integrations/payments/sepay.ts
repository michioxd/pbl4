import { randomBytes, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { config, isSepayConfigured } from "../../config.ts";
import { db } from "../../db/client.ts";
import { payments, walletTransactions } from "../../db/schema/index.ts";
import { creditWalletFromSepay } from "../../modules/customer/wallet.ts";

export const TOPUP_INTENT_TTL_MS = 15 * 60_000;
const TX_CLOCK_SKEW_MS = 60_000;
const MAX_PROCESSED_TX_IDS = 1_000;
const MANUAL_POLL_MIN_INTERVAL_MS = 1_500;

export interface SepayIncomingTransaction {
    id: string;
    amountVnd: number;
    content: string;
    code: string | null;
    accountNumber: string | null;
    referenceNumber: string | null;
    transactionDateMs: number;
}

export interface WalletTopUpIntentRecord {
    intentId: string;
    userId: string;
    amountVnd: number;
    code: string;
    qrUrl: string;
    bankCode: string;
    accountNumber: string;
    accountName: string | null;
    status: "PENDING" | "COMPLETED" | "EXPIRED";
    createdAtMs: number;
    expiresAtMs: number;
    balanceVnd: number | null;
    transactionId: string | null;
}

export interface AwaitingExitPayment {
    gateId: string;
    sessionId: string;
    feeVnd: number;
    paymentCode: string;
    createdAtMs: number;
}

export type SepayPollerDeps = {
    listAwaitingExitPayments: () => AwaitingExitPayment[];
    confirmExitPaymentFromSepay: (input: {
        gateId: string;
        sessionId: string;
        feeVnd: number;
        providerRef: string;
    }) => Promise<unknown>;
};

export type SepayMatchResult =
    | { kind: "TOPUP"; intent: WalletTopUpIntentRecord }
    | { kind: "EXIT"; gate: AwaitingExitPayment }
    | null;

const intents = new Map<string, WalletTopUpIntentRecord>();
const processedTxIds = new Set<string>();

let pollerDeps: SepayPollerDeps | null = null;
let pollInFlight = false;
let lastPollAtMs = 0;
let backoffUntilMs = 0;

const normalizeToken = (value: string) => value.toUpperCase().replace(/[^A-Z0-9]/g, "");
const normalizeDigits = (value: string) => value.replace(/\D/g, "");

export function formatSepayTransferMemo(coreCode: string, prefix = config.sepayTransferPrefix): string {
    const cleanPrefix = prefix?.trim();
    return cleanPrefix ? `${cleanPrefix} ${coreCode}` : coreCode;
}

function extractMatchCode(value: string): string {
    const normalized = normalizeToken(value);
    const match = normalized.match(/PBL4(?:TOPUP|EXIT)[A-Z0-9]+/);
    return match ? match[0] : normalized;
}

export function buildSepayQrUrl(input: {
    bankCode: string;
    accountNumber: string;
    amountVnd: number;
    description: string;
}): string {
    const params = new URLSearchParams({
        acc: input.accountNumber,
        bank: input.bankCode,
        amount: String(Math.max(0, Math.round(input.amountVnd))),
        des: input.description,
    });
    return `https://qr.sepay.vn/img?${params.toString()}`;
}

export function parseSepayDateMs(raw: string): number {
    const trimmed = raw.trim();
    if (!trimmed) return 0;
    // SePay returns "YYYY-MM-DD HH:mm:ss" in Vietnam local time (UTC+7) without an offset.
    if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(trimmed)) {
        const parsed = Date.parse(`${trimmed.replace(" ", "T")}+07:00`);
        return Number.isFinite(parsed) ? parsed : 0;
    }
    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) ? parsed : 0;
}

function parseAmountVnd(value: unknown): number {
    const num = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
    if (!Number.isFinite(num) || num <= 0) return 0;
    return Math.round(num);
}

export function normalizeSepayTransactions(payload: unknown, accountNumberFilter?: string): SepayIncomingTransaction[] {
    if (!payload || typeof payload !== "object") return [];
    const record = payload as Record<string, unknown>;
    const rawList = Array.isArray(record.data)
        ? record.data
        : Array.isArray(record.transactions)
          ? record.transactions
          : [];
    const filterDigits = accountNumberFilter ? normalizeDigits(accountNumberFilter) : "";
    const normalized: SepayIncomingTransaction[] = [];

    for (const item of rawList) {
        if (!item || typeof item !== "object") continue;
        const tx = item as Record<string, unknown>;
        const transferType = typeof tx.transfer_type === "string" ? tx.transfer_type.toLowerCase() : null;
        if (transferType && transferType !== "in") continue;

        const amountVnd = parseAmountVnd(tx.amount_in);
        if (amountVnd <= 0) continue;

        const id = tx.id === undefined || tx.id === null ? "" : String(tx.id).trim();
        if (!id) continue;

        const accountNumber =
            typeof tx.account_number === "string" && tx.account_number.trim() ? tx.account_number.trim() : null;
        if (filterDigits && accountNumber && normalizeDigits(accountNumber) !== filterDigits) continue;

        const content = typeof tx.transaction_content === "string" ? tx.transaction_content : "";
        const code = typeof tx.code === "string" && tx.code.trim() ? tx.code.trim() : null;
        const referenceNumber =
            typeof tx.reference_number === "string" && tx.reference_number.trim() ? tx.reference_number.trim() : null;
        const transactionDateMs = typeof tx.transaction_date === "string" ? parseSepayDateMs(tx.transaction_date) : 0;

        normalized.push({
            id,
            amountVnd,
            content,
            code,
            accountNumber,
            referenceNumber,
            transactionDateMs,
        });
    }

    return normalized;
}

export function matchSepayTransaction(
    tx: SepayIncomingTransaction,
    pendingTopUps: WalletTopUpIntentRecord[],
    awaitingExits: AwaitingExitPayment[],
): SepayMatchResult {
    const haystack = normalizeToken(`${tx.code ?? ""} ${tx.content}`);

    for (const intent of pendingTopUps) {
        if (intent.status !== "PENDING") continue;
        const code = extractMatchCode(intent.code);
        if (code && haystack.includes(code)) {
            if (tx.transactionDateMs >= intent.createdAtMs - TX_CLOCK_SKEW_MS && tx.amountVnd >= 1000) {
                return { kind: "TOPUP", intent };
            }
            return null;
        }
    }

    for (const gate of awaitingExits) {
        const code = extractMatchCode(gate.paymentCode);
        if (code && haystack.includes(code)) {
            if (tx.transactionDateMs >= gate.createdAtMs - TX_CLOCK_SKEW_MS && tx.amountVnd >= gate.feeVnd) {
                return { kind: "EXIT", gate };
            }
            return null;
        }
    }

    // Do not fall back to static QR matching if the transfer already carries one of our prefixes.
    if (haystack.includes("PBL4TOPUP") || haystack.includes("PBL4EXIT")) {
        return null;
    }

    const candidates = awaitingExits.filter(
        (gate) => tx.transactionDateMs >= gate.createdAtMs - TX_CLOCK_SKEW_MS && tx.amountVnd >= gate.feeVnd,
    );
    if (candidates.length === 1) {
        return { kind: "EXIT", gate: candidates[0]! };
    }

    return null;
}

function pruneIntents(now = Date.now()): void {
    for (const [id, intent] of intents) {
        if (intent.status === "PENDING" && now >= intent.expiresAtMs) {
            intent.status = "EXPIRED";
        }
        // Drop completed/expired records 15 minutes after expiry to avoid unbounded memory growth.
        if (now >= intent.expiresAtMs + TOPUP_INTENT_TTL_MS) {
            intents.delete(id);
        }
    }
}

function serializeIntent(intent: WalletTopUpIntentRecord) {
    return {
        intentId: intent.intentId,
        status: intent.status,
        amountVnd: intent.amountVnd,
        code: intent.code,
        qrUrl: intent.qrUrl,
        bankCode: intent.bankCode,
        accountNumber: intent.accountNumber,
        accountName: intent.accountName,
        expiresAt: new Date(intent.expiresAtMs).toISOString(),
        balanceVnd: intent.balanceVnd,
        transactionId: intent.transactionId,
    };
}

export function createWalletTopUpIntent(userId: string, amountVnd: number) {
    if (!isSepayConfigured() || !config.sepayBankCode || !config.sepayAccountNumber) {
        throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message: "Chưa cấu hình thanh toán SePay trên máy chủ.",
        });
    }
    pruneIntents();
    const now = Date.now();
    const intentId = randomUUID();
    const code = formatSepayTransferMemo(`PBL4TOPUP${randomBytes(3).toString("hex").toUpperCase()}`);
    const qrUrl = buildSepayQrUrl({
        bankCode: config.sepayBankCode,
        accountNumber: config.sepayAccountNumber,
        amountVnd,
        description: code,
    });
    const record: WalletTopUpIntentRecord = {
        intentId,
        userId,
        amountVnd,
        code,
        qrUrl,
        bankCode: config.sepayBankCode,
        accountNumber: config.sepayAccountNumber,
        accountName: config.sepayAccountName ?? null,
        status: "PENDING",
        createdAtMs: now,
        expiresAtMs: now + TOPUP_INTENT_TTL_MS,
        balanceVnd: null,
        transactionId: null,
    };
    intents.set(intentId, record);
    return serializeIntent(record);
}

export function getWalletTopUpIntent(userId: string, intentId: string) {
    pruneIntents();
    const record = intents.get(intentId);
    if (!record || record.userId !== userId) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Không tìm thấy yêu cầu nạp tiền." });
    }
    return serializeIntent(record);
}

export function hasActiveTopUpIntents(): boolean {
    pruneIntents();
    for (const intent of intents.values()) {
        if (intent.status === "PENDING") return true;
    }
    return false;
}

function listPendingTopUpIntents(): WalletTopUpIntentRecord[] {
    pruneIntents();
    const list: WalletTopUpIntentRecord[] = [];
    for (const intent of intents.values()) {
        if (intent.status === "PENDING") list.push(intent);
    }
    return list;
}

function rememberProcessedTx(txId: string): void {
    processedTxIds.add(txId);
    if (processedTxIds.size > MAX_PROCESSED_TX_IDS) {
        const oldest = processedTxIds.values().next().value;
        if (oldest !== undefined) processedTxIds.delete(oldest);
    }
}

async function isTxAlreadyRecorded(txId: string): Promise<boolean> {
    if (processedTxIds.has(txId)) return true;
    const providerRef = `SEPAY:${txId}`;
    const [[paymentRow], [walletRow]] = await Promise.all([
        db.select({ id: payments.id }).from(payments).where(eq(payments.providerRef, providerRef)).limit(1),
        db
            .select({ id: walletTransactions.id })
            .from(walletTransactions)
            .where(eq(walletTransactions.providerRef, providerRef))
            .limit(1),
    ]);
    if (paymentRow || walletRow) {
        rememberProcessedTx(txId);
        return true;
    }
    return false;
}

function buildTransactionsUrl(): string {
    const base = config.sepayApiBaseUrl;
    if (base.endsWith("/transactions/list") || base.endsWith("/transactions")) {
        return `${base}?limit=20`;
    }
    return `${base}/transactions?limit=20`;
}

export async function fetchSepayIncomingTransactions(): Promise<SepayIncomingTransaction[]> {
    if (!config.sepayApiToken) return [];
    const response = await fetch(buildTransactionsUrl(), {
        headers: {
            Authorization: `Bearer ${config.sepayApiToken}`,
            Accept: "application/json",
        },
        signal: AbortSignal.timeout(10_000),
    });
    if (response.status === 429) {
        const retryHeader = response.headers.get("retry-after") ?? response.headers.get("x-sepay-userapi-retry-after");
        const retrySeconds = Math.max(2, Number(retryHeader) || 5);
        backoffUntilMs = Date.now() + retrySeconds * 1_000;
        console.warn(`[SEPAY] Rate limited (429), backing off for ${retrySeconds}s`);
        return [];
    }
    if (!response.ok) {
        console.warn(`[SEPAY] Transaction fetch failed with HTTP ${response.status}`);
        return [];
    }
    const payload = await response.json();
    return normalizeSepayTransactions(payload, config.sepayAccountNumber);
}

async function processSepayTransactions(deps: SepayPollerDeps): Promise<void> {
    const pendingTopUps = listPendingTopUpIntents();
    const awaitingExits = deps.listAwaitingExitPayments();
    if (pendingTopUps.length === 0 && awaitingExits.length === 0) return;

    const transactions = await fetchSepayIncomingTransactions();
    // Process oldest first so earlier transfers match earlier intents predictably.
    transactions.sort((a, b) => a.transactionDateMs - b.transactionDateMs);

    for (const tx of transactions) {
        const activeTopUps = listPendingTopUpIntents();
        const activeExits = deps.listAwaitingExitPayments();
        if (activeTopUps.length === 0 && activeExits.length === 0) break;

        if (await isTxAlreadyRecorded(tx.id)) continue;
        const match = matchSepayTransaction(tx, activeTopUps, activeExits);
        if (!match) continue;

        if (match.kind === "TOPUP") {
            const result = await creditWalletFromSepay(db, match.intent.userId, tx.amountVnd, tx.id);
            match.intent.status = "COMPLETED";
            match.intent.balanceVnd = result.balanceVnd;
            match.intent.transactionId = result.transactionId;
            rememberProcessedTx(tx.id);
            console.log(
                `[SEPAY] Wallet top-up credited: user=${match.intent.userId} amount=${tx.amountVnd} ref=SEPAY:${tx.id}`,
            );
        } else {
            try {
                await deps.confirmExitPaymentFromSepay({
                    gateId: match.gate.gateId,
                    sessionId: match.gate.sessionId,
                    feeVnd: match.gate.feeVnd,
                    providerRef: `SEPAY:${tx.id}`,
                });
                rememberProcessedTx(tx.id);
                console.log(
                    `[SEPAY] Exit payment confirmed: gate=${match.gate.gateId} session=${match.gate.sessionId} amount=${tx.amountVnd} ref=SEPAY:${tx.id}`,
                );
            } catch (error) {
                console.warn(
                    `[SEPAY] Failed to confirm exit payment for gate=${match.gate.gateId}:`,
                    error instanceof Error ? error.message : error,
                );
            }
        }
    }
}

async function runPollTick(minIntervalMs = 0): Promise<void> {
    if (!pollerDeps || !isSepayConfigured() || pollInFlight) return;
    const now = Date.now();
    if (now < backoffUntilMs) return;
    if (minIntervalMs > 0 && now - lastPollAtMs < minIntervalMs) return;
    if (!hasActiveTopUpIntents() && pollerDeps.listAwaitingExitPayments().length === 0) return;

    pollInFlight = true;
    lastPollAtMs = now;
    try {
        await processSepayTransactions(pollerDeps);
    } catch (error) {
        console.warn("[SEPAY] Poll failed:", error instanceof Error ? error.message : error);
    } finally {
        pollInFlight = false;
    }
}

export function triggerSepayPollNow(): void {
    void runPollTick(MANUAL_POLL_MIN_INTERVAL_MS);
}

export function startSepayPoller(deps: SepayPollerDeps): () => void {
    pollerDeps = deps;
    if (!isSepayConfigured()) {
        console.log("[SEPAY] Polling disabled (missing SEPAY_API_TOKEN/SEPAY_BANK_CODE/SEPAY_ACCOUNT_NUMBER)");
        return () => {
            pollerDeps = null;
        };
    }
    console.log(`[SEPAY] Polling enabled (${config.sepayPollIntervalMs}ms interval when awaiting payment)`);
    const timer = setInterval(() => {
        void runPollTick(0);
    }, config.sepayPollIntervalMs);
    return () => {
        clearInterval(timer);
        if (pollerDeps === deps) pollerDeps = null;
    };
}
