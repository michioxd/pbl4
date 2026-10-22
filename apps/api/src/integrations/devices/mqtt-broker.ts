import net from "node:net";
import os from "node:os";
import { config } from "../../config.ts";

export type MqttMessageHandler = (topic: string, payload: string, clientId: string) => void | Promise<void>;

interface ConnectedClient {
    id: string;
    socket: net.Socket;
    subscriptions: Set<string>;
    connectedAt: Date;
    lastSeenAt: Date;
    remoteAddress: string;
}

function encodeRemainingLength(length: number): number[] {
    const bytes: number[] = [];
    do {
        let encoded = length % 128;
        length = Math.floor(length / 128);
        if (length > 0) encoded |= 0x80;
        bytes.push(encoded);
    } while (length > 0);
    return bytes;
}

function decodeRemainingLength(buffer: Buffer, offset: number): { value: number; bytesUsed: number } | null {
    let multiplier = 1;
    let value = 0;
    let bytesUsed = 0;
    let encodedByte = 0;
    do {
        if (offset + bytesUsed >= buffer.length) return null;
        encodedByte = buffer[offset + bytesUsed]!;
        value += (encodedByte & 127) * multiplier;
        if (multiplier > 128 * 128 * 128) throw new Error("Malformed Remaining Length");
        multiplier *= 128;
        bytesUsed++;
    } while ((encodedByte & 128) !== 0);
    return { value, bytesUsed };
}

function buildPublishPacket(topic: string, payload: string | Buffer): Buffer {
    const topicBuf = Buffer.from(topic, "utf8");
    const payloadBuf = typeof payload === "string" ? Buffer.from(payload, "utf8") : payload;
    const varHeader = Buffer.alloc(2 + topicBuf.length);
    varHeader.writeUInt16BE(topicBuf.length, 0);
    topicBuf.copy(varHeader, 2);
    const remLen = varHeader.length + payloadBuf.length;
    const header = Buffer.from([0x30, ...encodeRemainingLength(remLen)]);
    return Buffer.concat([header, varHeader, payloadBuf]);
}

function topicMatches(filter: string, topic: string): boolean {
    if (filter === "#" || filter === topic) return true;
    const filterParts = filter.split("/");
    const topicParts = topic.split("/");
    for (let i = 0; i < filterParts.length; i++) {
        const fp = filterParts[i];
        if (fp === "#") return true;
        if (i >= topicParts.length) return false;
        if (fp !== "+" && fp !== topicParts[i]) return false;
    }
    return filterParts.length === topicParts.length;
}

export class MqttBrokerService {
    private server: net.Server | null = null;
    private externalClient: net.Socket | null = null;
    private clients = new Map<net.Socket, ConnectedClient>();
    private handlers: MqttMessageHandler[] = [];
    private started = false;
    private mode: "embedded-broker" | "external-broker" | "starting" = "starting";

    public onMessage(handler: MqttMessageHandler) {
        this.handlers.push(handler);
    }

    public getStatus() {
        const connectedClients = Array.from(this.clients.values()).map((c) => ({
            clientId: c.id,
            remoteAddress: c.remoteAddress,
            connectedAt: c.connectedAt.toISOString(),
            lastSeenAt: c.lastSeenAt.toISOString(),
            subscriptions: Array.from(c.subscriptions),
        }));
        return {
            mode: this.mode,
            port: config.mqttPort,
            lanIps: this.getLanIps(),
            connectedCount: connectedClients.length,
            clients: connectedClients,
        };
    }

    public isDeviceConnected(serialOrId?: string): boolean {
        if (this.mode === "external-broker" && this.externalClient && !this.externalClient.destroyed) {
            return true;
        }
        if (!serialOrId) return this.clients.size > 0;
        for (const client of this.clients.values()) {
            if (client.id.includes(serialOrId) || client.id.startsWith("ESP32")) return true;
        }
        return this.clients.size > 0;
    }

    public getLanIps(): string[] {
        const interfaces = os.networkInterfaces();
        const ips: string[] = [];
        for (const list of Object.values(interfaces)) {
            if (!list) continue;
            for (const iface of list) {
                if (iface.family === "IPv4" && !iface.internal) {
                    ips.push(iface.address);
                }
            }
        }
        return ips.length > 0 ? ips : ["127.0.0.1"];
    }

    public start() {
        if (this.started) return;
        this.started = true;

        const server = net.createServer((socket) => this.handleClientSocket(socket));
        server.on("error", (err: NodeJS.ErrnoException) => {
            if (err.code === "EADDRINUSE") {
                console.log(
                    `[MQTT] Port ${config.mqttPort} đang chạy Mosquitto ngoài -> Kết nối chế độ MQTT Client...`,
                );
                this.connectToExternalBroker();
            } else {
                console.error("[MQTT] Broker error:", err.message);
            }
        });

        server.listen(config.mqttPort, config.mqttHost, () => {
            this.server = server;
            this.mode = "embedded-broker";
            const ips = this.getLanIps();
            console.log(
                `[MQTT] Embedded MQTT Broker v3.1.1 đang lắng nghe tại ${config.mqttHost}:${config.mqttPort} (LAN IP: ${ips.join(", ")})`,
            );
        });
    }

    private connectToExternalBroker() {
        this.mode = "external-broker";
        const sock = net.createConnection({ host: "127.0.0.1", port: config.mqttPort }, () => {
            this.externalClient = sock;
            // Send CONNECT packet
            const clientId = `pbl4-api-${Math.random().toString(16).slice(2, 8)}`;
            const idBuf = Buffer.from(clientId, "utf8");
            const varHeader = Buffer.from([0x00, 0x04, 0x4d, 0x51, 0x54, 0x54, 0x04, 0x02, 0x00, 0x3c]);
            const payload = Buffer.alloc(2 + idBuf.length);
            payload.writeUInt16BE(idBuf.length, 0);
            idBuf.copy(payload, 2);
            const remLen = varHeader.length + payload.length;
            sock.write(Buffer.concat([Buffer.from([0x10, ...encodeRemainingLength(remLen)]), varHeader, payload]));

            // Subscribe to parking/#
            const topic = "parking/#";
            const tBuf = Buffer.from(topic, "utf8");
            const subPayload = Buffer.alloc(2 + 2 + tBuf.length + 1);
            subPayload.writeUInt16BE(1, 0); // packet id 1
            subPayload.writeUInt16BE(tBuf.length, 2);
            tBuf.copy(subPayload, 4);
            subPayload[4 + tBuf.length] = 0x00;
            sock.write(Buffer.concat([Buffer.from([0x82, ...encodeRemainingLength(subPayload.length)]), subPayload]));
            console.log(`[MQTT] Đã kết nối tới External MQTT Broker tại 127.0.0.1:${config.mqttPort}`);
        });

        let rxBuffer = Buffer.alloc(0);
        sock.on("data", (chunk: Buffer | string) => {
            const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
            rxBuffer = Buffer.concat([rxBuffer, buf]);
            while (rxBuffer.length >= 2) {
                const decoded = decodeRemainingLength(rxBuffer, 1);
                if (!decoded) break;
                const totalLen = 1 + decoded.bytesUsed + decoded.value;
                if (rxBuffer.length < totalLen) break;
                const packet = rxBuffer.subarray(0, totalLen);
                rxBuffer = rxBuffer.subarray(totalLen);
                const packetType = packet[0]! >> 4;
                if (packetType === 3) {
                    const qos = (packet[0]! >> 1) & 0x03;
                    let idx = 1 + decoded.bytesUsed;
                    const topicLen = packet.readUInt16BE(idx);
                    idx += 2;
                    const topic = packet.subarray(idx, idx + topicLen).toString("utf8");
                    idx += topicLen;
                    if (qos > 0) idx += 2;
                    const message = packet.subarray(idx).toString("utf8");
                    this.dispatchToServerHandlers(topic, message, "external-broker");
                }
            }
        });

        // Ping every 30s
        const pingTimer = setInterval(() => {
            if (!sock.destroyed) sock.write(Buffer.from([0xc0, 0x00]));
        }, 30_000);

        sock.on("close", () => {
            clearInterval(pingTimer);
            this.externalClient = null;
            setTimeout(() => this.connectToExternalBroker(), 3000);
        });
        sock.on("error", () => {
            clearInterval(pingTimer);
        });
    }

    private handleClientSocket(socket: net.Socket) {
        const client: ConnectedClient = {
            id: `anon-${Math.random().toString(16).slice(2, 8)}`,
            socket,
            subscriptions: new Set(),
            connectedAt: new Date(),
            lastSeenAt: new Date(),
            remoteAddress: socket.remoteAddress ?? "unknown",
        };
        this.clients.set(socket, client);

        let rxBuffer = Buffer.alloc(0);

        socket.on("data", (chunk: Buffer | string) => {
            client.lastSeenAt = new Date();
            const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
            rxBuffer = Buffer.concat([rxBuffer, buf]);

            try {
                while (rxBuffer.length >= 2) {
                    const decoded = decodeRemainingLength(rxBuffer, 1);
                    if (!decoded) break;
                    const totalLen = 1 + decoded.bytesUsed + decoded.value;
                    if (rxBuffer.length < totalLen) break;

                    const packet = rxBuffer.subarray(0, totalLen);
                    rxBuffer = rxBuffer.subarray(totalLen);
                    this.processClientPacket(client, packet, decoded.bytesUsed);
                }
            } catch (err) {
                console.error(`[MQTT] Lỗi xử lý gói tin từ ${client.id}:`, err);
                socket.destroy();
            }
        });

        socket.on("close", () => {
            this.clients.delete(socket);
            console.log(`[MQTT] Thiết bị ngắt kết nối: ${client.id} (${client.remoteAddress})`);
        });

        socket.on("error", () => {
            this.clients.delete(socket);
        });
    }

    private processClientPacket(client: ConnectedClient, packet: Buffer, remLenBytes: number) {
        const headerByte = packet[0]!;
        const packetType = headerByte >> 4;
        let idx = 1 + remLenBytes;

        switch (packetType) {
            case 1: {
                // CONNECT
                const protoLen = packet.readUInt16BE(idx);
                idx += 2 + protoLen;
                idx += 1; // protocol level
                idx += 1; // connect flags
                idx += 2; // keep alive
                if (idx + 2 <= packet.length) {
                    const clientIdLen = packet.readUInt16BE(idx);
                    idx += 2;
                    if (clientIdLen > 0 && idx + clientIdLen <= packet.length) {
                        client.id = packet.subarray(idx, idx + clientIdLen).toString("utf8");
                    }
                }
                // Reply CONNACK
                client.socket.write(Buffer.from([0x20, 0x02, 0x00, 0x00]));
                console.log(`[MQTT] Thiết bị đã kết nối: ${client.id} (${client.remoteAddress})`);
                this.dispatchToServerHandlers(
                    "parking/internal/connected",
                    JSON.stringify({ clientId: client.id, ip: client.remoteAddress }),
                    client.id,
                );
                break;
            }
            case 3: {
                // PUBLISH
                const qos = (headerByte >> 1) & 0x03;
                const topicLen = packet.readUInt16BE(idx);
                idx += 2;
                const topic = packet.subarray(idx, idx + topicLen).toString("utf8");
                idx += topicLen;
                let pktIdMSB = 0;
                let pktIdLSB = 0;
                if (qos > 0) {
                    pktIdMSB = packet[idx]!;
                    pktIdLSB = packet[idx + 1]!;
                    idx += 2;
                }
                const payloadBuf = packet.subarray(idx);
                const payloadStr = payloadBuf.toString("utf8");

                if (qos === 1) {
                    // Reply PUBACK
                    client.socket.write(Buffer.from([0x40, 0x02, pktIdMSB, pktIdLSB]));
                }

                // Route to other subscribed MQTT clients
                const outPacket = buildPublishPacket(topic, payloadBuf);
                for (const other of this.clients.values()) {
                    if (other.socket.destroyed) continue;
                    for (const sub of other.subscriptions) {
                        if (topicMatches(sub, topic)) {
                            other.socket.write(outPacket);
                            break;
                        }
                    }
                }

                // Route to internal server handlers
                this.dispatchToServerHandlers(topic, payloadStr, client.id);
                break;
            }
            case 8: {
                // SUBSCRIBE
                const pktIdMSB = packet[idx]!;
                const pktIdLSB = packet[idx + 1]!;
                idx += 2;
                const returnCodes: number[] = [];
                while (idx + 2 <= packet.length) {
                    const filterLen = packet.readUInt16BE(idx);
                    idx += 2;
                    const filter = packet.subarray(idx, idx + filterLen).toString("utf8");
                    idx += filterLen;
                    const _qos = packet[idx] ?? 0;
                    idx += 1;
                    client.subscriptions.add(filter);
                    returnCodes.push(0x00);
                    console.log(`[MQTT] ${client.id} đăng ký nhận: ${filter}`);
                }
                const remLen = 2 + returnCodes.length;
                const suback = Buffer.from([0x90, ...encodeRemainingLength(remLen), pktIdMSB, pktIdLSB, ...returnCodes]);
                client.socket.write(suback);
                break;
            }
            case 10: {
                // UNSUBSCRIBE
                const pktIdMSB = packet[idx]!;
                const pktIdLSB = packet[idx + 1]!;
                client.socket.write(Buffer.from([0xb0, 0x02, pktIdMSB, pktIdLSB]));
                break;
            }
            case 12: {
                // PINGREQ -> PINGRESP
                client.socket.write(Buffer.from([0xd0, 0x00]));
                break;
            }
            case 14: {
                // DISCONNECT
                client.socket.end();
                this.clients.delete(client.socket);
                break;
            }
        }
    }

    public publish(topic: string, payload: unknown): number {
        const message = typeof payload === "string" ? payload : JSON.stringify(payload);
        const packet = buildPublishPacket(topic, message);
        let delivered = 0;

        if (this.mode === "external-broker" && this.externalClient && !this.externalClient.destroyed) {
            this.externalClient.write(packet);
            delivered++;
        }

        for (const client of this.clients.values()) {
            if (client.socket.destroyed) continue;
            for (const sub of client.subscriptions) {
                if (topicMatches(sub, topic)) {
                    client.socket.write(packet);
                    delivered++;
                    break;
                }
            }
        }
        return delivered;
    }

    private dispatchToServerHandlers(topic: string, payload: string, clientId: string) {
        for (const handler of this.handlers) {
            Promise.resolve(handler(topic, payload, clientId)).catch((err) => {
                console.error(`[MQTT] Handler error on topic ${topic}:`, err);
            });
        }
    }
}

export const mqttBroker = new MqttBrokerService();
