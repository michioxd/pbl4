use crate::{
    protocol::{HEADER_LEN, decode, fixture},
    relay::tests::relay,
    routes,
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpStream,
    time::{Duration, timeout},
};

// Minimal RFC6455 test peer, avoiding a second production WebSocket dependency.
struct Peer(TcpStream);
impl Peer {
    async fn connect(address: std::net::SocketAddr, path: &str, token: &str) -> (u16, Self) {
        let mut stream = TcpStream::connect(address).await.unwrap();
        stream.write_all(format!("GET {path} HTTP/1.1\r\nHost: {address}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nAuthorization: Bearer {token}\r\n\r\n").as_bytes()).await.unwrap();
        let mut header = Vec::new();
        while !header.ends_with(b"\r\n\r\n") {
            header.push(stream.read_u8().await.unwrap());
            assert!(header.len() < 8192);
        }
        let status = std::str::from_utf8(&header)
            .unwrap()
            .split_whitespace()
            .nth(1)
            .unwrap()
            .parse()
            .unwrap();
        (status, Self(stream))
    }
    async fn send(&mut self, opcode: u8, payload: &[u8]) {
        let mut wire = vec![0x80 | opcode];
        if payload.len() < 126 {
            wire.push(0x80 | payload.len() as u8);
        } else {
            wire.push(0x80 | 126);
            wire.extend_from_slice(&(payload.len() as u16).to_be_bytes());
        }
        wire.extend_from_slice(&[1, 2, 3, 4]);
        wire.extend(
            payload
                .iter()
                .enumerate()
                .map(|(i, b)| b ^ [1, 2, 3, 4][i % 4]),
        );
        self.0.write_all(&wire).await.unwrap();
    }
    async fn frame(&mut self) -> Vec<u8> {
        loop {
            let opcode = match self.0.read_u8().await {
                Ok(byte) => byte & 15,
                Err(error) if error.kind() == std::io::ErrorKind::UnexpectedEof => {
                    return Vec::new();
                }
                Err(error) => panic!("WebSocket read failed: {error}"),
            };
            let len = self.0.read_u8().await.unwrap();
            assert_eq!(len & 0x80, 0);
            let len = match len {
                126 => u64::from(self.0.read_u16().await.unwrap()),
                127 => self.0.read_u64().await.unwrap(),
                n => u64::from(n),
            };
            assert!(len < 2048);
            let mut payload = vec![0; len as usize];
            self.0.read_exact(&mut payload).await.unwrap();
            match opcode {
                2 => return payload,
                9 => self.send(10, &payload).await,
                8 => return Vec::new(),
                _ => {}
            }
        }
    }
}

async fn http_get(
    address: std::net::SocketAddr,
    path: &str,
    token: Option<&str>,
) -> (u16, TcpStream, String) {
    let mut stream = TcpStream::connect(address).await.unwrap();
    let authorization = token.map_or(String::new(), |token| {
        format!("Authorization: Bearer {token}\r\n")
    });
    stream
        .write_all(
            format!(
                "GET {path} HTTP/1.1\r\nHost: {address}\r\nConnection: close\r\n{authorization}\r\n"
            )
            .as_bytes(),
        )
        .await
        .unwrap();
    let mut header = Vec::new();
    while !header.ends_with(b"\r\n\r\n") {
        header.push(stream.read_u8().await.unwrap());
        assert!(header.len() < 8192);
    }
    let header = String::from_utf8(header).unwrap();
    let status = header.split_whitespace().nth(1).unwrap().parse().unwrap();
    (status, stream, header)
}

async fn read_part(stream: &mut TcpStream, expected: &[u8]) {
    let mut buffer = Vec::new();
    let marker = format!(
        "--frame\r\nContent-Type: image/jpeg\r\nContent-Length: {}\r\n\r\n",
        expected.len()
    );
    let mut part = marker.into_bytes();
    part.extend_from_slice(expected);
    part.extend_from_slice(b"\r\n");
    while !buffer.windows(part.len()).any(|window| window == part) {
        let mut chunk = [0; 256];
        let size = stream.read(&mut chunk).await.unwrap();
        assert!(size > 0, "stream closed before JPEG");
        buffer.extend_from_slice(&chunk[..size]);
        assert!(buffer.len() < 4096);
    }
}

#[tokio::test]
async fn http_feeds_auth_isolation_latest_limits_and_shutdown() {
    timeout(Duration::from_secs(10), async {
        let mut relay = relay();
        std::sync::Arc::get_mut(&mut relay)
            .unwrap()
            .config
            .cameras
            .get_mut("camera-exit")
            .unwrap()
            .ai_token = "exit-secret-123456".into();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let state = relay.clone();
        let server =
            tokio::spawn(
                async move { axum::serve(listener, routes::router(state)).await.unwrap() },
            );
        assert_eq!(http_get(address, "/feeds/entry", None).await.0, 401);
        assert_eq!(
            http_get(address, "/feeds/entry", Some("exit-secret-123456"))
                .await
                .0,
            401
        );
        assert_eq!(
            http_get(address, "/feeds/other", Some("ai-secret-12345678"))
                .await
                .0,
            404
        );
        let entry = &relay.cameras["camera-entry"];
        let exit = &relay.cameras["camera-exit"];
        let old = fixture(1);
        entry.publish(decode(old, 1024).unwrap());
        let mut newest = fixture(2).to_vec();
        newest[24..28].copy_from_slice(&5u32.to_be_bytes());
        newest.insert(HEADER_LEN + 2, 0x42);
        entry.publish(decode(newest.clone().into(), 1024).unwrap());
        let mut other = fixture(3).to_vec();
        other[24..28].copy_from_slice(&5u32.to_be_bytes());
        other.insert(HEADER_LEN + 2, 0x58);
        exit.publish(decode(other.clone().into(), 1024).unwrap());
        let (status, mut first, headers) =
            http_get(address, "/feeds/entry", Some("ai-secret-12345678")).await;
        assert_eq!(status, 200);
        assert!(
            headers
                .to_ascii_lowercase()
                .contains("multipart/x-mixed-replace; boundary=frame")
        );
        read_part(&mut first, &newest[HEADER_LEN..]).await;
        let mut updated = fixture(4).to_vec();
        updated[24..28].copy_from_slice(&5u32.to_be_bytes());
        updated.insert(HEADER_LEN + 2, 0x66);
        entry.publish(decode(updated.clone().into(), 1024).unwrap());
        read_part(&mut first, &updated[HEADER_LEN..]).await;
        let (status, mut second, _) =
            http_get(address, "/feeds/exit", Some("exit-secret-123456")).await;
        assert_eq!(status, 200);
        read_part(&mut second, &other[HEADER_LEN..]).await;
        assert_eq!(entry.subscribers.available_permits(), 1);
        relay.shutdown.send_replace(true);
        let mut remaining = Vec::new();
        first.read_to_end(&mut remaining).await.unwrap();
        second.read_to_end(&mut remaining).await.unwrap();
        assert_eq!(entry.subscribers.available_permits(), 2);
        assert_eq!(exit.subscribers.available_permits(), 2);
        server.abort();
        let _ = server.await;
    })
    .await
    .unwrap();
}

#[tokio::test]
async fn http_feed_disabled_ai_and_subscriber_limit() {
    timeout(Duration::from_secs(10), async {
        let mut relay = relay();
        std::sync::Arc::get_mut(&mut relay)
            .unwrap()
            .config
            .cameras
            .get_mut("camera-entry")
            .unwrap()
            .ai_token
            .clear();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let state = relay.clone();
        let server =
            tokio::spawn(
                async move { axum::serve(listener, routes::router(state)).await.unwrap() },
            );
        assert_eq!(http_get(address, "/feeds/entry", Some("")).await.0, 503);
        assert_eq!(
            Peer::connect(address, "/feed/camera-entry/ai?token=", "")
                .await
                .0,
            503
        );
        let (status, first, _) = http_get(address, "/feeds/exit", Some("ai-secret-12345678")).await;
        assert_eq!(status, 200);
        let (status, second, _) =
            http_get(address, "/feeds/exit", Some("ai-secret-12345678")).await;
        assert_eq!(status, 200);
        assert_eq!(
            http_get(address, "/feeds/exit", Some("ai-secret-12345678"))
                .await
                .0,
            429
        );
        drop(first);
        drop(second);
        relay.shutdown.send_replace(true);
        server.abort();
        let _ = server.await;
    })
    .await
    .unwrap();
}

#[tokio::test]
async fn websocket_auth_delivery_limits_reconnect_and_cleanup() {
    timeout(Duration::from_secs(10), async {
        let relay = relay();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let state = relay.clone();
        let mut shutdown = relay.shutdown.subscribe();
        let server = tokio::spawn(async move {
            axum::serve(listener, routes::router(state))
                .with_graceful_shutdown(async move {
                    let _ = shutdown.changed().await;
                })
                .await
                .unwrap();
        });
        for (path, expected) in [("/healthz", "ok\n"), ("/metrics", "active_cameras 0\n")] {
            let mut http = TcpStream::connect(address).await.unwrap();
            http.write_all(
                format!("GET {path} HTTP/1.1\r\nHost: {address}\r\nConnection: close\r\n\r\n")
                    .as_bytes(),
            )
            .await
            .unwrap();
            let mut response = String::new();
            http.read_to_string(&mut response).await.unwrap();
            assert!(response.starts_with("HTTP/1.1 200"));
            assert!(response.contains(expected));
        }
        let (status, _) = Peer::connect(address, "/ingest/camera-entry", "wrong").await;
        assert_eq!(status, 404);
        for path in ["/feed/camera-entry/ai", "/feed/camera-entry/live"] {
            assert_eq!(Peer::connect(address, path, "wrong").await.0, 401);
        }
        let camera = relay.cameras["camera-entry"].connect().unwrap();
        let (status, mut ai) =
            Peer::connect(address, "/feed/camera-entry/ai", "ai-secret-12345678").await;
        assert_eq!(status, 101);
        let (status, mut live) =
            Peer::connect(address, "/feed/camera-entry/live", "live-secret-123456").await;
        assert_eq!(status, 101);
        assert_eq!(
            Peer::connect(address, "/feed/camera-entry/live", "live-secret-123456")
                .await
                .0,
            429
        );
        camera.camera.publish(decode(fixture(1), 1024).unwrap());
        assert_eq!(decode(ai.frame().await.into(), 1024).unwrap().sequence, 1);
        assert_eq!(decode(live.frame().await.into(), 1024).unwrap().sequence, 1);
        drop(camera);
        drop(ai);
        drop(live);
        while relay.cameras["camera-entry"]
            .subscribers
            .available_permits()
            != 2
            || relay.cameras["camera-entry"].ingest.available_permits() != 1
        {
            tokio::task::yield_now().await;
        }
        assert!(relay.cameras["camera-entry"].latest.borrow().is_none());
        let (status, _active_live) =
            Peer::connect(address, "/feed/camera-entry/live", "live-secret-123456").await;
        assert_eq!(status, 101);
        relay.shutdown.send_replace(true);
        server.await.unwrap();
        while relay.cameras["camera-entry"]
            .subscribers
            .available_permits()
            != 2
            || relay.cameras["camera-entry"].ingest.available_permits() != 1
        {
            tokio::task::yield_now().await;
        }
    })
    .await
    .unwrap();
}
