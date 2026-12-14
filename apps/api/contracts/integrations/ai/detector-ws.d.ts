import { z } from "zod";
export declare const detectorWireSchema: z.ZodEffects<
    z.ZodObject<
        {
            schemaVersion: z.ZodLiteral<1>;
            type: z.ZodLiteral<"license_plate_detected">;
            eventId: z.ZodString;
            camera: z.ZodEnum<["entry", "exit"]>;
            plate: z.ZodString;
            bbox: z.ZodObject<
                {
                    x1: z.ZodNumber;
                    y1: z.ZodNumber;
                    x2: z.ZodNumber;
                    y2: z.ZodNumber;
                },
                "strict",
                z.ZodTypeAny,
                {
                    x1: number;
                    y1: number;
                    x2: number;
                    y2: number;
                },
                {
                    x1: number;
                    y1: number;
                    x2: number;
                    y2: number;
                }
            >;
            frame: z.ZodObject<
                {
                    width: z.ZodNumber;
                    height: z.ZodNumber;
                },
                "strict",
                z.ZodTypeAny,
                {
                    width: number;
                    height: number;
                },
                {
                    width: number;
                    height: number;
                }
            >;
            confidence: z.ZodOptional<z.ZodNumber>;
            crop: z.ZodOptional<z.ZodString>;
            timestamp: z.ZodString;
        },
        "strict",
        z.ZodTypeAny,
        {
            type: "license_plate_detected";
            eventId: string;
            schemaVersion: 1;
            camera: "entry" | "exit";
            plate: string;
            bbox: {
                x1: number;
                y1: number;
                x2: number;
                y2: number;
            };
            frame: {
                width: number;
                height: number;
            };
            timestamp: string;
            confidence?: number | undefined;
            crop?: string | undefined;
        },
        {
            type: "license_plate_detected";
            eventId: string;
            schemaVersion: 1;
            camera: "entry" | "exit";
            plate: string;
            bbox: {
                x1: number;
                y1: number;
                x2: number;
                y2: number;
            };
            frame: {
                width: number;
                height: number;
            };
            timestamp: string;
            confidence?: number | undefined;
            crop?: string | undefined;
        }
    >,
    {
        type: "license_plate_detected";
        eventId: string;
        schemaVersion: 1;
        camera: "entry" | "exit";
        plate: string;
        bbox: {
            x1: number;
            y1: number;
            x2: number;
            y2: number;
        };
        frame: {
            width: number;
            height: number;
        };
        timestamp: string;
        confidence?: number | undefined;
        crop?: string | undefined;
    },
    {
        type: "license_plate_detected";
        eventId: string;
        schemaVersion: 1;
        camera: "entry" | "exit";
        plate: string;
        bbox: {
            x1: number;
            y1: number;
            x2: number;
            y2: number;
        };
        frame: {
            width: number;
            height: number;
        };
        timestamp: string;
        confidence?: number | undefined;
        crop?: string | undefined;
    }
>;
export type DetectorWireEvent = z.infer<typeof detectorWireSchema>;
export declare class DetectorWsConsumer {
    private readonly url;
    private readonly onDetection?;
    private readonly retryMs;
    readonly recent: DetectorWireEvent[];
    private socket?;
    private timer?;
    private running;
    constructor(url: string, onDetection?: ((event: DetectorWireEvent) => unknown) | undefined, retryMs?: number);
    start(): void;
    stop(): void;
    private connect;
}
