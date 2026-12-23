import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
export declare function handleCameraUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): Promise<void>;
