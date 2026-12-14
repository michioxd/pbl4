pub mod config;
pub mod error;
pub mod protocol;
pub mod relay;
pub mod routes;

#[cfg(test)]
mod tests;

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
            let (online, online_rx) = tokio::sync::watch::channel(false);
            let dummy = tokio::process::Command::new("ffmpeg")
                .args([
                    "-hide_banner",
                    "-loglevel",
                    "error",
                    "-f",
                    "lavfi",
                    "-i",
                    "smptebars=size=1280x720",
                    "-frames:v",
                    "1",
                    "-f",
                    "image2pipe",
                    "-vcodec",
                    "mjpeg",
                    "pipe:1",
                ])
                .kill_on_drop(true)
                .output()
                .await;
            match dummy {
                Ok(output)
                    if output.status.success()
                        && output.stdout.len() <= relay.config.max_jpeg_bytes =>
                {
                    tokio::spawn(publish_dummy(
                        relay.cameras[&id].clone(),
                        bytes::Bytes::from(output.stdout),
                        online_rx,
                        relay.shutdown.subscribe(),
                    ));
                }
                _ => tracing::error!(camera = %id, "cannot generate dummy JPEG; check FFmpeg"),
            }
            loop {
                if *shutdown.borrow() {
                    break;
                }
                let mut command = tokio::process::Command::new("ffmpeg");
                command.args(["-hide_banner", "-loglevel", "error"]);
                match &source {
                    None => {
                        let device = credentials.device.as_deref().unwrap_or("HD Webcam");
                        command.args(["-f", "dshow", "-i"]);
                        command.arg(format!("video={device}"));
                        command.args(["-vf", "fps=10", "-c:v", "mjpeg"]);
                    }
                    Some(url) if url.scheme() == "rtsp" => {
                        // FFmpeg errors can include the full URL and its credentials.
                        command.stderr(std::process::Stdio::null());
                        command.args([
                            "-f", "rtsp", "-rtsp_transport", "tcp", "-allowed_media_types", "video",
                            "-timeout", "5000000", "-i",
                        ]);
                        command.arg(url.as_str());
                        command.args(["-vf", &format!("fps={}", relay.config.max_fps), "-c:v", "mjpeg"]);
                    }
                    Some(_) => {
                        // Preserve the source JPEG and don't wait for a second capture during probing.
                        command.args([
                            "-rw_timeout", "5000000", "-f", "mpjpeg", "-analyzeduration", "0",
                            "-probesize", "32", "-fpsprobesize", "0", "-i",
                        ]);
                        command.arg(&credentials.source_url);
                        command.args(["-c:v", "copy"]);
                    }
                }
                let mut child = match command
                    .args(["-an", "-map", "0:v:0", "-flush_packets", "1", "-f", "data", "pipe:1"])
                    .stdout(std::process::Stdio::piped())
                    .kill_on_drop(true)
                    .spawn()
                {
                    Ok(child) => child,
                    Err(error) => {
                        tracing::error!(camera = %id, %error, "cannot start camera fallback");
                        return;
                    }
                };
                let Some(mut output) = child.stdout.take() else {
                    tracing::error!(camera = %id, "camera fallback has no output");
                    let _ = child.kill().await;
                    return;
                };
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
                                        if camera.publish_jpeg(jpeg).is_some() {
                                            online.send_replace(true);
                                            frame_deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(5);
                                        }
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
                online.send_replace(false);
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
                tracing::info!(camera = %id, "camera source stopped; retrying in 5 seconds");
                tokio::select! {
                    _ = shutdown.changed() => break,
                    _ = tokio::time::sleep(std::time::Duration::from_secs(5)) => {}
                }
            }
        });
    }
    Ok(())
}

async fn publish_dummy(
    camera: std::sync::Arc<relay::Camera>,
    jpeg: bytes::Bytes,
    mut online: tokio::sync::watch::Receiver<bool>,
    mut shutdown: tokio::sync::watch::Receiver<bool>,
) {
    let mut tick = tokio::time::interval(std::time::Duration::from_millis(100));
    loop {
        if *shutdown.borrow() {
            break;
        }
        tokio::select! {
            _ = shutdown.changed() => break,
            changed = online.changed() => { if changed.is_err() { break; } }
            _ = tick.tick() => {
                if !*online.borrow() { let _ = camera.publish_jpeg(jpeg.clone()); }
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
            .args(["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i",
                "testsrc2=size=320x240:rate=10", "-frames:v", "3", "-c:v", "mjpeg",
                "-f", "mjpeg", "pipe:1"])
            .output().unwrap();
        assert!(source.status.success());
        let mut child = std::process::Command::new("ffmpeg")
            .args(["-hide_banner", "-loglevel", "error", "-f", "mjpeg", "-i", "pipe:0",
                "-an", "-c:v", "copy", "-map", "0:v:0", "-flush_packets", "1", "-f", "data", "pipe:1"])
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped()).spawn().unwrap();
        std::io::Write::write_all(&mut child.stdin.take().unwrap(), &source.stdout).unwrap();
        let output = child.wait_with_output().unwrap();
        assert!(output.status.success());
        assert_eq!(output.stdout, source.stdout);
        assert_eq!(output.stdout.windows(2).filter(|b| *b == [0xff, 0xd8]).count(), 3);
    }

    #[tokio::test]
    #[ignore = "requires FFmpeg on PATH"]
    async fn esp32_first_frame_does_not_wait_for_next_capture() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let jpeg = tokio::process::Command::new("ffmpeg")
            .args(["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i",
                "color=size=320x240", "-frames:v", "1", "-c:v", "mjpeg", "-f", "mjpeg", "pipe:1"])
            .output().await.unwrap();
        assert!(jpeg.status.success());
        let expected = jpeg.stdout;
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let frame = expected.clone();
        let (release, held) = tokio::sync::oneshot::channel::<()>();
        let source = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut request = Vec::new();
            while !request.ends_with(b"\r\n\r\n") { request.push(socket.read_u8().await.unwrap()); }
            socket.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: multipart/x-mixed-replace; boundary=frame\r\n\r\n").await.unwrap();
            socket.write_all(format!("--frame\r\nContent-Type: image/jpeg\r\nContent-Length: {}\r\n\r\n", frame.len()).as_bytes()).await.unwrap();
            socket.write_all(&frame).await.unwrap();
            socket.write_all(b"\r\n").await.unwrap();
            // Keep the stream open without another frame or boundary.
            let _ = held.await;
        });
        let mut child = tokio::process::Command::new("ffmpeg")
            .args(["-hide_banner", "-loglevel", "error", "-rw_timeout", "5000000", "-f", "mpjpeg",
                "-analyzeduration", "0", "-probesize", "32", "-fpsprobesize", "0", "-i"])
            .arg(format!("http://{address}/stream"))
            .args(["-an", "-c:v", "copy", "-map", "0:v:0", "-flush_packets", "1", "-f", "data", "pipe:1"])
            .stdout(std::process::Stdio::piped()).kill_on_drop(true).spawn().unwrap();
        let mut received = vec![0; expected.len()];
        let result = tokio::time::timeout(std::time::Duration::from_secs(2),
            child.stdout.as_mut().unwrap().read_exact(&mut received)).await;
        child.kill().await.unwrap();
        let _ = release.send(());
        source.await.unwrap();
        result.expect("relay must deliver the available JPEG without a second frame").unwrap();
        assert_eq!(received, expected);
    }

    #[tokio::test]
    async fn dummy_yields_to_source_and_resumes_when_offline() {
        let relay = crate::relay::tests::relay();
        let camera = relay.cameras["camera-exit"].clone();
        let jpeg = bytes::Bytes::from_static(&[0xff, 0xd8, 0xff, 0xd9]);
        let (online, rx) = tokio::sync::watch::channel(false);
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
        online.send_replace(true);
        tokio::time::sleep(std::time::Duration::from_millis(150)).await;
        let sequence = camera.latest.borrow().as_ref().unwrap().sequence;
        tokio::time::sleep(std::time::Duration::from_millis(200)).await;
        assert_eq!(camera.latest.borrow().as_ref().unwrap().sequence, sequence);
        online.send_replace(false);
        frames.borrow_and_update();
        tokio::time::timeout(std::time::Duration::from_secs(2), frames.changed())
            .await
            .unwrap()
            .unwrap();
        assert!(camera.latest.borrow().as_ref().unwrap().sequence > sequence);
        relay.shutdown.send_replace(true);
        task.await.unwrap();
    }
}
