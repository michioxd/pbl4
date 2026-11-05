export declare const config: {
    production: boolean;
    integrationMode: string;
    mqttUrl: string;
    mqttUsername: string | undefined;
    mqttPassword: string | undefined;
    mqttTopicPrefix: string;
    deviceHeartbeatMs: number;
    cameraMode: string;
    cameraRelayUrl: string;
    cameraRelayToken: string | undefined;
    detectorWsUrl: string | undefined;
    port: number;
    frontendOrigin: string;
};
export declare function databaseUrl(): string;
