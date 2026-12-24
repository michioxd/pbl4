export declare const TOPUP_INTENT_TTL_MS: number;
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
    | {
          kind: "TOPUP";
          intent: WalletTopUpIntentRecord;
      }
    | {
          kind: "EXIT";
          gate: AwaitingExitPayment;
      }
    | null;
export declare function formatSepayTransferMemo(coreCode: string, prefix?: string | undefined): string;
export declare function buildSepayQrUrl(input: {
    bankCode: string;
    accountNumber: string;
    amountVnd: number;
    description: string;
}): string;
export declare function parseSepayDateMs(raw: string): number;
export declare function normalizeSepayTransactions(
    payload: unknown,
    accountNumberFilter?: string,
): SepayIncomingTransaction[];
export declare function matchSepayTransaction(
    tx: SepayIncomingTransaction,
    pendingTopUps: WalletTopUpIntentRecord[],
    awaitingExits: AwaitingExitPayment[],
): SepayMatchResult;
export declare function createWalletTopUpIntent(
    userId: string,
    amountVnd: number,
): {
    intentId: string;
    status: "COMPLETED" | "PENDING" | "EXPIRED";
    amountVnd: number;
    code: string;
    qrUrl: string;
    bankCode: string;
    accountNumber: string;
    accountName: string | null;
    expiresAt: string;
    balanceVnd: number | null;
    transactionId: string | null;
};
export declare function getWalletTopUpIntent(
    userId: string,
    intentId: string,
): {
    intentId: string;
    status: "COMPLETED" | "PENDING" | "EXPIRED";
    amountVnd: number;
    code: string;
    qrUrl: string;
    bankCode: string;
    accountNumber: string;
    accountName: string | null;
    expiresAt: string;
    balanceVnd: number | null;
    transactionId: string | null;
};
export declare function hasActiveTopUpIntents(): boolean;
export declare function fetchSepayIncomingTransactions(): Promise<SepayIncomingTransaction[]>;
export declare function triggerSepayPollNow(): void;
export declare function startSepayPoller(deps: SepayPollerDeps): () => void;
