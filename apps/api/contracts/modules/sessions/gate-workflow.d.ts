import { type DB } from "../../db/client.ts";
import { type DetectorWireEvent } from "../../integrations/ai/detector-ws.ts";
import { type AwaitingExitPayment } from "../../integrations/payments/sepay.ts";
import { type HandleRfidScanInput } from "./rfid-service.ts";
type Direction = "ENTRY" | "EXIT";
export type GateWorkflow = {
    gateId: string;
    direction: Direction;
    plate: string | null;
    member: boolean;
    phase: "IDLE" | "WAITING_CARD" | "AWAITING_PAYMENT" | "PROCESSING" | "SUCCESS" | "ERROR";
    payment?: {
        sessionId: string;
        feeVnd: number;
        paymentCode?: string;
        qrUrl?: string;
        bankCode?: string;
        accountNumber?: string;
        accountName?: string;
        createdAt?: string;
    };
    message: string;
    freeSlots: number;
    full: boolean;
    occurredAt: string;
};
export declare function freeSlots(lotId: string, database?: DB): Promise<number>;
export declare function getGateWorkflow(gateId: string, direction: Direction, database?: DB): Promise<GateWorkflow>;
export declare function refreshIdleDisplays(deviceId?: string): Promise<boolean>;
export declare function handleGateDetection(input: DetectorWireEvent): Promise<void>;
export declare function handleGateRfid(
    input: Omit<HandleRfidScanInput, "detection" | "confirmation" | "gateId"> & {
        gateId?: string;
        scannedAt?: number;
    },
): Promise<import("./rfid-service.ts").HandleRfidScanResult>;
export declare function confirmExitPayment(input: {
    gateId: string;
    sessionId: string;
    feeVnd: number;
    userId: string;
}): Promise<import("./rfid-service.ts").HandleRfidScanResult>;
export declare function listAwaitingExitPayments(): AwaitingExitPayment[];
export declare function confirmExitPaymentFromSepay(input: {
    gateId: string;
    sessionId: string;
    feeVnd: number;
    providerRef: string;
}): Promise<import("./rfid-service.ts").HandleRfidScanResult>;
export declare function startGateDisplays(): () => void;
export {};
