# api

## Session cookies

Login sets an HttpOnly session cookie; subsequent requests must send it. The Express tRPC adapter forwards `ctx.resHeaders` through `responseMeta`, including login/logout `Set-Cookie` headers. Keep this forwarding enabled when changing adapters. The web client uses the same-origin `/trpc` endpoint; production cookies require HTTPS.

## Optional Python detector feed

Set `DETECTOR_WS_URL=ws://127.0.0.1:8765/ws/detections` to connect; omit it to leave ingestion disabled. The consumer reconnects after disconnects and stops when the API server closes. Valid JSON events use `schemaVersion: 1`, `type: "license_plate_detected"`, UUID `eventId`, `camera: "entry" | "exit"`, plate such as `30A-12345`, pixel `bbox: {x1,y1,x2,y2}`, `frame: {width,height}`, optional detector `confidence` (0–1), and UTC ISO `timestamp`. OCR confidence is not inferred.

The detection provider maps `entry`/`exit` to the active camera registered for each lane. Realtime events feed `gates.preview` and the live gate workflow. A scan requires a recent detection in the same lane; it never requests fallback OCR. Evidence is persisted only when a scan is accepted or an exit quote is prepared. A full lot blocks entry, not exit.

RFID readers report `ENTRY` or `EXIT` explicitly. An unregistered UID is a visitor pass; a registered UID must match its vehicle. The same card and plate are required to leave. Wallet-funded member exits open automatically; visitors and members without sufficient balance wait for an operator to confirm payment in the exit panel while the plate is still visible. Any old visitor sessions created without a card must be reconciled using the existing manual-exit flow. See [MQTT device protocol](../../docs/mqtt-device-protocol.md) for firmware and wiring.

The consumer also keeps the latest 100 wire events for diagnostics. There is no replay: database/mapping failures are logged and are not retried; add durable delivery when lossless ingestion is required.

To install dependencies:

```bash
bun install
```

To run:

```bash
bun run start
```

This project was created using `bun init` in bun v1.3.14. [Bun](https://bun.com) is a fast all-in-one JavaScript runtime.
