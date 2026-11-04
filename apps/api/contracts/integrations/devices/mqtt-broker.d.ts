export type MqttMessageHandler = (topic: string, payload: string, clientId: string) => void | Promise<void>;
export declare class MqttBrokerService {
    private server;
    private externalClient;
    private clients;
    private retained;
    private handlers;
    private started;
    private mode;
    onMessage(handler: MqttMessageHandler): void;
    getStatus(): {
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
    hasSubscriberForTopic(topic: string): boolean;
    isDeviceConnected(serialOrId?: string): boolean;
    getLanIps(): string[];
    start(): void;
    private connectToExternalBroker;
    private handleClientSocket;
    private processClientPacket;
    publish(topic: string, payload: unknown): number;
    private dispatchToServerHandlers;
}
export declare const mqttBroker: MqttBrokerService;
