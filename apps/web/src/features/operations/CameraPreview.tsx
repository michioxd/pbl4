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

function buildProxyUrls(mjpegUrl: string, cameraId: string): [string, string | null] {
    const query = `url=${encodeURIComponent(mjpegUrl)}&camera_id=${encodeURIComponent(cameraId)}`;
    const viteProxy = `/detector/stream_proxy?${query}`;
    if (
        typeof window !== "undefined" &&
        window.location.protocol === "http:" &&
        (window.location.port === "5173" || window.location.port === "4173")
    ) {
        return [`http://${window.location.hostname}:8000/stream_proxy?${query}`, viteProxy];
    }
    return [viteProxy, null];
}

function parseJpr1Jpeg(data: ArrayBuffer): Blob | null {
    if (data.byteLength <= HEADER_LEN) return null;
    const view = new DataView(data);
    if (view.getUint32(0, false) !== MAGIC || view.getUint8(4) !== 1) return null;
    const payloadLen = view.getUint32(28, false);
    if (HEADER_LEN + payloadLen > data.byteLength) return null;
    return new Blob([new Uint8Array(data, HEADER_LEN, payloadLen)], { type: "image/jpeg" });
}

function resolveOverlayState(
    cameraId: string,
    detections: Detection[],
    liveDetection: LivePlateDetection | null,
): {
    targetBox: { x: number; y: number; width: number; height: number } | null;
    plateText: string;
    expiresInMs: number | null;
} {
    if (liveDetection && liveDetection.normalized_bbox) {
        const pct = Number.isFinite(liveDetection.confidence)
            ? ` (${Math.round(liveDetection.confidence * 100)}%)`
            : "";
        return {
            targetBox: liveDetection.normalized_bbox,
            plateText: `${liveDetection.plate}${pct}`,
            expiresInMs: null,
        };
    }

    const now = Date.now();
    let latest: Detection | undefined;
    let latestTs = -Infinity;
    for (const event of detections) {
        if (event.cameraId !== cameraId) continue;
        const ts = Date.parse(event.capturedAt);
        const age = now - ts;
        if (age >= 0 && age < 6000 && ts > latestTs) {
            latest = event;
            latestTs = ts;
        }
    }

    if (!latest) {
        return { targetBox: null, plateText: "Biển số xe", expiresInMs: null };
    }

    const rawPlate = latest.plateNumber ?? "Biển số xe";
    const confNum = latest.confidence != null ? Number(latest.confidence) : NaN;
    const pct = Number.isFinite(confNum) ? ` (${Math.round(confNum * 100)}%)` : "";
    return {
        targetBox: readBoundingBox(latest.boundingBox),
        plateText: `${rawPlate}${pct}`,
        expiresInMs: Math.max(50, 6000 - (now - latestTs) + 20),
    };
}

function drawBoundingOverlay(
    context: CanvasRenderingContext2D,
    targetBox: { x: number; y: number; width: number; height: number },
    plateText: string,
    contentWidth: number,
    contentHeight: number,
    cw: number,
    ch: number,
) {
    const rect = projectBoundingBox(
        {
            x: targetBox.x,
            y: targetBox.y,
            width: targetBox.width,
            height: targetBox.height,
            coordinateSpace: "normalized",
        },
        contentWidth,
        contentHeight,
        cw,
        ch,
    );
    if (!rect) return;

    context.strokeStyle = "#ffd600";
    context.lineWidth = 3;
    context.strokeRect(rect.x, rect.y, rect.width, rect.height);

    context.font = 'bold 15px "Google Sans", sans-serif';
    const labelY = rect.y >= 30 ? rect.y - 28 : Math.min(ch - 28, rect.y + rect.height + 4);
    const textWidth = context.measureText(plateText).width;

    context.fillStyle = "rgba(0, 0, 0, 0.85)";
    context.fillRect(rect.x, labelY, textWidth + 18, 28);
    context.fillStyle = "#ffd600";
    context.fillText(plateText, rect.x + 9, labelY + 19);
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
    const [proxyStage, setProxyStage] = useState<0 | 1 | 2>(0);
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
        setProxyStage(0);
        if (!streamUrl) {
            setHasFrame(false);
            latestBitmapRef.current?.close();
            latestBitmapRef.current = null;
        }
    }, [streamUrl, mjpegUrl, stream]);

    useEffect(() => {
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        if (stream && !streamUrl) {
            void video.play().catch(() => setPlaybackError(true));
        }
        return () => {
            video.srcObject = null;
        };
    }, [stream, streamUrl]);

    useEffect(() => {
        if (!streamUrl) return;
        const canvas = canvasRef.current;
        const container = containerRef.current;
        if (!canvas || !container) return;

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
            if (stopped) return;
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
        const draw = () => {
            if (context) {
                const bitmap = latestBitmapRef.current;
                const cw = container.clientWidth;
                const ch = container.clientHeight;
                const ratio = window.devicePixelRatio || 1;
                context.setTransform(1, 0, 0, 1, 0, 0);
                context.clearRect(0, 0, canvas.width, canvas.height);
                context.setTransform(ratio, 0, 0, ratio, 0, 0);

                if (bitmap && cw > 0 && ch > 0) {
                    const scale = Math.min(cw / bitmap.width, ch / bitmap.height);
                    const drawW = bitmap.width * scale;
                    const drawH = bitmap.height * scale;
                    const offsetX = (cw - drawW) / 2;
                    const offsetY = (ch - drawH) / 2;
                    context.drawImage(bitmap, offsetX, offsetY, drawW, drawH);

                    const { targetBox, plateText } = resolveOverlayState(
                        cameraId,
                        detectionsRef.current,
                        liveDetectionRef.current,
                    );
                    if (targetBox) {
                        drawBoundingOverlay(context, targetBox, plateText, bitmap.width, bitmap.height, cw, ch);
                    }
                }
            }
            animation = requestAnimationFrame(draw);
        };

        setHasFrame(false);
        setPlaybackError(false);
        connectRelay();
        animation = requestAnimationFrame(draw);

        return () => {
            stopped = true;
            window.clearTimeout(reconnectTimer);
            socket?.close();
            cancelAnimationFrame(animation);
            resize.disconnect();
            latestBitmapRef.current?.close();
            latestBitmapRef.current = null;
            context?.clearRect(0, 0, canvas.width, canvas.height);
        };
    }, [cameraId, streamUrl, retryNonce]);

    useEffect(() => {
        if (streamUrl) return;
        const canvas = canvasRef.current;
        const container = containerRef.current;
        if (!canvas || !container) return;

        const context = canvas.getContext("2d");
        let expiryTimer = 0;

        const paint = () => {
            window.clearTimeout(expiryTimer);
            const ratio = window.devicePixelRatio || 1;
            const cw = container.clientWidth;
            const ch = container.clientHeight;
            const targetW = Math.round(cw * ratio);
            const targetH = Math.round(ch * ratio);
            if (canvas.width !== targetW || canvas.height !== targetH) {
                canvas.width = targetW;
                canvas.height = targetH;
            }
            if (!context) return;

            context.setTransform(1, 0, 0, 1, 0, 0);
            context.clearRect(0, 0, canvas.width, canvas.height);
            context.setTransform(ratio, 0, 0, ratio, 0, 0);

            const video = videoRef.current;
            const img = imgRef.current;
            const hasActiveVideo = !!stream?.active && !!video && !video.paused && video.readyState >= 2;
            const hasActiveImage = !!mjpegUrl && (img?.naturalWidth ?? 0) > 0;
            if ((!hasActiveVideo && !hasActiveImage) || cw <= 0 || ch <= 0) {
                return;
            }

            const { targetBox, plateText, expiresInMs } = resolveOverlayState(
                cameraId,
                detections,
                liveDetection,
            );
            if (targetBox) {
                const contentWidth = hasActiveVideo ? video?.videoWidth || 640 : img?.naturalWidth || 640;
                const contentHeight = hasActiveVideo ? video?.videoHeight || 480 : img?.naturalHeight || 480;
                drawBoundingOverlay(context, targetBox, plateText, contentWidth, contentHeight, cw, ch);
                if (expiresInMs !== null) {
                    expiryTimer = window.setTimeout(paint, expiresInMs);
                }
            }
        };

        paint();
        const resize = new ResizeObserver(paint);
        resize.observe(container);

        const img = imgRef.current;
        const video = videoRef.current;
        img?.addEventListener("load", paint);
        video?.addEventListener("loadedmetadata", paint);
        video?.addEventListener("playing", paint);
        video?.addEventListener("resize", paint);

        return () => {
            window.clearTimeout(expiryTimer);
            resize.disconnect();
            img?.removeEventListener("load", paint);
            video?.removeEventListener("loadedmetadata", paint);
            video?.removeEventListener("playing", paint);
            video?.removeEventListener("resize", paint);
            context?.clearRect(0, 0, canvas.width, canvas.height);
        };
    }, [cameraId, streamUrl, stream, mjpegUrl, detections, liveDetection, retryNonce, proxyStage]);

    const isExternalHttpMjpeg = !!mjpegUrl && !mjpegUrl.startsWith("/detector");
    const [primaryProxy, secondaryProxy] =
        isExternalHttpMjpeg && mjpegUrl ? buildProxyUrls(mjpegUrl, cameraId) : [mjpegUrl, null];
    const maxProxyStage: 0 | 1 | 2 = isExternalHttpMjpeg ? (secondaryProxy ? 2 : 1) : 0;

    let baseMjpegSrc = mjpegUrl;
    if (isExternalHttpMjpeg && mjpegUrl) {
        if (proxyStage === 0) {
            baseMjpegSrc = primaryProxy;
        } else if (proxyStage === 1) {
            baseMjpegSrc = secondaryProxy ?? mjpegUrl;
        } else {
            baseMjpegSrc = mjpegUrl;
        }
    }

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
                            if (isExternalHttpMjpeg && proxyStage < maxProxyStage) {
                                setProxyStage((stage) => Math.min(maxProxyStage, stage + 1) as 0 | 1 | 2);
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
                                setProxyStage(0);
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
