pub mod config;
pub mod error;
pub mod protocol;
pub mod relay;
pub mod routes;

#[cfg(test)]
mod tests;

use std::time::Duration;
use tokio::io::AsyncWriteExt;

const NO_SIGNAL_IMAGE: &[u8] = include_bytes!("../assets/no.png");

// The ESP32 can spend four seconds waiting for a capture before it can send
// a recovery frame. Leave room for that frame to traverse a slow Wi-Fi link.
const HTTP_FRAME_TIMEOUT: Duration = Duration::from_secs(10);
const SIGNAL_TIMEOUT: Duration = Duration::from_secs(3);
const SOURCE_RETRY: Duration = Duration::from_secs(1);

pub async fn run(config: config::Config) -> Result<(), error::Error> {
    config.validate()?;
    let listener = tokio::net::TcpListener::bind(config.listen).await?;
    tracing::info!(address = %listener.local_addr()?, "relay listening");
    let relay = relay::Relay::new(config);
    start_camera_producers(&relay)?;
    let shutdown = relay.shutdown.clone();
    axum::serve(listener, routes::router(relay))
        .with_graceful_shutdown(async move {
            #[cfg(unix)]
            {
                match tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
                    Ok(mut terminate) => {
                        tokio::select! {
                            result = tokio::signal::ctrl_c() => if let Err(error) = result { tracing::error!(%error, "shutdown signal failed"); },
                            _ = terminate.recv() => {},
                        }

                    }
                    Err(error) => tracing::error!(%error, "cannot register SIGTERM"),
                }
            }
            #[cfg(not(unix))]
            if let Err(error) = tokio::signal::ctrl_c().await {
                tracing::error!(%error, "shutdown signal failed");
            }
            shutdown.send_replace(true);
        })
        .await?;
    Ok(())
}

fn start_camera_producers(relay: &std::sync::Arc<relay::Relay>) -> Result<(), error::Error> {
    for (id, credentials) in &relay.config.cameras {
        let source = match credentials.mode {
            config::CameraMode::Demo => None,
            config::CameraMode::Esp32 => Some(credentials.network_source()?),
        };
        let id = id.clone();
        let relay = relay.clone();
        tokio::spawn(async move {
            let credentials = &relay.config.cameras[&id];
            let mut shutdown = relay.shutdown.subscribe();
            let (hold_until, hold_rx) = tokio::sync::watch::channel(None);
            let fallback_relay = relay.clone();
            let fallback_id = id.clone();
            tokio::spawn(async move {
                let relay = fallback_relay;
                let id = fallback_id;
                let dummy = encode_no_signal().await;
                match dummy {
                    Ok(output)
                        if output.status.success()
                            && output.stdout.len() <= relay.config.max_jpeg_bytes =>
                    {
                        publish_dummy(
                            relay.cameras[&id].clone(),
                            bytes::Bytes::from(output.stdout),
                            hold_rx,
                            relay.shutdown.subscribe(),
                        )
                        .await;
                    }
                    _ => {
                        tracing::error!(camera = %id, "cannot encode no-signal image; check FFmpeg and max_jpeg_bytes")
                    }
                }
            });
            loop {
                if *shutdown.borrow() {
                    break;
                }
                let mut command = tokio::process::Command::new("ffmpeg");
                command.args(["-hide_banner", "-loglevel", "error"]);
                let frame_timeout = match &source {
                    None => {
                        let device = credentials.device.as_deref().unwrap_or("HD Webcam");
                        command.args(["-f", "dshow", "-i"]);
                        command.arg(format!("video={device}"));
                        command.args(["-vf", "fps=10", "-c:v", "mjpeg"]);
                        Duration::from_secs(5)
                    }
                    Some(url) if url.scheme() == "rtsp" => {
                        // FFmpeg errors can include the full URL and its credentials.
                        command.stderr(std::process::Stdio::null());
                        command.args([
                            "-f",
                            "rtsp",
                            "-rtsp_transport",
                            "tcp",
                            "-allowed_media_types",
                            "video",
                            "-timeout",
                            "5000000",
                            "-i",
                        ]);
                        command.arg(url.as_str());
                        command.args([
                            "-vf",
                            &format!("fps={}", relay.config.max_fps),
                            "-c:v",
                            "mjpeg",
                        ]);
                        Duration::from_secs(5)
                    }
                    Some(_) => {
                        // Preserve the source JPEG and don't wait for a second capture during probing.
                        command.args([
                            "-rw_timeout",
                            &HTTP_FRAME_TIMEOUT.as_micros().to_string(),
                            "-f",
                            "mpjpeg",
                            "-analyzeduration",
                            "0",
                            "-probesize",
                            "32",
                            "-fpsprobesize",
                            "0",
                            "-i",
                        ]);
                        command.arg(&credentials.source_url);
                        command.args(["-c:v", "copy"]);
                        HTTP_FRAME_TIMEOUT
                    }
                };
                let mut child = match command
                    .args([
                        "-an",
                        "-map",
                        "0:v:0",
                        "-flush_packets",
                        "1",
                        "-f",
                        "data",
                        "pipe:1",
                    ])
                    .stdout(std::process::Stdio::piped())
                    .kill_on_drop(true)
                    .spawn()
                {
                    Ok(child) => child,
                    Err(error) => {
                        tracing::warn!(camera = %id, %error, "cannot start camera source");
                        tokio::select! {
                            _ = shutdown.changed() => break,
                            _ = tokio::time::sleep(SOURCE_RETRY) => continue,
                        }
                    }
                };
                let mut output = child.stdout.take().expect("FFmpeg stdout was piped");
                let mut buffer = Vec::new();
                let mut chunk = [0u8; 32 * 1024];
                // Give source setup more time than the interval between live JPEGs.
                let mut frame_deadline =
                    tokio::time::Instant::now() + std::time::Duration::from_secs(15);
                let mut stop_reason = "source closed stdout";
                loop {
                    tokio::select! {
                        _ = shutdown.changed() => break,
                        _ = tokio::time::sleep_until(frame_deadline) => {
                            stop_reason = "JPEG deadline exceeded";
                            break;
                        },
                        result = tokio::io::AsyncReadExt::read(&mut output, &mut chunk) => {
                            let size = match result {
                                Ok(size) => size,
                                Err(error) => {
                                    tracing::warn!(camera = %id, %error, "cannot read camera pipe");
                                    stop_reason = "pipe read failed";
                                    break;
                                }
                            };
                            if size == 0 { break; }
                            buffer.extend_from_slice(&chunk[..size]);
                            while let Some(start) = buffer.windows(2).position(|bytes| bytes == [0xff, 0xd8]) {
                                if let Some(end_offset) = buffer[start + 2..]
                                    .windows(2)
                                    .position(|bytes| bytes == [0xff, 0xd9])
                                {
                                    let end = start + 2 + end_offset + 2;
                                    let jpeg = bytes::Bytes::copy_from_slice(&buffer[start..end]);
                                    buffer.drain(..end);
                                    let camera = &relay.cameras[&id];
                                    if jpeg.len() <= relay.config.max_jpeg_bytes {
                                        // Serialize the switch with the fallback publisher so bars cannot overwrite a live frame.
                                        hold_until.send_if_modified(|deadline| {
                                            if camera.publish_jpeg(jpeg).is_none() {
                                                return false;
                                            }
                                            let now = tokio::time::Instant::now();
                                            frame_deadline = now + frame_timeout;
                                            *deadline = Some(now + SIGNAL_TIMEOUT);
                                            true
                                        });
                                    }
                                } else {
                                    if start > 0 { buffer.drain(..start); }
                                    break;
                                }
                            }
                            if buffer.len() > relay.config.max_jpeg_bytes * 2 {
                                buffer.clear();
                            }
                        }
                    }
                }
                match child.try_wait() {
                    Ok(Some(status)) => tracing::warn!(camera = %id, %status, "FFmpeg exited"),
                    Ok(None) => {
                        if !*shutdown.borrow() {
                            tracing::warn!(camera = %id, reason = stop_reason, "restarting camera source");
                        }
                        let _ = child.kill().await;
                    }
                    Err(error) => {
                        tracing::warn!(camera = %id, %error, "cannot read FFmpeg status");
                        let _ = child.kill().await;
                    }
                }
                let _ = child.wait().await;
                tracing::info!(camera = %id, "camera source stopped; retrying");
                tokio::select! {
                    _ = shutdown.changed() => break,
                    _ = tokio::time::sleep(SOURCE_RETRY) => {}
                }
            }
        });
    }
    Ok(())
}

async fn encode_no_signal() -> std::io::Result<std::process::Output> {
    let mut child = tokio::process::Command::new("ffmpeg")
        .args([
            "-hide_banner", "-loglevel", "error", "-f", "image2pipe", "-c:v", "png", "-i", "pipe:0",
            "-vf", "scale=1280:720:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=1280:720:(ow-iw)/2:(oh-ih)/2:black,setsar=1",
            "-frames:v", "1", "-c:v", "mjpeg", "-f", "image2pipe", "pipe:1",
        ])
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .kill_on_drop(true)
        .spawn()?;
    let mut stdin = child.stdin.take().expect("FFmpeg stdin was piped");
    let (_, output) = tokio::try_join!(
        async move { stdin.write_all(NO_SIGNAL_IMAGE).await },
        child.wait_with_output()
    )?;
    Ok(output)
}

async fn publish_dummy(
    camera: std::sync::Arc<relay::Camera>,
    jpeg: bytes::Bytes,
    mut hold_until: tokio::sync::watch::Receiver<Option<tokio::time::Instant>>,
    mut shutdown: tokio::sync::watch::Receiver<bool>,
) {
    let cadence = Duration::from_millis(100);
    let mut next_bar = tokio::time::Instant::now();
    while !*shutdown.borrow() {
        let deadline = hold_until
            .borrow_and_update()
            .map_or(next_bar, |until| until.max(next_bar));
        tokio::select! {
            _ = shutdown.changed() => break,
            changed = hold_until.changed() => { if changed.is_err() { break; } }
            _ = tokio::time::sleep_until(deadline) => {
                let now = tokio::time::Instant::now();
                let hold = hold_until.borrow();
                if hold.is_none_or(|until| until <= now) {
                    let _ = camera.publish_jpeg(jpeg.clone());
                    next_bar = now + cadence;
                }
            }
        }
    }
}

#[cfg(test)]
mod fallback_tests {
    #[test]
    #[ignore = "requires FFmpeg on PATH"]
    fn raw_mjpeg_copy_preserves_frames() {
        let source = std::process::Command::new("ffmpeg")
            .args([
                "-hide_banner",
                "-loglevel",
                "error",
                "-f",
                "lavfi",
                "-i",
                "testsrc2=size=320x240:rate=10",
                "-frames:v",
                "3",
                "-c:v",
                "mjpeg",
                "-f",
                "mjpeg",
                "pipe:1",
            ])
            .output()
            .unwrap();
        assert!(source.status.success());
        let mut child = std::process::Command::new("ffmpeg")
            .args([
                "-hide_banner",
                "-loglevel",
                "error",
                "-f",
                "mjpeg",
                "-i",
                "pipe:0",
                "-an",
                "-c:v",
                "copy",
                "-map",
                "0:v:0",
                "-flush_packets",
                "1",
                "-f",
                "data",
                "pipe:1",
            ])
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .spawn()
            .unwrap();
        std::io::Write::write_all(&mut child.stdin.take().unwrap(), &source.stdout).unwrap();
        let output = child.wait_with_output().unwrap();
        assert!(output.status.success());
        assert_eq!(output.stdout, source.stdout);
        assert_eq!(
            output
                .stdout
                .windows(2)
                .filter(|b| *b == [0xff, 0xd8])
                .count(),
            3
        );
    }

    #[tokio::test]
    #[ignore = "requires FFmpeg on PATH"]
    async fn esp32_delivers_first_frame_and_survives_capture_gap() {
        use std::{sync::Arc, time::Duration};
        use tokio::{
            io::{AsyncReadExt, AsyncWriteExt},
            sync::oneshot,
        };

        let jpeg = tokio::process::Command::new("ffmpeg")
            .args([
                "-hide_banner",
                "-loglevel",
                "error",
                "-f",
                "lavfi",
                "-i",
                "color=size=320x240",
                "-frames:v",
                "1",
                "-c:v",
                "mjpeg",
                "-f",
                "mjpeg",
                "pipe:1",
            ])
            .output()
            .await
            .unwrap();
        assert!(jpeg.status.success());
        let first = jpeg.stdout;
        let mut second = first.clone();
        // Insert an empty JPEG comment so the two payloads are distinguishable.
        second.splice(2..2, [0xff, 0xfe, 0x00, 0x02]);
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let (resume, wait_for_first) = oneshot::channel();
        let (close, wait_for_second) = oneshot::channel();
        let parts = [first.clone(), second.clone()];
        let source = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut request = Vec::new();
            while !request.ends_with(b"\r\n\r\n") {
                request.push(socket.read_u8().await.unwrap());
            }
            socket.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: multipart/x-mixed-replace; boundary=frame\r\n\r\n").await.unwrap();
            let mut gate = Some(wait_for_first);
            for frame in parts {
                if gate.is_none() {
                    tokio::time::sleep(Duration::from_millis(5350)).await;
                }
                socket
                    .write_all(
                        format!(
                            "--frame\r\nContent-Type: image/jpeg\r\nContent-Length: {}\r\n\r\n",
                            frame.len()
                        )
                        .as_bytes(),
                    )
                    .await
                    .unwrap();
                socket.write_all(&frame).await.unwrap();
                socket.write_all(b"\r\n").await.unwrap();
                if let Some(gate) = gate.take() {
                    gate.await.unwrap();
                }
            }
            wait_for_second.await.unwrap();
        });

        let mut relay = crate::relay::tests::relay();
        let config = &mut Arc::get_mut(&mut relay).unwrap().config;
        config.cameras.remove("camera-exit");
        config.cameras.get_mut("camera-entry").unwrap().source_url =
            format!("http://{address}/stream");
        config.max_jpeg_bytes = 256 * 1024;
        let mut frames = relay.cameras["camera-entry"].latest.subscribe();
        super::start_camera_producers(&relay).unwrap();
        for (jpeg, timeout, signal) in [(first, 3, resume), (second, 8, close)] {
            let sequence = {
                let latest = frames.borrow();
                latest.as_ref().map_or(0, |frame| frame.sequence)
            };
            tokio::time::timeout(
                Duration::from_secs(timeout),
                frames.wait_for(|frame| {
                    frame
                        .as_ref()
                        .is_some_and(|frame| frame.wire[crate::protocol::HEADER_LEN..] == jpeg)
                }),
            )
            .await
            .expect("relay must publish the camera JPEG unchanged on the same connection")
            .unwrap();
            let live_sequence = frames.borrow().as_ref().unwrap().sequence;
            assert!(live_sequence > sequence);
            frames.borrow_and_update();
            signal.send(()).unwrap();
            assert!(
                tokio::time::timeout(Duration::from_millis(2700), frames.changed())
                    .await
                    .is_err()
            );
            assert_eq!(frames.borrow().as_ref().unwrap().sequence, live_sequence);
            let bars_sequence = tokio::time::timeout(
                Duration::from_secs(2),
                frames.wait_for(|frame| {
                    frame.as_ref().is_some_and(|frame| {
                        frame.sequence > live_sequence
                            && frame.wire[crate::protocol::HEADER_LEN..] != jpeg
                    })
                }),
            )
            .await
            .expect("color bars must cover both a stalled and a closed source")
            .unwrap()
            .as_ref()
            .unwrap()
            .sequence;
            tokio::time::timeout(
                Duration::from_millis(500),
                frames.wait_for(|frame| {
                    frame.as_ref().is_some_and(|frame| {
                        frame.sequence > bars_sequence
                            && frame.wire[crate::protocol::HEADER_LEN..] != jpeg
                    })
                }),
            )
            .await
            .expect("color bars must keep playing")
            .unwrap();
        }
        relay.shutdown.send_replace(true);
        source.await.unwrap();
    }

    #[tokio::test]
    async fn dummy_yields_to_source_and_resumes_when_offline() {
        let relay = crate::relay::tests::relay();
        let camera = relay.cameras["camera-exit"].clone();
        let jpeg = bytes::Bytes::from_static(&[0xff, 0xd8, 0xff, 0xd9]);
        let (hold, rx) = tokio::sync::watch::channel(None);
        let task = tokio::spawn(super::publish_dummy(
            camera.clone(),
            jpeg,
            rx,
            relay.shutdown.subscribe(),
        ));
        let mut frames = camera.latest.subscribe();
        tokio::time::timeout(std::time::Duration::from_secs(2), frames.changed())
            .await
            .unwrap()
            .unwrap();
        use std::time::Duration;
        use tokio::time::Instant;
        let original_deadline = Instant::now() + Duration::from_millis(250);
        hold.send_replace(Some(original_deadline));
        tokio::time::sleep(Duration::from_millis(100)).await;
        // A recovered frame before the old deadline starts a fresh hold window.
        hold.send_replace(Some(Instant::now() + Duration::from_millis(400)));
        let sequence = frames.borrow_and_update().as_ref().unwrap().sequence;
        assert!(
            tokio::time::timeout_at(
                original_deadline + Duration::from_millis(50),
                frames.changed()
            )
            .await
            .is_err()
        );
        assert_eq!(camera.latest.borrow().as_ref().unwrap().sequence, sequence);
        tokio::time::timeout(std::time::Duration::from_secs(2), frames.changed())
            .await
            .unwrap()
            .unwrap();
        assert!(camera.latest.borrow().as_ref().unwrap().sequence > sequence);
        relay.shutdown.send_replace(true);
        task.await.unwrap();
    }
}
