# JPEG relay protocol v1

One complete envelope per binary WebSocket message; no application fragmentation,
Base64, image decoding, or transcoding. All integers are unsigned, big-endian.
Never transmit a native C++ struct.

| Offset | Width | Value |
| --- | --- | --- |
| 0 | 4 | ASCII `JPR1` (hex `4a 50 52 31`) |
| 4 | 1 | Version `1` |
| 5 | 3 | Reserved, all zero |
| 8 | 8 | Frame sequence |
| 16 | 8 | Capture timestamp, microseconds since camera boot |
| 24 | 4 | JPEG byte length, excluding the 28-byte header |
| 28 | length | JPEG bytes |

Length must exactly match the message, be at least four, and not exceed the
configured JPEG limit. SOI `ff d8` and EOI `ff d9` markers are required; this is
structural validation, not full JPEG validation. Timestamp is not Unix time and
can reset on reboot. It must not be used to compare clocks between cameras.

The camera starts its sequence at 1 and increases it for each attempted capture
transmission. Ingest requires strictly increasing sequences within a connection.
The relay assigns its own increasing per-camera sequence to accepted, rate-admitted
frames, including across reconnects; this replaces bytes 8–15 only. Sequence state
is in memory and resets when the relay restarts. All other bytes are unchanged.
Subscribers parse the same envelope and may use `wire.slice(28..)` to share the JPEG
without copying. A consumer's sequence gaps indicate skipped admitted frames.

## Connections and authorization

- Camera: `/ingest/{camera_id}`, `Authorization: Bearer <ingest_token>`.
- AI: `/feed/{camera_id}/ai`, `Authorization: Bearer <ai_token>`.
- Live: `/feed/{camera_id}/live`, `Authorization: Bearer <live_token>`.

Authentication occurs before upgrade. Unknown cameras and invalid credentials return
401; a second camera connection returns 409; exhausted subscriber slots return 429.
Only configured cameras exist. Camera IDs are 1–64 ASCII letters, digits, `_`, `-`.
Tokens must be 16–256 printable ASCII characters; placeholders are rejected.
Use separate random tokens for the three roles. Never put tokens in query strings.
Browser WebSocket APIs cannot set Authorization headers: use a trusted authenticated
backend to consume the live feed, not a token-bearing URL or disabled authentication.

Camera text/invalid/oversized messages terminate ingest. Valid frames arriving above
the configured FPS are discarded. Subscribers send only WebSocket control frames.
Both directions support ping/pong/close, server pings every 10 seconds, and disconnect
on 30 seconds without inbound activity. Consumers must answer pings (normal WebSocket
libraries do this). A stalled send is disconnected after 5 seconds rather than
holding a JPEG indefinitely. A slow but responsive subscriber skips stale frames.

## Lifetime and limits

One ingest permit and a configured bounded subscriber count per camera. Each camera
has one `watch<Option<Frame>>`; each subscriber clones `Bytes`, not the JPEG. No
watch borrow or lock survives an await. At most one send is in flight per subscriber;
there is no per-subscriber historical queue. Ingest never awaits a subscriber.
Disconnect clears the latest frame and releases the camera permit; feed subscriptions
can remain connected and resume when the camera reconnects. Subscriber permits and
frame references are released when their socket task exits, including errors.

Approximate payload ceiling per camera is `(subscribers + 2) * (max_jpeg_bytes + 28)`
plus bounded WebSocket buffers and OS TCP buffers. Incoming frames may require one
copy while assigning the relay sequence; downstream payload clones share storage.
The finite configured camera allowlist prevents an unbounded camera map. Deploy
connection/header/time/rate limits at the reverse proxy too: pre-upgrade HTTP sockets
and traffic flood protection are outside this in-memory frame bound.

`GET /healthz` returns `ok`. `GET /metrics` returns plain text cumulative counters:
`received_frames` (valid ingress envelopes, including FPS drops), `invalid_frames`
(including WebSocket receive errors), `bytes_received` (assembled binary ingress),
`frames_delivered` (successful socket sends, not consumer acknowledgements), and
`frames_skipped` (FPS drops plus gaps between successive sends per subscriber).
Gauges: `active_cameras`, `active_subscribers`. Oversized messages rejected before
assembly do not count toward bytes received. Metrics are aggregate, contain no tokens,
and should be restricted to operators by the proxy/firewall.
