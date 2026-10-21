import { z } from "zod";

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

// ponytail: MQTT adapter; implement when ESP32 MQTT broker details are known
export class MockDeviceGateway implements DeviceGateway {
    async getDeviceStatus(deviceId: string): Promise<DeviceStatus> {
        return { deviceId, online: false };
    }

    async requestCommand(command: DeviceCommandRequest): Promise<DeviceCommandResult> {
        deviceCommandRequestSchema.parse(command);
        if (command.payload?.simulateTimeout === true)
            return {
                commandId: command.idempotencyKey ?? crypto.randomUUID(),
                status: "TIMEOUT",
                message: "Mô phỏng hết thời gian chờ",
            };
        return {
            commandId: command.idempotencyKey ?? crypto.randomUUID(),
            status: "ACCEPTED",
            message: `Mô phỏng: ${command.capability}`,
        };
    }
}

export const deviceGateway: DeviceGateway = new MockDeviceGateway();
