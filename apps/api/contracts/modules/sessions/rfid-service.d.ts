import { type DB } from "../../db/client.ts";
export declare const normalizePlate: (plate: string) => string;
export declare const validVietnamesePlate: (plate: string) => boolean;
export declare const normalizeDetectorBox: (event: {
    bbox: {
        x1: number;
        y1: number;
        x2: number;
        y2: number;
    };
    frame: {
        width: number;
        height: number;
    };
}) => {
    x: number;
    y: number;
    width: number;
    height: number;
    coordinateSpace: "normalized";
};
export declare function sendLcdMessage(dbClient: DB, deviceId: string | undefined, gateId: string, line1: string, line2: string, direction?: "ENTRY" | "EXIT", idle?: boolean): Promise<void>;
export declare function openBarrier(dbClient: DB, deviceId: string | undefined, gateId: string, direction: "ENTRY" | "EXIT", idempotencyKey: string): Promise<void>;
export interface HandleRfidScanInput {
    uid: string;
    direction?: "ENTRY" | "EXIT";
    deviceId?: string;
    gateId?: string;
    dbClient?: DB;
    userId?: string;
    detection?: import("../../integrations/ai/detector-ws.ts").DetectorWireEvent;
    visitorButton?: boolean;
    confirmPayment?: boolean;
    expectedSessionId?: string;
    expectedFeeVnd?: number;
}
export interface HandleRfidScanResult {
    sessionId: string;
    direction: "ENTRY" | "EXIT";
    member: boolean;
    plate: string;
    entryPlate?: string | null;
    feeVnd: number | null;
    durationMinutes?: number | null;
    message: string;
    awaitingPayment?: boolean;
}
export declare function handleRfidScan(input: HandleRfidScanInput): Promise<HandleRfidScanResult>;
