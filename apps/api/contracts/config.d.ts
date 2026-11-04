export declare function databaseUrl(): string;
export declare const config: {
    production: boolean;
    integrationMode: string;
    mqttUrl: string;
    mqttUsername: string | undefined;
    mqttPassword: string | undefined;
    mqttTopicPrefix: string;
    mqttPort: number;
    mqttHost: string;
    cameraMode: string;
    cameraRelayUrl: string;
    cameraRelayToken: string | undefined;
    detectorWsUrl: string | undefined;
    detectorUrl: string;
    port: number;
    frontendOrigin: string;
};
