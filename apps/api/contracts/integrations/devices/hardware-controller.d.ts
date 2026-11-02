export declare function toLcdAscii(input: string, maxLen?: number): string;
export declare function normalizePlate(plate: string): string;
export interface LiveHardwareState {
    online: boolean;
    lastSeenAt: string | null;
    ip: string | null;
    rssi: number | null;
    firmwareVersion: string;
    barrierEntry: "OPEN" | "CLOSED";
    barrierExit: "OPEN" | "CLOSED";
    irEntryTrigger: boolean;
    irEntrySafety: boolean;
    irExitTrigger: boolean;
    irExitSafety: boolean;
    lastRfidUid: string | null;
    lastRfidAt: string | null;
    lastActionMessage: string | null;
    lcd1Lines: [string, string, string, string];
    lcd2Lines: [string, string, string, string];
}
declare class HardwareController {
    private state;
    private lastTelemetrySavedAt;
    private initialized;
    init(): void;
    private ensureDeviceReady;
    getLiveState(): {
        mqtt: {
            mode: "embedded-broker" | "external-broker" | "starting";
            port: number;
            lanIps: string[];
            connectedCount: number;
            clients: {
                clientId: string;
                remoteAddress: string;
                connectedAt: string;
                lastSeenAt: string;
                subscriptions: string[];
            }[];
        };
        online: boolean;
        lastSeenAt: string | null;
        ip: string | null;
        rssi: number | null;
        firmwareVersion: string;
        barrierEntry: "OPEN" | "CLOSED";
        barrierExit: "OPEN" | "CLOSED";
        irEntryTrigger: boolean;
        irEntrySafety: boolean;
        irExitTrigger: boolean;
        irExitSafety: boolean;
        lastRfidUid: string | null;
        lastRfidAt: string | null;
        lastActionMessage: string | null;
        lcd1Lines: [string, string, string, string];
        lcd2Lines: [string, string, string, string];
    };
    private handleMqttMessage;
    private markDeviceOnline;
    private handleStatusEvent;
    private handleCommandAck;
    getParkingCounts(): Promise<{
        total: number;
        available: number;
        availableCar: number;
        availableBike: number;
    }>;
    refreshIdleDisplays(): Promise<void>;
    sendLcdMessage(lcd: 1 | 2, lines: [string, string, string, string], commandId?: string): number;
    sendBarrierCommand(gate: "ENTRY" | "EXIT", action: "OPEN" | "CLOSE", autoCloseMs?: number, commandId?: string): Promise<number>;
    private getLatestDetectedPlate;
    handleIrEvent(data: Record<string, unknown>): Promise<void>;
    processRfidTap(params: {
        uid: string;
        gateHint?: "AUTO" | "ENTRY" | "EXIT";
        plateOverride?: string;
        source?: string;
    }): Promise<{
        ok: boolean;
        direction: "EXIT";
        sessionId: string;
        uid: string;
        licensePlate: string;
        feeVnd: number;
        durationMinutes: number;
        freeSpaces: number;
        totalSpaces: number;
        message: string;
    } | {
        ok: boolean;
        direction: "ENTRY";
        uid: string;
        licensePlate: string;
        message: string;
        sessionId?: undefined;
        spaceCode?: undefined;
        freeSpaces?: undefined;
        totalSpaces?: undefined;
    } | {
        ok: boolean;
        direction: "ENTRY";
        sessionId: string;
        uid: string;
        licensePlate: string;
        spaceCode: string;
        freeSpaces: number;
        totalSpaces: number;
        message: string;
    }>;
    private executeEntryFlow;
    private executeExitFlow;
}
export declare const hardwareController: HardwareController;
export {};
