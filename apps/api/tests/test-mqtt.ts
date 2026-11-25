import mqtt from "mqtt";
import { createInterface } from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";

const deviceId = Bun.env.MQTT_DEVICE_ID ?? "11111111-1111-4111-8111-111111111111";
const brokerUrl = Bun.env.MQTT_URL ?? "mqtt://127.0.0.1:1883";
const username = Bun.env.MQTT_USERNAME;
const password = Bun.env.MQTT_PASSWORD;
const prefix = Bun.env.MQTT_TOPIC_PREFIX ?? "pbl4";
const topic = (name: string) => `${prefix}/device/${deviceId}/${name}`;

type BarrierType = "ENTRY" | "EXIT";
type BarrierStatus = "OPEN" | "CLOSED" | "MOVING" | "FAULT";

const slots = new Map(
    Array.from({ length: Number(Bun.env.MQTT_TEST_SLOTS ?? 4) }, (_, index) => {
        const id = `A-${String(index + 1).padStart(2, "0")}`;
        return [id, { id, sensorId: `gpio-${13 + index}`, occupied: false }];
    }),
);
const barriers = new Map<BarrierType, BarrierStatus>([
    ["ENTRY", "CLOSED"],
    ["EXIT", "CLOSED"],
]);
let lcd = { line1: "SAN SANG", line2: "READY" };
let client: mqtt.MqttClient;
let readline: ReturnType<typeof createInterface>;

function json(value: unknown): string {
    return JSON.stringify(value);
}

function now(): string {
    return new Date().toISOString();
}

function publish(name: string, value: unknown, retain = false): void {
    client.publish(topic(name), json(value), { qos: 1, retain }, (error) => {
        if (error) console.error(`[DEVICE] publish ${name} failed: ${error.message}`);
    });
}

function registration(): void {
    publish(
        "registration",
        {
            deviceId,
            firmwareVersion: "fake-tui-1.0.0",
            sensorCount: slots.size,
            slots: [...slots.values()],
            barriers: ["ENTRY", "EXIT"],
            rfid: { readers: ["ENTRY", "EXIT"] },
            display: { type: "LCD1602" },
        },
        true,
    );
}

function state(): void {
    publish(
        "state",
        {
            deviceId,
            online: true,
            firmwareVersion: "fake-tui-1.0.0",
            slots: [...slots.values()],
            barriers: [...barriers].map(([type, status]) => ({ type, status })),
        },
        true,
    );
}

function event(type: "rfid.read" | "vehicle.presence" | "barrier.status", payload: Record<string, unknown>): void {
    publish("events", { eventId: crypto.randomUUID(), deviceId, type, occurredAt: now(), payload });
}

function ack(commandId: string, status: "ACCEPTED" | "REJECTED" | "COMPLETED" | "ERROR", message: string): void {
    publish("command-ack", { commandId, deviceId, status, message });
}

function setBarrier(type: BarrierType, status: BarrierStatus): void {
    barriers.set(type, status);
    state();
    event("barrier.status", { barrier: type, status });
}

function show(): void {
    console.clear();
    console.log(`broker: ${brokerUrl}`);
    console.log(`device: ${deviceId}`);
    console.log(`LCD:   [${lcd.line1}] [${lcd.line2}]`);
    console.log(`barrier: ${[...barriers].map(([type, status]) => `${type}=${status}`).join("  ")}`);
    console.log(
        `slots: ${[...slots.values()].map((slot) => `${slot.id}=${slot.occupied ? "OCCUPIED" : "FREE"}`).join("  ")}`,
    );
    console.log("\nCommands:");
    console.log("  help                         Show commands");
    console.log("  slot <id> <on|off>           Set parking sensor");
    console.log("  rfid <uid> <entry|exit>      Publish a scan from the chosen lane");
    console.log("  barrier <entry|exit> <open|close>");
    console.log("  lcd <line1> | <line2>        Set LCD 1602 text");
    console.log("  state                        Republish registration and state");
    console.log("  quit                         Disconnect");
}

function handleCommand(message: Record<string, unknown>): void {
    const commandId = typeof message.commandId === "string" ? message.commandId : "";
    const type = typeof message.type === "string" ? message.type : "";
    const payload =
        message.payload && typeof message.payload === "object" ? (message.payload as Record<string, unknown>) : {};
    const barrier = payload.barrier === "EXIT" ? "EXIT" : "ENTRY";

    if (!commandId || typeof message.deviceId !== "string" || message.deviceId !== deviceId) return;
    if (type === "barrier.open" || type === "barrier.close") {
        const status = type.endsWith("open") ? "OPEN" : "CLOSED";
        setBarrier(barrier, status);
        ack(commandId, "COMPLETED", `${barrier} barrier is ${status.toLowerCase()}`);
        return;
    }
    if (type === "barrier.status") {
        ack(commandId, "COMPLETED", `${barrier} barrier is ${barriers.get(barrier)}`);
        return;
    }
    if (type === "display.show_message") {
        lcd = {
            line1: String(payload.line1 ?? "").slice(0, 16),
            line2: String(payload.line2 ?? "").slice(0, 16),
        };
        show();
        ack(commandId, "COMPLETED", "LCD updated");
        return;
    }
    if (type === "buzzer.beep") {
        ack(commandId, "COMPLETED", "Buzzer simulated");
        return;
    }
    ack(commandId, "REJECTED", `Unsupported command: ${type}`);
}

async function inputLoop(): Promise<void> {
    readline = createInterface({ input, output });
    show();
    for await (const line of readline) {
        const command = line.trim();
        const [name, ...args] = command.split(" ");
        if (name === "help" || !name) {
            show();
        } else if (name === "slot" && args.length >= 2) {
            const slotId = args[0];
            const slotAction = args[1];
            const slot = slotId ? slots.get(slotId) : undefined;
            if (!slot || !slotAction || !["on", "off"].includes(slotAction)) {
                console.log("Usage: slot A-01 on|off");
                continue;
            }
            slot.occupied = slotAction === "on";
            state();
            event("vehicle.presence", { slotId: slot.id, sensorId: slot.sensorId, occupied: slot.occupied });
            console.log(`${slot.id} => ${slot.occupied ? "occupied" : "free"}`);
        } else if (name === "rfid") {
            const uid = args[0]?.toUpperCase();
            const direction = args[1]?.toUpperCase();
            if (!uid || !/^(?:[0-9A-F]{2}){2,32}$/.test(uid) || (direction !== "ENTRY" && direction !== "EXIT")) {
                console.log("Usage: rfid <hex-uid> <entry|exit>");
                continue;
            }
            event("rfid.read", { uid, direction });
            console.log(`RFID event published: ${args[0]}`);
        } else if (name === "barrier" && args.length >= 2) {
            const barrierArg = args[0];
            const actionArg = args[1];
            if (!barrierArg || !actionArg) {
                console.log("Usage: barrier entry|exit open|close");
                continue;
            }
            const barrier = barrierArg.toUpperCase();
            const action = actionArg.toLowerCase();
            if ((barrier !== "ENTRY" && barrier !== "EXIT") || (action !== "open" && action !== "close")) {
                console.log("Usage: barrier entry|exit open|close");
                continue;
            }
            setBarrier(barrier, action === "open" ? "OPEN" : "CLOSED");
        } else if (name === "lcd") {
            const [line1 = "", line2 = ""] = args.join(" ").split("|");
            lcd = { line1: line1.trim().slice(0, 16), line2: line2.trim().slice(0, 16) };
            console.log(`LCD => [${lcd.line1}] [${lcd.line2}]`);
        } else if (name === "state") {
            registration();
            state();
            console.log("Registration and state published");
        } else if (name === "quit" || name === "exit") {
            await client.endAsync();
            readline.close();
            return;
        } else {
            console.log("Unknown command. Type help.");
        }
    }
}

client = mqtt.connect(brokerUrl, {
    username,
    password,
    clientId: `pbl4-fake-${deviceId}`,
    reconnectPeriod: 5000,
    will: { topic: topic("availability"), payload: "offline", qos: 1, retain: true },
});
client.on("connect", () => {
    console.log(`[DEVICE] connected to ${brokerUrl}`);
    client.subscribe(topic("commands"), { qos: 1 }, (error) => {
        if (error) {
            console.error(`[DEVICE] subscribe failed: ${error.message}`);
            return;
        }
        publish("availability", "online", true);
        registration();
        state();
        console.log("[DEVICE] registered and listening for commands");
    });
});
client.on("message", (_topic, payload) => {
    try {
        handleCommand(JSON.parse(payload.toString()) as Record<string, unknown>);
    } catch (error) {
        console.error("[DEVICE] invalid command:", error instanceof Error ? error.message : error);
    }
});
client.on("error", (error) => console.error(`[DEVICE] MQTT error: ${error.message}`));
client.on("reconnect", () => console.log("[DEVICE] reconnecting..."));
client.on("offline", () => console.log("[DEVICE] offline"));

await inputLoop();
