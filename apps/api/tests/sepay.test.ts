import { describe, expect, test } from "bun:test";
import {
    buildSepayQrUrl,
    formatSepayTransferMemo,
    matchSepayTransaction,
    normalizeSepayTransactions,
    parseSepayDateMs,
    type AwaitingExitPayment,
    type SepayIncomingTransaction,
    type WalletTopUpIntentRecord,
} from "../src/integrations/payments/sepay.ts";

describe("SePay integration helpers", () => {
    test("buildSepayQrUrl encodes bank, account, amount, and description", () => {
        const url = new URL(
            buildSepayQrUrl({
                bankCode: "MB",
                accountNumber: "0123456789",
                amountVnd: 15000,
                description: "PBL4EXITABC123",
            }),
        );
        expect(url.origin + url.pathname).toBe("https://qr.sepay.vn/img");
        expect(url.searchParams.get("bank")).toBe("MB");
        expect(url.searchParams.get("acc")).toBe("0123456789");
        expect(url.searchParams.get("amount")).toBe("15000");
        expect(url.searchParams.get("des")).toBe("PBL4EXITABC123");
    });

    test("parseSepayDateMs interprets local Vietnam timestamps as UTC+7", () => {
        expect(parseSepayDateMs("2026-12-23 18:30:00")).toBe(Date.parse("2026-12-23T18:30:00+07:00"));
        expect(parseSepayDateMs("2026-12-23T11:30:00Z")).toBe(Date.parse("2026-12-23T11:30:00Z"));
    });

    test("normalizeSepayTransactions supports API v2 payloads and account filtering", () => {
        const payload = {
            status: "success",
            data: [
                {
                    id: "tx-v2-in",
                    transfer_type: "in",
                    amount_in: 50000,
                    amount_out: 0,
                    account_number: "0123456789",
                    transaction_content: "PBL4TOPUPABCDEF",
                    code: "PBL4TOPUPABCDEF",
                    reference_number: "FT001",
                    transaction_date: "2026-12-23 18:30:00",
                },
                {
                    id: "tx-v2-out",
                    transfer_type: "out",
                    amount_in: 0,
                    amount_out: 20000,
                    account_number: "0123456789",
                    transaction_content: "RUT TIEN",
                    transaction_date: "2026-12-23 18:31:00",
                },
                {
                    id: "tx-v2-other-account",
                    transfer_type: "in",
                    amount_in: 10000,
                    account_number: "9999999999",
                    transaction_content: "PBL4TOPUPABCDEF",
                    transaction_date: "2026-12-23 18:32:00",
                },
            ],
        };
        const result = normalizeSepayTransactions(payload, "0123-456-789");
        expect(result).toHaveLength(1);
        expect(result[0]!.id).toBe("tx-v2-in");
        expect(result[0]!.amountVnd).toBe(50000);
        expect(result[0]!.code).toBe("PBL4TOPUPABCDEF");
    });

    test("normalizeSepayTransactions supports legacy API v1 payloads", () => {
        const payload = {
            status: 200,
            transactions: [
                {
                    id: "49682",
                    account_number: "0123456789",
                    amount_in: "25000.00",
                    amount_out: "0.00",
                    transaction_content: "Chuyen tien PBL4EXIT112233",
                    code: null,
                    reference_number: "MB123",
                    transaction_date: "2026-12-23 18:35:00",
                },
                {
                    id: "49683",
                    account_number: "0123456789",
                    amount_in: "0.00",
                    amount_out: "10000.00",
                    transaction_content: "Thanh toan",
                    transaction_date: "2026-12-23 18:36:00",
                },
            ],
        };
        const result = normalizeSepayTransactions(payload, "0123456789");
        expect(result).toHaveLength(1);
        expect(result[0]!.id).toBe("49682");
        expect(result[0]!.amountVnd).toBe(25000);
    });

    const baseTime = Date.parse("2026-12-23T18:30:00+07:00");
    const makeIntent = (overrides?: Partial<WalletTopUpIntentRecord>): WalletTopUpIntentRecord => ({
        intentId: "intent-1",
        userId: "user-1",
        amountVnd: 50000,
        code: "PBL4TOPUPAA11BB",
        qrUrl: "https://qr.sepay.vn/img?test=1",
        bankCode: "MB",
        accountNumber: "0123456789",
        accountName: "TEST",
        status: "PENDING",
        createdAtMs: baseTime,
        expiresAtMs: baseTime + 15 * 60_000,
        balanceVnd: null,
        transactionId: null,
        ...overrides,
    });
    const makeExit = (overrides?: Partial<AwaitingExitPayment>): AwaitingExitPayment => ({
        gateId: "gate-1",
        sessionId: "session-1",
        feeVnd: 15000,
        paymentCode: "PBL4EXITCC22DD",
        createdAtMs: baseTime,
        ...overrides,
    });
    const makeTx = (overrides?: Partial<SepayIncomingTransaction>): SepayIncomingTransaction => ({
        id: "tx-1",
        amountVnd: 15000,
        content: "",
        code: null,
        accountNumber: "0123456789",
        referenceNumber: null,
        transactionDateMs: baseTime + 10_000,
        ...overrides,
    });

    test("matches wallet top-up by PBL4TOPUP code even with spaces or lowercase", () => {
        const match = matchSepayTransaction(
            makeTx({ amountVnd: 50000, content: "nap vi pbl4 topup aa11bb" }),
            [makeIntent()],
            [makeExit()],
        );
        expect(match?.kind).toBe("TOPUP");
        if (match?.kind === "TOPUP") expect(match.intent.intentId).toBe("intent-1");
    });

    test("matches exit gate by PBL4EXIT code when amount is sufficient", () => {
        const match = matchSepayTransaction(
            makeTx({ amountVnd: 20000, content: "Chuyen khoan PBL4EXITCC22DD" }),
            [makeIntent()],
            [makeExit({ feeVnd: 15000 })],
        );
        expect(match?.kind).toBe("EXIT");
        if (match?.kind === "EXIT") expect(match.gate.gateId).toBe("gate-1");
    });

    test("falls back to static QR amount match when exactly one exit gate is waiting", () => {
        const match = matchSepayTransaction(
            makeTx({ amountVnd: 15000, content: "CHUYEN TIEN GUI XE" }),
            [],
            [makeExit({ feeVnd: 15000 })],
        );
        expect(match?.kind).toBe("EXIT");
    });

    test("rejects old transactions prior to creation window", () => {
        const match = matchSepayTransaction(
            makeTx({
                amountVnd: 50000,
                content: "PBL4TOPUPAA11BB",
                transactionDateMs: baseTime - 120_000,
            }),
            [makeIntent()],
            [makeExit()],
        );
        expect(match).toBeNull();
    });

    test("rejects static QR fallback when multiple exit gates wait or content has prefix", () => {
        const multiple = matchSepayTransaction(
            makeTx({ amountVnd: 20000, content: "CHUYEN TIEN" }),
            [],
            [makeExit({ gateId: "gate-1", feeVnd: 15000 }), makeExit({ gateId: "gate-2", feeVnd: 10000 })],
        );
        expect(multiple).toBeNull();

        const withPrefix = matchSepayTransaction(
            makeTx({ amountVnd: 20000, content: "PBL4TOPUPUNKNOWN" }),
            [],
            [makeExit({ gateId: "gate-1", feeVnd: 15000 })],
        );
        expect(withPrefix).toBeNull();
    });

    test("rejects insufficient amount for exit gate", () => {
        const match = matchSepayTransaction(
            makeTx({ amountVnd: 14000, content: "PBL4EXITCC22DD" }),
            [],
            [makeExit({ feeVnd: 15000 })],
        );
        expect(match).toBeNull();
    });

    test("formatSepayTransferMemo prepends prefix when configured", () => {
        expect(formatSepayTransferMemo("PBL4TOPUPAA11BB", "SEVQR")).toBe("SEVQR PBL4TOPUPAA11BB");
        expect(formatSepayTransferMemo("PBL4EXITCC22DD", "")).toBe("PBL4EXITCC22DD");
        expect(formatSepayTransferMemo("PBL4EXITCC22DD", "  ")).toBe("PBL4EXITCC22DD");
    });

    test("matches SEVQR-prefixed top-up and exit memos even with extra bank text", () => {
        const topUpMatch = matchSepayTransaction(
            makeTx({ amountVnd: 50000, content: "SEVQR - GD PBL4TOPUPAA11BB" }),
            [makeIntent({ code: "SEVQR PBL4TOPUPAA11BB" })],
            [],
        );
        expect(topUpMatch?.kind).toBe("TOPUP");

        const exitMatch = matchSepayTransaction(
            makeTx({ amountVnd: 15000, content: "SEVQR FT123456 PBL4EXITCC22DD" }),
            [],
            [makeExit({ paymentCode: "SEVQR PBL4EXITCC22DD" })],
        );
        expect(exitMatch?.kind).toBe("EXIT");
    });
});
