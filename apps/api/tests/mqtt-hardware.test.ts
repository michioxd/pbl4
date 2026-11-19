import { describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { mqttBroker } from "../src/integrations/devices/mqtt-broker.ts";
import { hardwareController, toLcdAscii, normalizePlate } from "../src/integrations/devices/hardware-controller.ts";

describe("MQTT Hardware Broker & Controller", () => {
    test("toLcdAscii strips Vietnamese accents and formats to 20 chars", () => {
        expect(toLcdAscii("Bãi Đỗ Xe Thông Minh AI")).toBe("Bai Do Xe Thong Minh");
        expect(toLcdAscii("CỔNG VÀO HỢP LỆ")).toBe("CONG VAO HOP LE");
        expect(normalizePlate("29AB - 226.58")).toBe("29AB22658");
    });

    test("ESP32 MQTT client connects, subscribes to parking/cmd/#, and receives LCD & Barrier packets", async () => {
        const writtenBuffers: Buffer[] = [];
        const mockSocket = Object.assign(new EventEmitter(), {
            destroyed: false,
            remoteAddress: "192.168.100.55",
            write(buf: Buffer) {
                writtenBuffers.push(buf);
                return true;
            },
            end() {
                this.destroyed = true;
            },
            destroy() {
                this.destroyed = true;
            },
        });

        // Attach mock ESP32 socket to broker
        (mqttBroker as unknown as { handleClientSocket: (s: unknown) => void }).handleClientSocket(mockSocket);

        // 1. ESP32 sends MQTT CONNECT ("ESP32-CTRL-01")
        const id = Buffer.from("ESP32-CTRL-01", "utf8");
        const connectPacket = Buffer.concat([
            Buffer.from([0x10, 12 + id.length, 0x00, 0x04, 0x4d, 0x51, 0x54, 0x54, 0x04, 0x02, 0x00, 0x3c]),
            Buffer.from([0x00, id.length]),
            id,
        ]);
        mockSocket.emit("data", connectPacket);

        // Verify CONNACK (0x20 0x02 0x00 0x00)
        expect(writtenBuffers.length).toBeGreaterThanOrEqual(1);
        expect(writtenBuffers[0]?.[0]).toBe(0x20);

        // 2. ESP32 sends MQTT SUBSCRIBE ("parking/cmd/#")
        const filter = Buffer.from("parking/cmd/#", "utf8");
        const subPacket = Buffer.concat([
            Buffer.from([0x82, 5 + filter.length, 0x00, 0x01, 0x00, filter.length]),
            filter,
            Buffer.from([0x00]),
        ]);
        mockSocket.emit("data", subPacket);

        // Verify SUBACK (0x90)
        expect(writtenBuffers[1]?.[0]).toBe(0x90);

        // 3. Server sends LCD, Barrier, and Buzzer commands
        hardwareController.sendLcdMessage(1, [
            "== XE VAO HOP LE ==",
            "BS: 29AB22658",
            "VI TRI DO: A03",
            "TRONG: 16/20 CHO",
        ]);
        await hardwareController.sendBarrierCommand("ENTRY", "OPEN", 5000);
        const tapBeep = hardwareController.sendRfidFeedbackBeep("tap");
        const okBeep = hardwareController.sendRfidFeedbackBeep("success");
        const errBeep = hardwareController.sendRfidFeedbackBeep("error");

        expect(tapBeep.sent).toBe(true);
        expect(okBeep.sent).toBe(true);
        expect(errBeep.sent).toBe(true);

        const allSentText = Buffer.concat(writtenBuffers).toString("utf8");
        expect(allSentText).toContain("parking/cmd/lcd");
        expect(allSentText).toContain("29AB22658");
        expect(allSentText).toContain("parking/cmd/barrier");
        expect(allSentText).toContain('"action":"OPEN"');
        expect(allSentText).toContain("parking/cmd/buzzer");
        expect(allSentText).toContain('"pattern":"tap","count":1,"durationMs":80');
        expect(allSentText).toContain('"pattern":"success","count":2,"durationMs":70');
        expect(allSentText).toContain('"pattern":"error","count":1,"durationMs":600');
    });
});

