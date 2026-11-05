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
    message: string;
    occurredAt: string;
    snapshotUrl?: string | null;
    boundingBox?: unknown;
    entrySnapshotUrl?: string | null;
    entryBoundingBox?: unknown;
};
export declare function subscribeRfidProcess(listener: (event: RfidProcessStatus) => void): () => void;
export declare function publishRfidProcess(event: RfidProcessStatus): void;
