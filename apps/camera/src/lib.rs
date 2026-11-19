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
    start_camera_producers(&relay);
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

fn start_camera_producers(relay: &std::sync::Arc<relay::Relay>) {
    for (id, credentials) in &relay.config.cameras {
        if credentials.mode != config::CameraMode::Demo
            && credentials.mode != config::CameraMode::Esp32
        {
            continue;
        }
        let id = id.clone();
        let relay = relay.clone();
        let mode = credentials.mode.clone();
        let device = credentials
            .device
            .clone()
            .unwrap_or_else(|| "HD Webcam".to_string());
        tokio::spawn(async move {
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
                if mode == config::CameraMode::Demo {
                    command.args(["-f", "dshow", "-i"]);
                    command.arg(format!("video={device}"));
                } else {
                    // Bound probing so a complete JPEG does not wait for another capture.
                    command.args([
                        "-rw_timeout", "5000000", "-f", "mpjpeg",
                        "-analyzeduration", "0", "-probesize", "32", "-fpsprobesize", "0", "-i",
                    ]);
                    command.arg(&relay.config.cameras[&id].source_url);
                }
                if mode == config::CameraMode::Demo {
                    command.args(["-an", "-vf", "fps=10", "-c:v", "mjpeg"]);
                } else {
                    // Preserve the source JPEG bytes and resolution; never decode or re-encode.
                    command.args(["-an", "-c:v", "copy"]);
                }
                let mut child = match command
                    .args(["-map", "0:v:0", "-flush_packets", "1", "-f", "data", "pipe:1"])
                    .stdout(std::process::Stdio::piped())
                    .stderr(std::process::Stdio::inherit())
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
                let mut frame_deadline =
                    tokio::time::Instant::now() + std::time::Duration::from_secs(5);
                loop {
                    tokio::select! {
                        _ = shutdown.changed() => break,
                        _ = tokio::time::sleep_until(frame_deadline) => break,
                        result = tokio::time::timeout(std::time::Duration::from_secs(5), tokio::io::AsyncReadExt::read(&mut output, &mut chunk)) => {
                            let Ok(Ok(size)) = result else { break };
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
                let _ = child.kill().await;
                let _ = child.wait().await;
                tracing::info!(camera = %id, "camera source stopped; retrying in 5 seconds");
                tokio::select! {
                    _ = shutdown.changed() => break,
                    _ = tokio::time::sleep(std::time::Duration::from_secs(5)) => {}
                }
            }
        });
    }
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
