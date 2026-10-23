import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { Alert, Box, Button, Stack, Typography } from "@mui/material";
import { projectBoundingBox, readBoundingBox } from "./cameraOverlay";

type Detection = { cameraId: string | null; capturedAt: string; plateNumber: string | null; boundingBox?: unknown };

export interface LivePlateDetection {
    plate: string;
    confidence: number;
    normalized_bbox: { x: number; y: number; width: number; height: number };
}

export interface CameraPreviewHandle {
    captureSnapshot: () => string | null;
}

export const CameraPreview = forwardRef<
    CameraPreviewHandle,
    {
        cameraId: string;
        stream?: MediaStream | null;
        mjpegUrl?: string | null;
        detections: Detection[];
        liveDetection?: LivePlateDetection | null;
        message: string;
    }
>(function CameraPreview({ cameraId, stream = null, mjpegUrl = null, detections, liveDetection = null, message }, ref) {
    const videoRef = useRef<HTMLVideoElement>(null);
    const imgRef = useRef<HTMLImageElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const containerRef = useRef<HTMLDivElement>(null);
    const [playbackError, setPlaybackError] = useState(false);
    const [useProxyFallback, setUseProxyFallback] = useState(false);
    const [retryTick, setRetryTick] = useState(0);
    const detectionsRef = useRef(detections);
    const liveDetectionRef = useRef(liveDetection);

    useEffect(() => {
        detectionsRef.current = detections;
    }, [detections]);

    useEffect(() => {
        liveDetectionRef.current = liveDetection;
    }, [liveDetection]);

    // Cho phép chụp frame từ cả Webcam (<video>) và ESP32-CAM (<img>)
    useImperativeHandle(ref, () => ({
        captureSnapshot: () => {
            const video = videoRef.current;
            if (video && stream && video.videoWidth > 0) {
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
            if (img && mjpegUrl && img.naturalWidth > 0 && img.naturalHeight > 0) {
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
                    // Nếu ESP32-CAM trực tiếp thiếu CORS header khiến canvas bị chặn, tự động chuyển qua stream_proxy
                    setUseProxyFallback(true);
                    return null;
                }
            }
            return null;
        },
    }));

    useEffect(() => {
        setPlaybackError(false);
        setUseProxyFallback(false);
    }, [mjpegUrl, stream]);

    useEffect(() => {
        const video = videoRef.current;
        const canvas = canvasRef.current;
        const container = containerRef.current;
        if (!canvas || !container) return;

        if (video) {
            video.srcObject = stream;
        }

        let animation = 0;
        const resize = new ResizeObserver(() => {
            const ratio = window.devicePixelRatio || 1;
            canvas.width = Math.round(container.clientWidth * ratio);
            canvas.height = Math.round(container.clientHeight * ratio);
        });
        resize.observe(container);

        const context = canvas.getContext("2d");
        const draw = () => {
            if (context) {
                const ratio = window.devicePixelRatio || 1;
                context.setTransform(1, 0, 0, 1, 0, 0);
                context.clearRect(0, 0, canvas.width, canvas.height);
                context.setTransform(ratio, 0, 0, ratio, 0, 0);

                const img = imgRef.current;
                const hasActiveVideo = stream?.active && video && !video.paused && video.readyState >= 2;
                const hasActiveImage = !!mjpegUrl;

                if (hasActiveVideo || hasActiveImage) {
                    const contentWidth = hasActiveVideo
                        ? video?.videoWidth || 640
                        : img?.naturalWidth || 640;
                    const contentHeight = hasActiveVideo
                        ? video?.videoHeight || 480
                        : img?.naturalHeight || 480;

                    // 1. Ưu tiên khung nhận diện trực tiếp từ AI (liveDetection)
                    const live = liveDetectionRef.current;
                    let targetBox = null;
                    let plateText = "Biển số xe";

                    if (live && live.normalized_bbox) {
                        targetBox = live.normalized_bbox;
                        plateText = live.plate;
                    } else {
                        // 2. Dự phòng lấy từ sự kiện backend gần nhất (< 6s)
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
                            plateText = latest.plateNumber ?? "Biển số xe";
                        }
                    }

                    if (targetBox) {
                        const boxToProject = {
                            x: targetBox.x,
                            y: targetBox.y,
                            width: targetBox.width,
                            height: targetBox.height,
                            coordinateSpace: "normalized" as const,
                        };
                        const rect = projectBoundingBox(
                            boxToProject,
                            contentWidth,
                            contentHeight,
                            container.clientWidth,
                            container.clientHeight,
                        );

                        if (rect) {
                            // Viền hộp màu vàng nổi bật
                            context.strokeStyle = "#ffd600";
                            context.lineWidth = 3;
                            context.strokeRect(rect.x, rect.y, rect.width, rect.height);

                            // Nhãn biển số phía trên hoặc phía dưới khung
                            context.font = 'bold 15px "Google Sans", sans-serif';
                            const labelY =
                                rect.y >= 30
                                    ? rect.y - 28
                                    : Math.min(container.clientHeight - 28, rect.y + rect.height + 4);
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

        if (stream && video) {
            void video.play().catch(() => setPlaybackError(true));
        }
        animation = requestAnimationFrame(draw);

        return () => {
            cancelAnimationFrame(animation);
            resize.disconnect();
            if (video) video.srcObject = null;
            context?.clearRect(0, 0, canvas.width, canvas.height);
        };
    }, [cameraId, stream, mjpegUrl]);

    const baseMjpegSrc =
        mjpegUrl && useProxyFallback && !mjpegUrl.startsWith("/detector")
            ? `/detector/stream_proxy?url=${encodeURIComponent(mjpegUrl)}`
            : mjpegUrl;

    const effectiveMjpegSrc =
        baseMjpegSrc && retryTick > 0
            ? `${baseMjpegSrc}${baseMjpegSrc.includes("?") ? "&" : "?"}t=${retryTick}`
            : baseMjpegSrc;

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
                {effectiveMjpegSrc ? (
                    <Box
                        component="img"
                        ref={imgRef}
                        crossOrigin="anonymous"
                        src={effectiveMjpegSrc}
                        alt="Luồng video ESP32-CAM"
                        onError={() => {
                            if (!useProxyFallback && mjpegUrl && !mjpegUrl.startsWith("/detector")) {
                                // Tự động chuyển sang proxy có CORS nếu kết nối trực tiếp thiếu CORS header
                                setUseProxyFallback(true);
                            } else {
                                setPlaybackError(true);
                            }
                        }}
                        onLoad={() => setPlaybackError(false)}
                        sx={{ display: "block", width: "100%", height: "100%", objectFit: "contain" }}
                    />
                ) : (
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
                )}

                <Box
                    component="canvas"
                    ref={canvasRef}
                    aria-hidden="true"
                    sx={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none" }}
                />

                {!stream && !mjpegUrl && (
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
                        <Typography sx={{ textAlign: "center" }}>{message}</Typography>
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
                                setUseProxyFallback(false);
                                setRetryTick((t) => t + 1);
                                if (videoRef.current) void videoRef.current.play();
                            }}
                        >
                            Thử lại
                        </Button>
                    }
                >
                    Không thể kết nối luồng video. Vui lòng kiểm tra webcam hoặc địa chỉ stream ESP32-CAM.
                </Alert>
            )}
        </Stack>
    );
});
