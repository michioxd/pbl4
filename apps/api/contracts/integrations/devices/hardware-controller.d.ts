export declare function toLcdAscii(input: string, maxLen?: number): string;
export declare function normalizePlate(plate: string): string;
export interface SlotSensorState {
    slotIndex: number;
    spaceId: string | null;
    code: string;
    pin?: number;
    sensorModel?: string;
    pending?: boolean;
    ratio?: number;
    samples: number[];
    average: number;
    occupied: boolean;
    lastChangedAt: string | null;
}
export declare const FLYING_FISH_SLOT_PINS: readonly [32, 33, 34, 35];
/**
 * Mô phỏng bộ lọc chống nhiễu 2 tầng MH-Sensor-Series (Flying Fish) giống firmware ESP32:
 * - Lấy mẫu mỗi 50ms, cửa sổ trượt 20 mẫu (1.0s), hysteresis >= 75% có xe / <= 25% trống.
 * - Dwell-Time bất đối xứng: phải giữ ổn định >= occupyDwellMs (2500ms) mới xác nhận CÓ XE,
 *   nhằm loại bỏ hoàn toàn nhiễu khi người đi bộ lướt qua cảm biến.
 */
export declare function simulateFlyingFishFilter(samples50ms: boolean[], occupyDwellMs?: number, freeDwellMs?: number): {
    occupied: boolean;
    smoothed: boolean;
    pendingState: boolean;
    ratio: number;
    transitions: {
        timeMs: number;
        occupied: boolean;
    }[];
};
export interface PendingGateDetection {
    plateNumber: string;
    normalizedPlate: string;
    confidence: number;
    isRegistered: boolean;
    vehicleId: string | null;
    detectionId?: string;
    detectedAt: number;
}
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
    rfidEnrollUntil: string | null;
    lastActionMessage: string | null;
    entryScreenMessage: string;
    exitScreenMessage: string;
    lcd1Lines: [string, string, string, string];
    lcd2Lines: [string, string, string, string];
    slotSensors: SlotSensorState[];
}
declare class HardwareController {
    private state;
    private pendingEntry;
    private pendingExit;
    private entryResetTimer;
    private exitResetTimer;
    private enrollTimer;
    private lastTelemetrySavedAt;
    private initialized;
    init(): void;
    private ensureDeviceReady;
    syncSlotSensorsFromDb(): Promise<void>;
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
        rfidEnrollUntil: string | null;
        lastActionMessage: string | null;
        entryScreenMessage: string;
        exitScreenMessage: string;
        lcd1Lines: [string, string, string, string];
        lcd2Lines: [string, string, string, string];
        slotSensors: SlotSensorState[];
    };
    private scheduleEntryIdleReset;
    private scheduleExitIdleReset;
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
    /**
     * Logic mục 2: Khi không detect gì:
     * - Màn hình cổng vào hiện: "Lối vào, còn trống... slot"
     * - Màn hình cổng ra hiện: "Lối ra"
     */
    refreshEntryIdleDisplay(): Promise<void>;
    refreshExitIdleDisplay(): Promise<void>;
    refreshIdleDisplays(): Promise<void>;
    sendLcdMessage(lcd: 1 | 2, lines: [string, string, string, string], commandId?: string): number;
    sendBuzzerCommand(params: {
        pattern?: "tap" | "success" | "error";
        count?: number;
        durationMs?: number;
        gapMs?: number;
        commandId?: string;
    }): {
        sent: boolean;
        commandId: string;
    };
    sendRfidFeedbackBeep(pattern: "tap" | "success" | "error"): {
        sent: boolean;
        commandId: string;
    };
    sendBarrierCommand(gate: "ENTRY" | "EXIT", action: "OPEN" | "CLOSE", autoCloseMs?: number, commandId?: string): Promise<number>;
    /**
     * Logic mục 1 & 3: Xử lý khi camera detect biển số ở cổng vào hoặc cổng ra.
     */
    onPlateDetected(params: {
        direction: "ENTRY" | "EXIT";
        plateNumber: string;
        confidence: number;
        detectionId?: string;
    }): Promise<void>;
    private getLatestDetectedPlateForGate;
    /**
     * Logic mục 4: Cảm biến tại 4 slot bên trong
     * - Khi cảm biến ở 4 slot bên trong nhận ra có xe:
     *   + => log slot đó đã có xe và ngược lại.
     *   + (Lấy trung bình sao cho thực tế)
     */
    updateSlotSensorSample(params: {
        slotIndex: number;
        occupied?: boolean;
        distanceCm?: number;
        source?: string;
        forceConfirm?: boolean;
        pin?: number;
        ratio?: number;
        pending?: boolean;
    }): Promise<{
        slotIndex: number;
        code: string;
        pin: number | undefined;
        occupied: boolean;
        average: number;
        ratio: number;
        samples: number[];
        stateChanged: boolean;
    } | null>;
    /**
     * Cho phép đẩy đủ cửa sổ mẫu (xác nhận ngay lập tức qua bộ lọc trung bình) khi test trên giao diện
     * hoặc nhận mảng 4 slot từ ESP32 qua MQTT (đã lọc 20 mẫu + giữ ổn định 2.5s chống nhiễu).
     */
    handleSlotSensorMqtt(data: Record<string, unknown>): Promise<void>;
    handleIrEvent(data: Record<string, unknown>): Promise<void>;
    /**
     * Xử lý quẹt thẻ RFID theo đúng Logic nghiệp vụ:
     * 1. Cổng vào (ENTRY):
     *    - TH1 (Đã đăng ký): Quẹt thẻ trùng với biển đã đăng ký -> Mở cổng cho vào, thông báo "quẹt thẻ thành công", => log
     *    - TH2 (Chưa đăng ký):
     *      + Nếu là biển số của xe đã ở bên trong, hoặc xe đã đăng ký (hoặc thẻ của xe khác) -> Từ chối và nói: "xin vui lòng nhận thẻ khác", => log
     *      + Hợp lệ -> Lưu `biển số xe + thẻ`, mở cổng cho vào, thông báo "quẹt thẻ thành công", => log
     * 3. Cổng ra (EXIT):
     *    - Áp dụng cho cả Đã đăng ký & Chưa đăng ký:
     *      + Quẹt thẻ trùng với biển số -> Mở cổng cho ra
     *      + Thông báo: "Chi phí: ..., chúc thượng lộ bình an"
     *      + => log
     */
    recordRfidRead(uid: string): {
        uid: string;
        capturedByEnroll: boolean;
    };
    startRfidEnrollment(durationMs?: number): {
        enrollUntil: string;
        lastRfidUid: string | null;
        lastRfidAt: string | null;
    };
    cancelRfidEnrollment(): {
        ok: boolean;
    };
    processRfidTap(params: {
        uid: string;
        gateHint?: "AUTO" | "ENTRY" | "EXIT";
        plateOverride?: string;
        source?: string;
    }): Promise<{
        ok: boolean;
        direction: "ENTRY";
        sessionId: string;
        uid: string;
        licensePlate: string;
        freeSpaces: number;
        totalSpaces: number;
        message: string;
    } | {
        ok: boolean;
        direction: "EXIT";
        uid: string;
        licensePlate: string;
        message: string;
        sessionId?: undefined;
        feeVnd?: undefined;
        durationMinutes?: undefined;
        freeSpaces?: undefined;
        totalSpaces?: undefined;
    } | {
        ok: boolean;
        direction: "EXIT";
        sessionId: string;
        uid: string;
        licensePlate: string;
        feeVnd: number;
        durationMinutes: number;
        message: string;
        freeSpaces?: undefined;
        totalSpaces?: undefined;
    } | {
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
    }>;
    private executeEntryFlow;
    /**
     * Logic mục 3: Khi detect biển số ở cổng ra:
     * - Áp dụng cho cả 2 trường hợp: Đã đăng ký & Chưa đăng ký:
     *   + Màn hình hiện: "Xe biển số..., xin vui lòng quẹt thẻ"
     *   + Quẹt thẻ trùng với biển số -> Mở cổng cho ra.
     *   + Thông báo: "Chi phí: ..., chúc thượng lộ bình an"
     *   + => log
     */
    private executeExitFlow;
}
export declare const hardwareController: HardwareController;
export {};
