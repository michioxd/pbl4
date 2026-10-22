use crate::{config::Config, protocol::Frame};
use bytes::Bytes;
use std::{
    collections::HashMap,
    sync::{
        Arc,
        atomic::{AtomicU64, Ordering},
    },
};
use tokio::sync::{OwnedSemaphorePermit, Semaphore, watch};

#[derive(Default)]
pub struct Metrics {
    pub received: AtomicU64,
    pub invalid: AtomicU64,
    pub bytes: AtomicU64,
    pub delivered: AtomicU64,
    pub skipped: AtomicU64,
}

pub struct Camera {
    pub latest: watch::Sender<Option<Frame>>,
    pub ingest: Arc<Semaphore>,
    pub subscribers: Arc<Semaphore>,
    sequence: AtomicU64,
}

pub struct Session {
    pub camera: Arc<Camera>,
    _permit: OwnedSemaphorePermit,
}

impl Drop for Session {
    fn drop(&mut self) {
        self.camera.latest.send_replace(None);
    }
}

impl Camera {
    pub fn connect(self: &Arc<Self>) -> Option<Session> {
        Some(Session {
            camera: self.clone(),
            _permit: self.ingest.clone().try_acquire_owned().ok()?,
        })
    }

    pub fn publish(&self, frame: Frame) -> Option<u64> {
        let sequence = self
            .sequence
            .fetch_update(Ordering::Relaxed, Ordering::Relaxed, |n| n.checked_add(1))
            .ok()?
            + 1;
        // At most one ingest-side copy is needed when Axum shares its input buffer;
        // subscribers only clone Bytes.
        let mut wire = frame
            .wire
            .try_into_mut()
            .unwrap_or_else(|wire| bytes::BytesMut::from(wire.as_ref()));
        wire[8..16].copy_from_slice(&sequence.to_be_bytes());
        self.latest.send_replace(Some(Frame {
            wire: wire.freeze(),
            sequence,
            timestamp_us: frame.timestamp_us,
        }));
        Some(sequence)
    }

    pub fn publish_jpeg(&self, jpeg: Bytes) -> Option<u64> {
        let jpeg_len = jpeg.len();
        let mut wire = bytes::BytesMut::with_capacity(crate::protocol::HEADER_LEN + jpeg.len());
        wire.extend_from_slice(b"JPR1");
        wire.extend_from_slice(&[1, 0, 0, 0]);
        wire.extend_from_slice(&0u64.to_be_bytes());
        wire.extend_from_slice(&0u64.to_be_bytes());
        wire.extend_from_slice(&(jpeg_len as u32).to_be_bytes());
        wire.extend_from_slice(&jpeg);
        self.publish(crate::protocol::decode(wire.freeze(), jpeg.len()).ok()?)
    }
}

pub struct Relay {
    pub config: Config,
    pub cameras: HashMap<String, Arc<Camera>>,
    pub metrics: Metrics,
    pub shutdown: watch::Sender<bool>,
}

impl Relay {
    pub fn new(config: Config) -> Arc<Self> {
        let cameras = config
            .cameras
            .keys()
            .map(|id| {
                (
                    id.clone(),
                    Arc::new(Camera {
                        latest: watch::channel(None).0,
                        ingest: Arc::new(Semaphore::new(1)),
                        subscribers: Arc::new(Semaphore::new(config.max_subscribers_per_camera)),
                        sequence: AtomicU64::new(0),
                    }),
                )
            })
            .collect();
        Arc::new(Self {
            config,
            cameras,
            metrics: Metrics::default(),
            shutdown: watch::channel(false).0,
        })
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::{
        config::Credentials,
        protocol::{decode, fixture},
    };

    #[test]
    fn publish_jpeg_preserves_original_payload() {
        let relay = relay();
        let camera = &relay.cameras["camera-entry"];
        let jpeg = Bytes::from_static(&[
            0xff, 0xd8, 0xff, 0xc0, 0x00, 0x0b, 8, 0x04, 0xb0, 0x06, 0x40, 1, 1, 0x11, 0, 0xff,
            0xd9,
        ]);
        assert!(camera.publish_jpeg(jpeg.clone()).is_some());
        let latest = camera.latest.borrow();
        let frame = latest.as_ref().unwrap();
        assert_eq!(&frame.wire[crate::protocol::HEADER_LEN..], jpeg.as_ref());
    }

    pub(crate) fn relay() -> Arc<Relay> {
        Relay::new(Config {
            listen: "127.0.0.1:0".parse().unwrap(),
            max_jpeg_bytes: 1024,
            max_message_bytes: 1052,
            max_fps: 30,
            max_subscribers_per_camera: 2,
            log_level: "info".into(),
            cameras: HashMap::from([
                (
                    "camera-entry".into(),
                    Credentials {
                        ingest_token: "camera-secret-1234".into(),
                        ai_token: "ai-secret-12345678".into(),
                        live_token: "live-secret-123456".into(),
                        source_url: "http://127.0.0.1:8081/stream".into(),
                        mode: crate::config::CameraMode::Esp32,
                        device: None,
                    },
                ),
                (
                    "camera-exit".into(),
                    Credentials {
                        ingest_token: "camera-secret-1234".into(),
                        ai_token: "ai-secret-12345678".into(),
                        live_token: "live-secret-123456".into(),
                        source_url: "http://127.0.0.1:8082/stream".into(),
                        mode: crate::config::CameraMode::Esp32,
                        device: None,
                    },
                ),
            ]),
            frontend_origin: "http://localhost:5173".into(),
        })
    }

    #[tokio::test]
    async fn independent_latest_subscribers_and_session_cleanup() {
        let relay = relay();
        let camera = &relay.cameras["camera-entry"];
        let session = camera.connect().unwrap();
        assert!(camera.connect().is_none());
        let mut slow = camera.latest.subscribe();
        let mut fast = camera.latest.subscribe();
        camera.publish(decode(fixture(1), 4).unwrap());
        fast.changed().await.unwrap();
        let first = fast.borrow_and_update().clone().unwrap();
        let shared = slow.borrow_and_update().clone().unwrap();
        assert_eq!(first.wire.as_ptr(), shared.wire.as_ptr());
        for n in 2..=1000 {
            camera.publish(decode(fixture(n), 4).unwrap());
            fast.changed().await.unwrap();
            assert_eq!(fast.borrow_and_update().as_ref().unwrap().sequence, n);
        }
        slow.changed().await.unwrap();
        assert_eq!(slow.borrow_and_update().as_ref().unwrap().sequence, 1000);
        drop(slow);
        drop(fast);
        assert_eq!(camera.latest.receiver_count(), 0);
        drop(session);
        assert!(camera.latest.borrow().is_none());
        let reconnect = camera.connect().unwrap();
        assert_eq!(camera.publish(decode(fixture(1), 4).unwrap()), Some(1001));
        drop(reconnect);
        assert!(camera.latest.borrow().is_none());
        let permit = camera.subscribers.clone().try_acquire_owned().unwrap();
        drop(permit);
        assert_eq!(camera.subscribers.available_permits(), 2);
    }
}
