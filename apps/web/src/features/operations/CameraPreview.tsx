import { useEffect, useRef, useState } from "react";
import { Alert, Box, Button, Stack, Typography } from "@mui/material";
import { projectBoundingBox, readBoundingBox } from "./cameraOverlay";

type Detection = { cameraId: string | null; capturedAt: string; plateNumber: string | null; boundingBox?: unknown };
export function CameraPreview({
    cameraId,
    stream = null,
    detections,
    message,
}: {
    cameraId: string;
    stream?: MediaStream | null;
    detections: Detection[];
    message: string;
}) {
    const videoRef = useRef<HTMLVideoElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const containerRef = useRef<HTMLDivElement>(null);
    const [playbackError, setPlaybackError] = useState(false);
    const detectionsRef = useRef(detections);
    useEffect(() => {
        detectionsRef.current = detections;
    }, [detections]);

    useEffect(() => {
        const video = videoRef.current;
        const canvas = canvasRef.current;
        const container = containerRef.current;
        if (!video || !canvas || !container) return;
        video.srcObject = stream;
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
                if (stream?.active && !video.paused && video.readyState >= 2) {
                    const latest = detectionsRef.current
                        .filter(
                            (event) =>
                                event.cameraId === cameraId &&
                                Date.now() - Date.parse(event.capturedAt) >= 0 &&
                                Date.now() - Date.parse(event.capturedAt) < 2000,
                        )
                        .sort((a, b) => Date.parse(b.capturedAt) - Date.parse(a.capturedAt))[0];
                    const box = latest && readBoundingBox(latest.boundingBox);
                    const rect =
                        box &&
                        projectBoundingBox(
                            box,
                            video.videoWidth,
                            video.videoHeight,
                            container.clientWidth,
                            container.clientHeight,
                        );
                    if (rect) {
                        context.strokeStyle = "#00e676";
                        context.lineWidth = 2;
                        context.strokeRect(rect.x, rect.y, rect.width, rect.height);
                        context.font = '14px "Google Sans", sans-serif';
                        const text = latest.plateNumber ?? "Biển số xe";
                        const labelY = Math.max(0, rect.y - 24);
                        context.fillStyle = "#000";
                        context.fillRect(rect.x, labelY, context.measureText(text).width + 12, 24);
                        context.fillStyle = "#fff";
                        context.fillText(text, rect.x + 6, labelY + 17);
                    }
                }
            }
            animation = requestAnimationFrame(draw);
        };
        if (stream) {
            void video.play().catch(() => setPlaybackError(true));
            animation = requestAnimationFrame(draw);
        }
        return () => {
            cancelAnimationFrame(animation);
            resize.disconnect();
            video.srcObject = null;
            context?.clearRect(0, 0, canvas.width, canvas.height);
        };
    }, [cameraId, stream]);

    return (
        <Stack spacing={1}>
            <Box
                ref={containerRef}
                sx={{ position: "relative", aspectRatio: "16 / 9", bgcolor: "common.black", overflow: "hidden" }}
            >
                <Box
                    component="video"
                    ref={videoRef}
                    muted
                    playsInline
                    autoPlay
                    controls={!!stream}
                    aria-label="Video giám sát cổng"
                    onPlaying={() => setPlaybackError(false)}
                    onError={() => setPlaybackError(true)}
                    sx={{ display: "block", width: "100%", height: "100%", objectFit: "contain" }}
                />
                <Box
                    component="canvas"
                    ref={canvasRef}
                    aria-hidden="true"
                    sx={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none" }}
                />
                {!stream && (
                    <Box
                        sx={{
                            position: "absolute",
                            inset: 0,
                            display: "grid",
                            placeItems: "center",
                            p: 3,
                            color: "common.white",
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
                            onClick={() => {
                                void videoRef.current?.play().catch(() => setPlaybackError(true));
                            }}
                        >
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
