import { useEffect, useRef, useState } from "react";
import { Alert, Box, Button, Stack, Typography } from "@mui/material";
import { projectBoundingBox, readBoundingBox } from "./cameraOverlay";

type Detection = { cameraId: string | null; capturedAt: string; plateNumber: string | null; boundingBox?: unknown };

export function CameraPreview({
    cameraId,
    streamUrl = null,
    detections,
    message,
}: {
    cameraId: string;
    streamUrl?: string | null;
    detections: Detection[];
    message: string;
}) {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const containerRef = useRef<HTMLDivElement>(null);
    const detectionsRef = useRef(detections);
    const [playbackError, setPlaybackError] = useState(false);
    const [retryNonce, setRetryNonce] = useState(0);

    useEffect(() => {
        detectionsRef.current = detections;
    }, [detections]);

    useEffect(() => {
        const canvas = canvasRef.current;
        const container = containerRef.current;
        if (!canvas || !container || !streamUrl) return;
        let animation = 0;
        let cancelled = false;
        let decoding = false;
        let timer: number | undefined;
        let socket: WebSocket;
        let latestBitmap: ImageBitmap | null = null;

        const resize = () => {
            const ratio = window.devicePixelRatio || 1;
            canvas.width = Math.round(container.clientWidth * ratio);
            canvas.height = Math.round(container.clientHeight * ratio);
        };

        const draw = () => {
            const context = canvas.getContext("2d");
            if (context && container.clientWidth > 0 && container.clientHeight > 0) {
                const ratio = window.devicePixelRatio || 1;
                context.setTransform(1, 0, 0, 1, 0, 0);
                context.clearRect(0, 0, canvas.width, canvas.height);
                context.setTransform(ratio, 0, 0, ratio, 0, 0);

                if (latestBitmap) {
                    const scale = Math.min(
                        container.clientWidth / latestBitmap.width,
                        container.clientHeight / latestBitmap.height,
                    );
                    const videoWidth = latestBitmap.width * scale;
                    const videoHeight = latestBitmap.height * scale;
                    const videoX = (container.clientWidth - videoWidth) / 2;
                    const videoY = (container.clientHeight - videoHeight) / 2;

                    context.drawImage(latestBitmap, videoX, videoY, videoWidth, videoHeight);

                    const latest = detectionsRef.current
                        .filter(
                            (event) =>
                                event.cameraId === cameraId &&
                                Date.now() - Date.parse(event.capturedAt) >= -1000 &&
                                Date.now() - Date.parse(event.capturedAt) < 3000,
                        )
                        .sort((a, b) => Date.parse(b.capturedAt) - Date.parse(a.capturedAt))[0];
                    const box = latest && readBoundingBox(latest.boundingBox);
                    const rect =
                        box &&
                        projectBoundingBox(
                            box,
                            latestBitmap.width,
                            latestBitmap.height,
                            container.clientWidth,
                            container.clientHeight,
                        );
                    if (rect) {
                        context.save();
                        context.shadowColor = "rgba(0, 0, 0, 0.6)";
                        context.shadowBlur = 8;
                        context.shadowOffsetX = 0;
                        context.shadowOffsetY = 2;
                        context.strokeStyle = "#ff1744";
                        context.lineWidth = 2.5;
                        context.strokeRect(rect.x, rect.y, rect.width, rect.height);

                        context.font = '14px "Google Sans", sans-serif';
                        const text = latest.plateNumber ?? "Biển số xe";
                        const labelY = Math.max(0, rect.y - 24);
                        context.fillStyle = "#d50000";
                        context.fillRect(rect.x, labelY, context.measureText(text).width + 12, 24);

                        context.shadowColor = "transparent";
                        context.fillStyle = "#fff";
                        context.fillText(text, rect.x + 6, labelY + 17);
                        context.restore();
                    }
                }
            }
            animation = requestAnimationFrame(draw);
        };

        const connect = () => {
            socket = new WebSocket(streamUrl);
            socket.binaryType = "arraybuffer";
            socket.onmessage = async ({ data }) => {
                if (cancelled || decoding || !(data instanceof ArrayBuffer) || data.byteLength < 32) return;
                const bytes = new Uint8Array(data);
                if (
                    new DataView(data).getUint32(0) !== 0x4a505231 ||
                    bytes[4] !== 1 ||
                    new DataView(data).getUint32(24) !== data.byteLength - 28
                )
                    return;
                decoding = true;
                try {
                    const bitmap = await createImageBitmap(new Blob([data.slice(28)], { type: "image/jpeg" }));
                    if (!cancelled) {
                        const old = latestBitmap;
                        latestBitmap = bitmap;
                        old?.close();
                        setPlaybackError(false);
                    } else {
                        bitmap.close();
                    }
                } catch {
                    if (!cancelled) setPlaybackError(true);
                } finally {
                    decoding = false;
                }
            };
            socket.onerror = () => {
                if (!cancelled) setPlaybackError(true);
            };
            socket.onclose = () => {
                if (!cancelled) {
                    setPlaybackError(true);
                    timer = window.setTimeout(connect, 5000);
                }
            };
        };

        connect();
        const observer = new ResizeObserver(resize);
        observer.observe(container);
        resize();
        animation = requestAnimationFrame(draw);

        return () => {
            cancelled = true;
            window.clearTimeout(timer);
            socket.close();
            cancelAnimationFrame(animation);
            observer.disconnect();
            latestBitmap?.close();
            latestBitmap = null;
        };
    }, [cameraId, streamUrl, retryNonce]);

    return (
        <Stack spacing={1}>
            <Box
                ref={containerRef}
                sx={{ position: "relative", aspectRatio: "16 / 9", bgcolor: "common.black", overflow: "hidden" }}
            >
                <canvas
                    ref={canvasRef}
                    role="img"
                    aria-label="Video giám sát cổng"
                    style={{ display: "block", width: "100%", height: "100%" }}
                />
                {!streamUrl && (
                    <Box
                        sx={{
                            position: "absolute",
                            inset: 0,
                            display: "grid",
                            placeItems: "center",
                            p: 3,
                            color: "common.white",
                            pointerEvents: "none",
                        }}
                    >
                        <Typography sx={{ textAlign: "center" }}>{message}</Typography>
                    </Box>
                )}
            </Box>
            {playbackError && (
                <Alert
                    severity="warning"
                    action={
                        <Button color="inherit" onClick={() => setRetryNonce((value) => value + 1)}>
                            Phát lại
                        </Button>
                    }
                >
                    Không thể phát video camera.
                </Alert>
            )}
        </Stack>
    );
}
