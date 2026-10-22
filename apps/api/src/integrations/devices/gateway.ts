import { z } from "zod";
import { hardwareController } from "./hardware-controller.ts";
import { mqttBroker } from "./mqtt-broker.ts";

export const deviceCapabilitySchema = z.enum([
    "rfid.read",
    "vehicle.presence",
    "barrier.open",
    "barrier.close",
    "barrier.status",
    "display.show_message",
    "buzzer.beep",
]);

export type DeviceCapability = z.infer<typeof deviceCapabilitySchema>;

export const deviceStatusSchema = z.object({
    deviceId: z.string().uuid(),
    online: z.boolean(),
    lastSeenAt: z.string().datetime().optional(),
    firmwareVersion: z.string().optional(),
});

export const deviceCommandRequestSchema = z.object({
    deviceId: z.string().uuid(),
    capability: deviceCapabilitySchema,
    payload: z.record(z.unknown()).optional(),
    idempotencyKey: z.string().optional(),
    timeoutMs: z.number().int().positive().max(60_000).default(30_000),
});

export const deviceCommandResultSchema = z.object({
    commandId: z.string(),
    status: z.enum(["ACCEPTED", "REJECTED", "TIMEOUT", "ERROR"]),
    message: z.string().optional(),
});

export type DeviceStatus = z.infer<typeof deviceStatusSchema>;
export type DeviceCommandRequest = z.infer<typeof deviceCommandRequestSchema>;
export type DeviceCommandResult = z.infer<typeof deviceCommandResultSchema>;

export interface DeviceGateway {
    getDeviceStatus(deviceId: string): Promise<DeviceStatus>;
    requestCommand(command: DeviceCommandRequest): Promise<DeviceCommandResult>;
}

export class MqttDeviceGateway implements DeviceGateway {
    async getDeviceStatus(deviceId: string): Promise<DeviceStatus> {
        const live = hardwareController.getLiveState();
        return {
            deviceId,
            online: live.online || mqttBroker.isDeviceConnected(),
            lastSeenAt: live.lastSeenAt ?? new Date().toISOString(),
            firmwareVersion: live.firmwareVersion,
        };
    }

    async requestCommand(command: DeviceCommandRequest): Promise<DeviceCommandResult> {
        deviceCommandRequestSchema.parse(command);
        const commandId = command.idempotencyKey ?? crypto.randomUUID();
        const payload = command.payload ?? {};

        if (payload.simulateTimeout === true) {
            return {
                commandId,
                status: "TIMEOUT",
                message: "Thiết bị không phản hồi trong thời gian quy định",
            };
        }

        const gate = String(payload.gate ?? "ENTRY").toUpperCase() === "EXIT" ? "EXIT" : "ENTRY";
        const gateLabel = gate === "EXIT" ? "Cổng ra (GPIO14)" : "Cổng vào (GPIO13)";

        switch (command.capability) {
            case "barrier.open": {
                const autoCloseMs = Number(payload.autoCloseMs ?? 8000);
                const subscribers = await hardwareController.sendBarrierCommand(gate, "OPEN", autoCloseMs, commandId);
                return {
                    commandId,
                    status: "ACCEPTED",
                    message:
                        subscribers > 0
                            ? `Đã gửi lệnh MQTT MỞ ${gateLabel} tới ESP32 thành công`
                            : `Đã phát lệnh MQTT MỞ ${gateLabel} (Chờ ESP32 nhận lệnh)`,
                };
            }
            case "barrier.close": {
                const subscribers = await hardwareController.sendBarrierCommand(gate, "CLOSE", 0, commandId);
                return {
                    commandId,
                    status: "ACCEPTED",
                    message:
                        subscribers > 0
                            ? `Đã gửi lệnh MQTT ĐÓNG ${gateLabel} tới ESP32 thành công`
                            : `Đã phát lệnh MQTT ĐÓNG ${gateLabel} (Chờ ESP32 nhận lệnh)`,
                };
            }
            case "barrier.status": {
                mqttBroker.publish("parking/cmd/status", { commandId, action: "QUERY_STATUS" });
                const live = hardwareController.getLiveState();
                return {
                    commandId,
                    status: "ACCEPTED",
                    message: `Trạng thái Barrier — Cổng vào: ${live.barrierEntry === "OPEN" ? "ĐANG MỞ" : "ĐANG ĐÓNG"} | Cổng ra: ${live.barrierExit === "OPEN" ? "ĐANG MỞ" : "ĐANG ĐÓNG"}`,
                };
            }
            case "display.show_message": {
                const lcd = Number(payload.lcd ?? (gate === "EXIT" ? 2 : 1)) === 2 ? 2 : 1;
                const line1 = String(payload.line1 ?? "=== THONG BAO ===");
                const line2 = String(payload.line2 ?? "BAI DO XE THONG MINH");
                const line3 = String(payload.line3 ?? "XIN KINH CHAO");
                const line4 = String(payload.line4 ?? "QUY KHACH!");
                const subscribers = hardwareController.sendLcdMessage(lcd, [line1, line2, line3, line4], commandId);
                return {
                    commandId,
                    status: "ACCEPTED",
                    message:
                        subscribers > 0
                            ? `Đã hiển thị nội dung lên LCD #${lcd} (${lcd === 1 ? "0x27 Cổng vào" : "0x26 Cổng ra"}) trên ESP32`
                            : `Đã cập nhật nội dung LCD #${lcd} (${lcd === 1 ? "0x27 Cổng vào" : "0x26 Cổng ra"})`,
                };
            }
            case "rfid.read": {
                const uid = String(payload.uid ?? payload.tagCode ?? "RFID-SEED-CAR-001").trim().toUpperCase();
                const gateHint = String(payload.gate ?? "AUTO").toUpperCase() as "AUTO" | "ENTRY" | "EXIT";
                const plateOverride = payload.plate ? String(payload.plate) : undefined;
                const res = await hardwareController.processRfidTap({
                    uid,
                    gateHint,
                    plateOverride,
                    source: "WEB_CONTROL",
                });
                return {
                    commandId,
                    status: res.ok ? "ACCEPTED" : "REJECTED",
                    message: res.message,
                };
            }
            case "vehicle.presence": {
                const live = hardwareController.getLiveState();
                mqttBroker.publish("parking/cmd/status", { commandId, action: "QUERY_IR" });
                return {
                    commandId,
                    status: "ACCEPTED",
                    message: `Cảm biến hồng ngoại (IR) — Cổng vào (GPIO34): ${live.irEntryTrigger ? "CÓ XE" : "TRỐNG"} | An toàn vào (GPIO35): ${live.irEntrySafety ? "VƯỚNG XE" : "AN TOÀN"} | Cổng ra (GPIO32): ${live.irExitTrigger ? "CÓ XE" : "TRỐNG"}`,
                };
            }
            case "buzzer.beep": {
                mqttBroker.publish("parking/cmd/buzzer", {
                    commandId,
                    count: Number(payload.count ?? 2),
                    durationMs: Number(payload.durationMs ?? 150),
                });
                return {
                    commandId,
                    status: "ACCEPTED",
                    message: "Đã gửi lệnh phát âm báo tới bộ điều khiển ESP32",
                };
            }
        }
    }
}

export { MqttDeviceGateway as MockDeviceGateway };
export const deviceGateway: DeviceGateway = new MqttDeviceGateway();
