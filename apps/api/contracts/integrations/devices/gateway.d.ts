import { z } from "zod";
export declare const deviceCapabilitySchema: z.ZodEnum<["rfid.read", "vehicle.presence", "barrier.open", "barrier.close", "barrier.status", "display.show_message", "buzzer.beep"]>;
export type DeviceCapability = z.infer<typeof deviceCapabilitySchema>;
export declare const deviceStatusSchema: z.ZodObject<{
    deviceId: z.ZodString;
    online: z.ZodBoolean;
    lastSeenAt: z.ZodOptional<z.ZodString>;
    firmwareVersion: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    deviceId: string;
    online: boolean;
    firmwareVersion?: string | undefined;
    lastSeenAt?: string | undefined;
}, {
    deviceId: string;
    online: boolean;
    firmwareVersion?: string | undefined;
    lastSeenAt?: string | undefined;
}>;
export declare const deviceCommandRequestSchema: z.ZodObject<{
    deviceId: z.ZodString;
    capability: z.ZodEnum<["rfid.read", "vehicle.presence", "barrier.open", "barrier.close", "barrier.status", "display.show_message", "buzzer.beep"]>;
    payload: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodUnknown>>;
    idempotencyKey: z.ZodOptional<z.ZodString>;
    timeoutMs: z.ZodDefault<z.ZodNumber>;
}, "strip", z.ZodTypeAny, {
    deviceId: string;
    capability: "rfid.read" | "vehicle.presence" | "barrier.open" | "barrier.close" | "barrier.status" | "display.show_message" | "buzzer.beep";
    timeoutMs: number;
    idempotencyKey?: string | undefined;
    payload?: Record<string, unknown> | undefined;
}, {
    deviceId: string;
    capability: "rfid.read" | "vehicle.presence" | "barrier.open" | "barrier.close" | "barrier.status" | "display.show_message" | "buzzer.beep";
    idempotencyKey?: string | undefined;
    payload?: Record<string, unknown> | undefined;
    timeoutMs?: number | undefined;
}>;
export declare const deviceCommandResultSchema: z.ZodObject<{
    commandId: z.ZodString;
    status: z.ZodEnum<["ACCEPTED", "REJECTED", "TIMEOUT", "ERROR"]>;
    message: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    status: "TIMEOUT" | "ACCEPTED" | "REJECTED" | "ERROR";
    commandId: string;
    message?: string | undefined;
}, {
    status: "TIMEOUT" | "ACCEPTED" | "REJECTED" | "ERROR";
    commandId: string;
    message?: string | undefined;
}>;
export type DeviceStatus = z.infer<typeof deviceStatusSchema>;
export type DeviceCommandRequest = z.infer<typeof deviceCommandRequestSchema>;
export type DeviceCommandResult = z.infer<typeof deviceCommandResultSchema>;
export interface DeviceGateway {
    getDeviceStatus(deviceId: string): Promise<DeviceStatus>;
    requestCommand(command: DeviceCommandRequest): Promise<DeviceCommandResult>;
}
export declare class MqttDeviceGateway implements DeviceGateway {
    getDeviceStatus(deviceId: string): Promise<DeviceStatus>;
    requestCommand(command: DeviceCommandRequest): Promise<DeviceCommandResult>;
}
export { MqttDeviceGateway as MockDeviceGateway };
export declare const deviceGateway: DeviceGateway;
