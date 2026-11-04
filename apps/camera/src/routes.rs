use crate::{protocol::HEADER_LEN, relay::Relay};
use async_stream::stream;
use axum::body::Body;
use axum::{
    Router,
    extract::{
        Path, Query, State, WebSocketUpgrade,
        ws::{Message, WebSocket},
    },
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
    routing::get,
};
use bytes::{Bytes, BytesMut};
use std::{
    collections::HashMap,
    sync::{Arc, atomic::Ordering::Relaxed},
    time::Duration,
};
use tokio::{
    sync::OwnedSemaphorePermit,
    time::{Instant, timeout},
};
use tower_http::cors::CorsLayer;

pub fn router(relay: Arc<Relay>) -> Router {
    Router::new()
        .route("/healthz", get(|| async { "ok\n" }))
        .route("/metrics", get(metrics))
        .route("/feeds/{gate}", get(http_feed))
        .route("/feed/{camera_id}/{kind}", get(feed))
        .layer(
            CorsLayer::new()
                .allow_origin(
                    relay
                        .config
                        .frontend_origin
                        .parse::<axum::http::HeaderValue>()
                        .expect("validated frontend origin"),
                )
                .allow_methods([axum::http::Method::GET, axum::http::Method::POST])
                .allow_headers([
                    axum::http::header::AUTHORIZATION,
                    axum::http::header::CONTENT_TYPE,
                ]),
        )
        .with_state(relay)
}

pub(crate) fn authorized_header(headers: &HeaderMap, expected: &str) -> bool {
    let Some(token) = headers
        .get("authorization")
        .and_then(|h| h.to_str().ok())
        .and_then(|h| h.strip_prefix("Bearer "))
    else {
        return false;
    };
    if token.len() > 256 {
        return false;
    }
    let mut difference = token.len() ^ expected.len();
    for i in 0..256 {
        difference |= usize::from(
            token.as_bytes().get(i).copied().unwrap_or(0)
                ^ expected.as_bytes().get(i).copied().unwrap_or(0),
        );
    }
    difference == 0
}

async fn http_feed(
    State(relay): State<Arc<Relay>>,
    Path(gate): Path<String>,
    headers: HeaderMap,
) -> Response {
    let id = match gate.as_str() {
        "entry" => "camera-entry",
        "exit" => "camera-exit",
        _ => return StatusCode::NOT_FOUND.into_response(),
    };
    let Some(credentials) = relay.config.cameras.get(id) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    if credentials.ai_token.is_empty() {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    }
    if !authorized_header(&headers, &credentials.ai_token) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    let camera = &relay.cameras[id];
    let Ok(permit) = camera.subscribers.clone().try_acquire_owned() else {
        return StatusCode::TOO_MANY_REQUESTS.into_response();
    };
    let mut frames = camera.latest.subscribe();
    frames.mark_changed();
    let mut shutdown = relay.shutdown.subscribe();
    let body = Body::from_stream(stream! {
        let _permit = permit;
        loop {
            if *shutdown.borrow() { break; }
            tokio::select! {
                biased;
                changed = shutdown.changed() => { if changed.is_err() || *shutdown.borrow() { break; } }
                changed = frames.changed() => {
                    if changed.is_err() { break; }
                    let frame = frames.borrow_and_update().clone();
                    if let Some(frame) = frame {
                        let jpeg = &frame.wire[HEADER_LEN..];
                        let prefix = format!("--frame\r\nContent-Type: image/jpeg\r\nContent-Length: {}\r\n\r\n", jpeg.len());
                        let mut part = BytesMut::with_capacity(prefix.len() + jpeg.len() + 2);
                        part.extend_from_slice(prefix.as_bytes());
                        part.extend_from_slice(jpeg);
                        part.extend_from_slice(b"\r\n");
                        yield Ok::<Bytes, std::io::Error>(part.freeze());
                    }
                }
            }
        }
    });
    (
        [
            (
                header::CONTENT_TYPE,
                "multipart/x-mixed-replace; boundary=frame",
            ),
            (header::CACHE_CONTROL, "no-store"),
        ],
        body,
    )
        .into_response()
}

async fn send(socket: &mut WebSocket, message: Message) -> bool {
    matches!(
        timeout(Duration::from_secs(5), socket.send(message)).await,
        Ok(Ok(()))
    )
}

async fn feed(
    State(relay): State<Arc<Relay>>,
    Path((id, kind)): Path<(String, String)>,
    Query(query): Query<HashMap<String, String>>,
    headers: HeaderMap,
    ws: WebSocketUpgrade,
) -> Response {
    let Some(credentials) = relay.config.cameras.get(&id) else {
        return StatusCode::UNAUTHORIZED.into_response();
    };
    let token = match kind.as_str() {
        "ai" => &credentials.ai_token,
        "live" => &credentials.live_token,
        _ => return StatusCode::NOT_FOUND.into_response(),
    };
    if kind == "ai" && token.is_empty() {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    }
    if !authorized_header(&headers, token) && query.get("token").is_none_or(|value| value != token)
    {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    let Ok(permit) = relay.cameras[&id].subscribers.clone().try_acquire_owned() else {
        return StatusCode::TOO_MANY_REQUESTS.into_response();
    };
    ws.max_message_size(256)
        .max_frame_size(256)
        .write_buffer_size(0)
        .max_write_buffer_size(relay.config.max_message_bytes + 1024)
        .on_upgrade(move |socket| deliver(socket, relay, id, permit))
}

async fn deliver(
    mut socket: WebSocket,
    relay: Arc<Relay>,
    id: String,
    _permit: OwnedSemaphorePermit,
) {
    let mut frames = relay.cameras[&id].latest.subscribe();
    frames.mark_changed();
    let mut shutdown = relay.shutdown.subscribe();
    if *shutdown.borrow() {
        return;
    }
    let mut heartbeat = tokio::time::interval(Duration::from_secs(10));
    let mut last_seen = Instant::now();
    let mut previous = None;
    loop {
        tokio::select! {
            _ = shutdown.changed() => break,
            _ = heartbeat.tick() => {
                if last_seen.elapsed() > Duration::from_secs(30) || !send(&mut socket, Message::Ping(Default::default())).await { break; }
            }
            message = socket.recv() => {
                last_seen = Instant::now();
                match message {
                    Some(Ok(Message::Ping(payload))) => if !send(&mut socket, Message::Pong(payload)).await { break; },
                    Some(Ok(Message::Pong(_))) => {},
                    _ => break,
                }
            }
            changed = frames.changed() => {
                if changed.is_err() { break; }
                let frame = frames.borrow_and_update().clone();
                if let Some(frame) = frame {
                    if let Some(previous) = previous {
                        relay.metrics.skipped.fetch_add(frame.sequence.saturating_sub(previous).saturating_sub(1), Relaxed);
                    }
                    previous = Some(frame.sequence);
                    if !send(&mut socket, Message::Binary(frame.wire)).await { break; }
                    relay.metrics.delivered.fetch_add(1, Relaxed);
                }
            }
        }
    }
    let _ = send(&mut socket, Message::Close(None)).await;
}

async fn metrics(State(relay): State<Arc<Relay>>) -> String {
    let cameras = relay
        .cameras
        .values()
        .filter(|c| c.ingest.available_permits() == 0)
        .count();
    let subscribers: usize = relay
        .cameras
        .values()
        .map(|c| relay.config.max_subscribers_per_camera - c.subscribers.available_permits())
        .sum();
    let m = &relay.metrics;
    format!(
        "received_frames {}\ninvalid_frames {}\nactive_cameras {cameras}\nactive_subscribers {subscribers}\nbytes_received {}\nframes_delivered {}\nframes_skipped {}\n",
        m.received.load(Relaxed),
        m.invalid.load(Relaxed),
        m.bytes.load(Relaxed),
        m.delivered.load(Relaxed),
        m.skipped.load(Relaxed)
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn bearer_authentication_failures() {
        let mut headers = HeaderMap::new();
        assert!(!authorized_header(&headers, "secret"));
        for value in [
            "Basic secret",
            "Bearer wrong",
            "Bearer secretX",
            "Bearer secr",
        ] {
            headers.insert("authorization", value.parse().unwrap());
            assert!(!authorized_header(&headers, "secret"));
        }
        headers.insert("authorization", "Bearer secret".parse().unwrap());
        assert!(authorized_header(&headers, "secret"));
    }
}
