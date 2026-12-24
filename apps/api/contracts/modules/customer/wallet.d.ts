import type { DB } from "../../db/client.ts";
export type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
export declare const MAX_BALANCE_VND = 100000000;
/** The registered customer who owns a vehicle, or null for visitors and staff-managed vehicles. */
export declare function customerOwnerOf(client: DB | Tx, vehicleId: string | null): Promise<string | null>;
export type WalletCharge =
    | {
          outcome: "NOT_CUSTOMER";
      }
    | {
          outcome: "PAID";
          paymentId: string;
      }
    | {
          outcome: "INSUFFICIENT";
          balanceVnd: number;
      };
/**
 * Pays a session from its owner's wallet. The caller must run this inside a transaction that already
 * holds the session row lock; session status changes are the caller's, since each exit flow differs.
 * Locks are always taken session first, then user, so concurrent exits and top-ups cannot deadlock.
 */
export declare function chargeSessionFromWallet(
    tx: Tx | DB,
    session: {
        id: string;
        vehicleId: string | null;
    },
    feeVnd: number,
    actor: {
        id: string | null;
        username: string;
    },
): Promise<WalletCharge>;
export declare function topUpWallet(
    db: DB,
    userId: string,
    amountVnd: number,
    idempotencyKey: string,
    admin?: {
        id: string;
        username: string;
    },
): Promise<{
    transactionId: string;
    balanceVnd: number;
    duplicate: boolean;
}>;
export declare function creditWalletFromSepay(
    db: DB,
    userId: string,
    amountVnd: number,
    sepayTxId: string,
): Promise<{
    transactionId: string;
    balanceVnd: number;
    duplicate: boolean;
}>;
