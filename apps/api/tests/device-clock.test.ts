import { expect, test } from "bun:test";
import { MqttDeviceGateway } from "../src/integrations/devices/gateway.ts";

test("clock reply is fresh, scoped to its device, and never retained", async () => {
    const published: { topic: string; body: string; options: object }[] = [];
    const gateway = Object.assign(Object.create(MqttDeviceGateway.prototype), {
        prefix: "pbl4",
        client: {
            publishAsync: async (topic: string, body: string, options: object) => {
                published.push({ topic, body, options });
            },
        },
    }) as { handleMessage(topic: string, payload: Buffer, retained?: boolean): Promise<void> };
    const deviceId = "00000000-0000-4000-8000-5878e9f4e9d4";
    const topic = `pbl4/device/${deviceId}/time-request`;
    const nonce = "0123456789abcdef0123456789abcdef";
    await gateway.handleMessage(topic, Buffer.from(nonce), true);
    await gateway.handleMessage(topic, Buffer.from(nonce.slice(1)));
    await gateway.handleMessage(topic, Buffer.from(nonce.replace("a", "g")));
    await gateway.handleMessage(topic.replace(deviceId, "invalid-device"), Buffer.from(nonce));
    await gateway.handleMessage(`${topic}/extra`, Buffer.from(nonce));
    await gateway.handleMessage(topic.replace("pbl4/", "other/"), Buffer.from(nonce));
    expect(published).toEqual([]);

    const before = Date.now();
    await gateway.handleMessage(topic, Buffer.from(nonce));
    expect(published).toHaveLength(1);
    const reply = published[0]!;
    expect(reply.topic).toBe(`pbl4/device/${deviceId}/time-response`);
    expect(reply.options).toEqual({ qos: 1, retain: false });
    const body = JSON.parse(reply.body);
    expect(body.nonce).toBe(nonce);
    expect(body.epochMs).toBeGreaterThanOrEqual(before);
    expect(body.epochMs).toBeLessThanOrEqual(Date.now());
});
