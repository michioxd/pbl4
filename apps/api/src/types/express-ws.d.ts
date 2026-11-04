declare module "express-ws" {
    import type { Express } from "express";
    import type { Server } from "node:http";
    import type { WebSocketServer } from "ws";

    interface ExpressWsResult {
        app: Express;
        getWss(): WebSocketServer;
    }

    function expressWs(app: Express, server?: Server, options?: object): ExpressWsResult;
    export default expressWs;
}
