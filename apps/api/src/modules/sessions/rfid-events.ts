export type RfidProcessStatus = {
    gateId: string;
    direction: "ENTRY" | "EXIT";
    uid: string;
    member: boolean;
    plate: string | null;
    entryPlate?: string | null;
    feeVnd: number | null;
    durationMinutes?: number | null;
    accepted: boolean;
    awaitingPayment?: boolean;
    sessionId?: string;
    message: string;
    occurredAt: string;
    // Plate snapshot (data URL or null) + normalized bounding box, for the current scan.
    snapshotUrl?: string | null;
    boundingBox?: unknown;
    // Entry evidence shown alongside the exit scan.
    entrySnapshotUrl?: string | null;
    entryBoundingBox?: unknown;
};

const subscribers = new Set<(event: RfidProcessStatus) => void>();

export function subscribeRfidProcess(listener: (event: RfidProcessStatus) => void): () => void {
    subscribers.add(listener);
    return () => subscribers.delete(listener);
}

export function publishRfidProcess(event: RfidProcessStatus): void {
    for (const listener of subscribers) {
        try {
            listener(event);
        } catch (error) {
            console.error("[RFID] status subscriber failed:", error);
        }
    }
}
