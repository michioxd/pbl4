import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { Alert, Box, Button, Stack, Typography } from "@mui/material";
import { projectBoundingBox, readBoundingBox } from "./cameraOverlay";

type Detection = {
    cameraId: string | null;
    capturedAt: string;
    plateNumber: string | null;
    confidence?: string | number | null;
    boundingBox?: unknown;
};

export interface LivePlateDetection {
    plate: string;
    confidence: number;
    normalized_bbox: { x: number; y: number; width: number; height: number };
}

export interface CameraPreviewHandle {
    captureSnapshot: () => string | null;
}

const MAGIC = 0x4a505231; // "JPR1"
const HEADER_LEN = 32;

function parseJpr1Jpeg(data: ArrayBuffer): Blob | null {
    if (data.byteLength <= HEADER_LEN) return null;
    const view = new DataView(data);
    if (view.getUint32(0, false) !== MAGIC || view.getUint8(4) !== 1) return null;
    const payloadLen = view.getUint32(28, false);
    if (HEADER_LEN + payloadLen > data.byteLength) return null;
    return new Blob([new Uint8Array(data, HEADER_LEN, payloadLen)], { type: "image/jpeg" });
}

export const CameraPreview = forwardRef<
    CameraPreviewHandle,
    {
        cameraId: string;
        streamUrl?: string | null;
        stream?: MediaStream | null;
        mjpegUrl?: string | null;
        detections: Detection[];
        liveDetection?: LivePlateDetection | null;
        message: string;
    }
>(function CameraPreview(
    { cameraId, streamUrl = null, stream = null, mjpegUrl = null, detections, liveDetection = null, message },
    ref,
) {
    const videoRef = useRef<HTMLVideoElement>(null);
    const imgRef = useRef<HTMLImageElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const containerRef = useRef<HTMLDivElement>(null);
    const latestBitmapRef = useRef<ImageBitmap | null>(null);
    const [playbackError, setPlaybackError] = useState(false);
    const [hasFrame, setHasFrame] = useState(false);
    const [retryNonce, setRetryNonce] = useState(0);
    const [useDirectFallback, setUseDirectFallback] = useState(false);
    const detectionsRef = useRef(detections);
    const liveDetectionRef = useRef(liveDetection);

    useEffect(() => {
        detectionsRef.current = detections;
    }, [detections]);

    useEffect(() => {
        liveDetectionRef.current = liveDetection;
    }, [liveDetection]);

    // Cho phép chụp frame từ cả Rust Camera Relay (WebSocket ImageBitmap), Webcam (<video>), và ESP32-CAM (<img>)
    useImperativeHandle(ref, () => ({
        captureSnapshot: () => {
            const bitmap = latestBitmapRef.current;
            if (bitmap && bitmap.width > 0 && bitmap.height > 0) {
                const offscreen = document.createElement("canvas");
                offscreen.width = bitmap.width;
                offscreen.height = bitmap.height;
                const ctx = offscreen.getContext("2d");
                if (ctx) {
                    ctx.drawImage(bitmap, 0, 0, offscreen.width, offscreen.height);
                    return offscreen.toDataURL("image/jpeg", 0.85);
                }
            }

            const video = videoRef.current;
            if (video && video.videoWidth > 0 && video.videoHeight > 0) {
                const offscreen = document.createElement("canvas");
                offscreen.width = video.videoWidth;
                offscreen.height = video.videoHeight;
                const ctx = offscreen.getContext("2d");
                if (ctx) {
                    ctx.drawImage(video, 0, 0, offscreen.width, offscreen.height);
                    return offscreen.toDataURL("image/jpeg", 0.85);
                }
            }

            const img = imgRef.current;
            if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
                try {
                    const offscreen = document.createElement("canvas");
                    offscreen.width = img.naturalWidth;
                    offscreen.height = img.naturalHeight;
                    const ctx = offscreen.getContext("2d");
                    if (ctx) {
                        ctx.drawImage(img, 0, 0, offscreen.width, offscreen.height);
                        return offscreen.toDataURL("image/jpeg", 0.85);
                    }
                } catch {
                    setPlaybackError(false);
                }
            }

            // Fallback chụp từ canvas overlay nếu có nội dung
            const canvas = canvasRef.current;
            if (canvas && canvas.width > 0 && canvas.height > 0) {
                try {
                    return canvas.toDataURL("image/jpeg", 0.85);
                } catch {
                    // ignore
                }
            }

            return null;
        },
    }));

    useEffect(() => {
        setPlaybackError(false);
        setUseDirectFallback(false);
        if (!streamUrl) {
            setHasFrame(false);
            latestBitmapRef.current?.close();
            latestBitmapRef.current = null;
        }
    }, [streamUrl, mjpegUrl, stream]);

    useEffect(() => {
        const video = videoRef.current;
        const canvas = canvasRef.current;
        const container = containerRef.current;
        if (!canvas || !container) return;

        if (video) {
            video.srcObject = stream;
        }

        let animation = 0;
        let socket: WebSocket | null = null;
        let reconnectTimer = 0;
        let stopped = false;
        let decoding = false;
        let pendingFrame: ArrayBuffer | null = null;

        const resize = new ResizeObserver(() => {
            const ratio = window.devicePixelRatio || 1;
            canvas.width = Math.round(container.clientWidth * ratio);
            canvas.height = Math.round(container.clientHeight * ratio);
        });
        resize.observe(container);

        const decodeNext = async () => {
            if (decoding || !pendingFrame || stopped) return;
            decoding = true;
            const frame = pendingFrame;
            pendingFrame = null;
            try {
                const jpeg = parseJpr1Jpeg(frame);
                if (!jpeg) return;
                const bitmap = await createImageBitmap(jpeg);
                if (stopped) {
                    bitmap.close();
                    return;
                }
                latestBitmapRef.current?.close();
                latestBitmapRef.current = bitmap;
                setHasFrame(true);
                setPlaybackError(false);
            } catch {
                // Bỏ qua frame hỏng đơn lẻ và tiếp tục luồng
            } finally {
                decoding = false;
                if (pendingFrame && !stopped) void decodeNext();
            }
        };

        const connectRelay = () => {
            if (stopped || !streamUrl) return;
            try {
                socket = new WebSocket(streamUrl);
            } catch {
                setPlaybackError(true);
                return;
            }
            socket.binaryType = "arraybuffer";
            socket.onopen = () => setPlaybackError(false);
            socket.onmessage = (event) => {
                if (!(event.data instanceof ArrayBuffer)) return;
                pendingFrame = event.data;
                void decodeNext();
            };
            socket.onerror = () => {
                if (!stopped) setPlaybackError(true);
            };
            socket.onclose = () => {
                if (stopped) return;
                setPlaybackError(true);
                reconnectTimer = window.setTimeout(connectRelay, 1500);
            };
        };

        const context = canvas.getContext("2d");
        let lastOverlaySig = "";
        let lastOverlayDrawMs = 0;

        const draw = () => {
            if (context) {
                const bitmap = latestBitmapRef.current;
                const img = imgRef.current;
                const hasRelayBitmap = !!streamUrl && !!bitmap;
                const hasActiveVideo = !!stream?.active && !!video && !video.paused && video.readyState >= 2;
                const hasActiveImage = !!mjpegUrl && (img?.naturalWidth ?? 0) > 0;

                const cw = container.clientWidth;
                const ch = container.clientHeight;
                const contentWidth = hasRelayBitmap
                    ? bitmap!.width
                    : hasActiveVideo
                      ? video?.videoWidth || 640
                      : img?.naturalWidth || 640;
                const contentHeight = hasRelayBitmap
                    ? bitmap!.height
                    : hasActiveVideo
                      ? video?.videoHeight || 480
                      : img?.naturalHeight || 480;

                const live = liveDetectionRef.current;
                let targetBox = null;
                let plateText = "Biển số xe";

                if (hasRelayBitmap || hasActiveVideo || hasActiveImage) {
                    if (live && live.normalized_bbox) {
                        targetBox = live.normalized_bbox;
                        const pct = Number.isFinite(live.confidence) ? ` (${Math.round(live.confidence * 100)}%)` : "";
                        plateText = `${live.plate}${pct}`;
                    } else {
                        const latest = detectionsRef.current
                            .filter(
                                (event) =>
                                    event.cameraId === cameraId &&
                                    Date.now() - Date.parse(event.capturedAt) >= 0 &&
                                    Date.now() - Date.parse(event.capturedAt) < 6000,
                            )
                            .sort((a, b) => Date.parse(b.capturedAt) - Date.parse(a.capturedAt))[0];

                        if (latest) {
                            targetBox = readBoundingBox(latest.boundingBox);
                            const rawPlate = latest.plateNumber ?? "Biển số xe";
                            const confNum = latest.confidence != null ? Number(latest.confidence) : NaN;
                            const pct = Number.isFinite(confNum) ? ` (${Math.round(confNum * 100)}%)` : "";
                            plateText = `${rawPlate}${pct}`;
                        }
                    }
                }

                const sig = `${cw}x${ch}|${contentWidth}x${contentHeight}|${
                    targetBox
                        ? `${targetBox.x.toFixed(3)},${targetBox.y.toFixed(3)},${targetBox.width.toFixed(3)},${targetBox.height.toFixed(3)}|${plateText}`
                        : "none"
                }`;
                const nowMs = performance.now();
                const shouldPaint = hasRelayBitmap || sig !== lastOverlaySig || nowMs - lastOverlayDrawMs >= 160;

                if (shouldPaint) {
                    lastOverlaySig = sig;
                    lastOverlayDrawMs = nowMs;

                    const ratio = window.devicePixelRatio || 1;
                    context.setTransform(1, 0, 0, 1, 0, 0);
                    context.clearRect(0, 0, canvas.width, canvas.height);
                    context.setTransform(ratio, 0, 0, ratio, 0, 0);

                    if (hasRelayBitmap && bitmap && cw > 0 && ch > 0) {
                        const scale = Math.min(cw / bitmap.width, ch / bitmap.height);
                        const drawW = bitmap.width * scale;
                        const drawH = bitmap.height * scale;
                        const offsetX = (cw - drawW) / 2;
                        const offsetY = (ch - drawH) / 2;
                        context.drawImage(bitmap, offsetX, offsetY, drawW, drawH);
                    }

                    if ((hasRelayBitmap || hasActiveVideo || hasActiveImage) && targetBox) {
                        const boxToProject = {
                            x: targetBox.x,
                            y: targetBox.y,
                            width: targetBox.width,
                            height: targetBox.height,
                            coordinateSpace: "normalized" as const,
                        };
                        const rect = projectBoundingBox(boxToProject, contentWidth, contentHeight, cw, ch);

                        if (rect) {
                            context.strokeStyle = "#ffd600";
                            context.lineWidth = 3;
                            context.strokeRect(rect.x, rect.y, rect.width, rect.height);

                            context.font = 'bold 15px "Google Sans", sans-serif';
                            const labelY =
                                rect.y >= 30 ? rect.y - 28 : Math.min(ch - 28, rect.y + rect.height + 4);
                            const textWidth = context.measureText(plateText).width;

                            context.fillStyle = "rgba(0, 0, 0, 0.85)";
                            context.fillRect(rect.x, labelY, textWidth + 18, 28);
                            context.fillStyle = "#ffd600";
                            context.fillText(plateText, rect.x + 9, labelY + 19);
                        }
                    }
                }
            }
            animation = requestAnimationFrame(draw);
        };

        if (streamUrl) {
            setHasFrame(false);
            setPlaybackError(false);
            connectRelay();
        } else if (stream && video) {
            void video.play().catch(() => setPlaybackError(true));
        }

        animation = requestAnimationFrame(draw);

        return () => {
            stopped = true;
            window.clearTimeout(reconnectTimer);
            socket?.close();
            cancelAnimationFrame(animation);
            resize.disconnect();
            if (video) video.srcObject = null;
            latestBitmapRef.current?.close();
            latestBitmapRef.current = null;
            context?.clearRect(0, 0, canvas.width, canvas.height);
        };
    }, [cameraId, streamUrl, stream, mjpegUrl, retryNonce]);

    const isExternalHttpMjpeg = !!mjpegUrl && !mjpegUrl.startsWith("/detector");
    const usingStreamProxy = isExternalHttpMjpeg && !useDirectFallback;
    const baseMjpegSrc =
        usingStreamProxy && mjpegUrl
            ? `/detector/stream_proxy?url=${encodeURIComponent(mjpegUrl)}&camera_id=${encodeURIComponent(cameraId)}`
            : mjpegUrl;

    const effectiveMjpegSrc =
        baseMjpegSrc && retryNonce > 0
            ? `${baseMjpegSrc}${baseMjpegSrc.includes("?") ? "&" : "?"}t=${retryNonce}`
            : baseMjpegSrc;

    const isIdle = !streamUrl && !stream && !mjpegUrl;
    const isRelayConnecting = !!streamUrl && !hasFrame;

    return (
        <Stack spacing={1}>
            <Box
                ref={containerRef}
                sx={{
                    position: "relative",
                    aspectRatio: "16 / 9",
                    bgcolor: "common.black",
                    overflow: "hidden",
                    borderRadius: 1,
                    boxShadow: 1,
                }}
            >
                {!streamUrl && effectiveMjpegSrc ? (
                    <Box
                        component="img"
                        ref={imgRef}
                        src={effectiveMjpegSrc}
                        alt="Luồng video ESP32-CAM"
                        onError={() => {
                            if (usingStreamProxy) {
                                setUseDirectFallback(true);
                            } else {
                                setPlaybackError(true);
                            }
                        }}
                        onLoad={() => setPlaybackError(false)}
                        sx={{ display: "block", width: "100%", height: "100%", objectFit: "contain" }}
                    />
                ) : !streamUrl ? (
                    <Box
                        component="video"
                        ref={videoRef}
                        muted
                        playsInline
                        autoPlay
                        controls={false}
                        aria-label="Video giám sát cổng"
                        onPlaying={() => setPlaybackError(false)}
                        onError={() => setPlaybackError(true)}
                        sx={{ display: "block", width: "100%", height: "100%", objectFit: "contain" }}
                    />
                ) : null}

                <Box
                    component="canvas"
                    ref={canvasRef}
                    aria-label={streamUrl ? "Video giám sát cổng" : undefined}
                    aria-hidden={streamUrl ? undefined : "true"}
                    sx={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none" }}
                />

                {(isIdle || isRelayConnecting) && (
                    <Box
                        sx={{
                            position: "absolute",
                            inset: 0,
                            display: "grid",
                            placeItems: "center",
                            p: 3,
                            color: "common.white",
                            bgcolor: "rgba(0,0,0,0.6)",
                        }}
                    >
                        <Typography sx={{ textAlign: "center" }}>
                            {isRelayConnecting ? "Đang chờ khung hình từ Rust Camera Relay…" : message}
                        </Typography>
                    </Box>
                )}
            </Box>

            {playbackError && (
                <Alert
                    severity="warning"
                    action={
                        <Button
                            color="inherit"
                            size="small"
                            onClick={() => {
                                setPlaybackError(false);
                                setUseDirectFallback(false);
                                setRetryNonce((value) => value + 1);
                                if (videoRef.current && stream) void videoRef.current.play();
                            }}
                        >
                            Thử lại
                        </Button>
                    }
                >
                    Không thể kết nối luồng video. Vui lòng kiểm tra cấu hình camera, Rust Camera Relay hoặc ESP32-CAM.
                </Alert>
            )}
        </Stack>
    );
});
