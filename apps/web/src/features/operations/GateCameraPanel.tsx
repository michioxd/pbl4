import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
    Alert,
    Box,
    Button,
    Chip,
    FormControlLabel,
    MenuItem,
    Stack,
    Switch,
    TextField,
    ToggleButton,
    ToggleButtonGroup,
    Typography,
} from "@mui/material";
import {
    Videocam as VideocamIcon,
    CameraAlt as CameraIcon,
    VideocamOff as VideocamOffIcon,
    CenterFocusStrong as ScanIcon,
    LockOpen as LockOpenIcon,
    Lock as LockIcon,
    Sync as SyncIcon,
    Dns as RelayIcon,
    CreditCard as CreditCardIcon,
    Tv as TvIcon,
    Flip as FlipIcon,
    FlashOn as FlashIcon,
    OpenInNew as OpenInNewIcon,
} from "@mui/icons-material";
import { api, realtimeApi, refresh } from "../../services/api";
import { Panel, Status } from "../../shared/ui";
import { dateTime } from "../../shared/format";
import { CameraPreview, type CameraPreviewHandle, type LivePlateDetection } from "./CameraPreview";
import { readBoundingBox } from "./cameraOverlay";

type Gate = { id: string; name: string; type: "ENTRY" | "EXIT" | "BOTH"; status: string; isActive: boolean };
type PreviewDetection = {
    cameraId: string | null;
    capturedAt: string;
    plateNumber: string | null;
    confidence?: string | number | null;
    boundingBox?: unknown;
};
type RfidStatusEvent = {
    gateId: string;
    direction: "ENTRY" | "EXIT";
    uid: string;
    member: boolean;
    plate: string | null;
    entryPlate?: string | null;
    feeVnd: number | null;
    durationMinutes?: number | null;
    accepted: boolean;
    message: string;
    occurredAt: string;
};

function normalizeEsp32InputUrl(raw: string): string {
    const trimmed = raw.trim();
    if (!trimmed) return "";
    let url = trimmed;
    if (!url.startsWith("http://") && !url.startsWith("https://")) {
        url = `http://${url}`;
    }
    try {
        const parsed = new URL(url);
        if (parsed.pathname === "/" || parsed.pathname === "") {
            if (!parsed.port) parsed.port = "81";
            parsed.pathname = "/stream";
            return parsed.toString();
        }
    } catch {
        return url;
    }
    return url;
}

const ESP32_RESOLUTIONS = [
    { res: "QQVGA", framesize: 1, label: "QQVGA (160×120) — Siêu nhanh (~40+ FPS)" },
    { res: "HQVGA", framesize: 3, label: "HQVGA (240×176) — Rất mượt (~35+ FPS)" },
    { res: "QVGA", framesize: 5, label: "QVGA (320×240) — Chuẩn Arduino (30+ FPS)" },
    { res: "CIF", framesize: 6, label: "CIF (400×296) — Cân bằng FPS & AI (25–30 FPS)" },
    { res: "HVGA", framesize: 7, label: "HVGA (480×320) — Trung bình (20–25 FPS)" },
    { res: "VGA", framesize: 8, label: "VGA (640×480) — Rõ nét (15–25 FPS)" },
    { res: "SVGA", framesize: 9, label: "SVGA (800×600) — Độ nét cao (10–15 FPS)" },
    { res: "XGA", framesize: 10, label: "XGA (1024×768)" },
    { res: "HD", framesize: 11, label: "HD (1280×720)" },
    { res: "SXGA", framesize: 12, label: "SXGA (1280×1024)" },
    { res: "UXGA", framesize: 13, label: "UXGA (1600×1200)" },
] as const;

const ESP32_QUALITIES = [
    { quality: 10, label: "10 — Rất nét (Nặng)" },
    { quality: 14, label: "14 — Chuẩn (Khuyên dùng)" },
    { quality: 20, label: "20 — Mượt nhẹ (Tăng FPS)" },
    { quality: 28, label: "28 — Siêu nhẹ (Wi-Fi yếu)" },
    { quality: 36, label: "36 — Tối đa FPS" },
] as const;

function getEsp32WebOrigin(rawUrl: string): string | null {
    try {
        const parsed = new URL(normalizeEsp32InputUrl(rawUrl));
        return `${parsed.protocol}//${parsed.hostname}`;
    } catch {
        return null;
    }
}

export function GateCameraPanel({
    title,
    direction,
    gates,
}: {
    title: string;
    direction: "ENTRY" | "EXIT";
    gates: Gate[];
}) {
    const previewRef = useRef<CameraPreviewHandle>(null);
    const queryClient = useQueryClient();

    const [gateChoice, setGateChoice] = useState("");
    const [cameraChoice, setCameraChoice] = useState("");
    const [rfidInput, setRfidInput] = useState("");

    const defaultCameraId =
        direction === "EXIT"
            ? "40000000-0000-0000-0000-000000000002"
            : "40000000-0000-0000-0000-000000000001";
    const defaultEsp32Url =
        direction === "EXIT" ? "http://192.168.1.51:81/stream" : "http://192.168.1.50:81/stream";

    const [cameraSource, setCameraSource] = useState<"relay" | "webcam" | "esp32" | "off">(() => {
        try {
            const saved = window.localStorage.getItem(`pbl4_cam_src_${direction}`);
            if (saved === "relay" || saved === "webcam" || saved === "esp32" || saved === "off") {
                return saved;
            }
        } catch {
            // ignore storage errors
        }
        return "webcam";
    });
    const [hasAutoSelectedRelay, setHasAutoSelectedRelay] = useState(() => {
        try {
            return !!window.localStorage.getItem(`pbl4_cam_src_${direction}`);
        } catch {
            return false;
        }
    });
    const [esp32Url, setEsp32Url] = useState(() => {
        try {
            return window.localStorage.getItem(`pbl4_cam_url_${direction}`) || defaultEsp32Url;
        } catch {
            return defaultEsp32Url;
        }
    });
    const [activeEsp32Url, setActiveEsp32Url] = useState(() => normalizeEsp32InputUrl(esp32Url));
    const [esp32Res, setEsp32Res] = useState<string>(() => {
        try {
            const saved = window.localStorage.getItem(`pbl4_cam_res_${direction}`);
            if (saved && ESP32_RESOLUTIONS.some((r) => r.res === saved)) return saved;
        } catch {
            // ignore
        }
        return "QVGA";
    });
    const [esp32Quality, setEsp32Quality] = useState<number>(() => {
        try {
            const saved = Number(window.localStorage.getItem(`pbl4_cam_qual_${direction}`));
            if (Number.isFinite(saved) && saved >= 4 && saved <= 63) return saved;
        } catch {
            // ignore
        }
        return 14;
    });
    const [esp32VFlip, setEsp32VFlip] = useState(false);
    const [esp32HMirror, setEsp32HMirror] = useState(false);
    const [esp32Flash, setEsp32Flash] = useState(false);
    const [isApplyingCamConfig, setIsApplyingCamConfig] = useState(false);
    const [localStream, setLocalStream] = useState<MediaStream | null>(null);
    const [autoDetect, setAutoDetect] = useState(direction === "ENTRY");
    const [isDetecting, setIsDetecting] = useState(false);
    const isDetectingRef = useRef(false);
    const [detectMessage, setDetectMessage] = useState<string | null>(null);

    const [liveDetections, setLiveDetections] = useState<PreviewDetection[]>([]);
    const [rfidStatus, setRfidStatus] = useState<RfidStatusEvent | null>(null);
    const [liveDetection, setLiveDetection] = useState<LivePlateDetection | null>(null);
    const [realLatestPlate, setRealLatestPlate] = useState<{
        plate: string;
        confidence: number;
        time: string;
    } | null>(null);

    const choices = gates.filter((g) => g.type === direction || g.type === "BOTH");
    const gate = choices.find((g) => g.id === gateChoice) ?? choices[0];

    const liveState = useQuery({
        queryKey: ["devices-live-state"],
        queryFn: () => api.devices.liveState.query(),
        refetchInterval: 1500,
    });

    const cameras = useQuery({
        queryKey: ["gate-cameras", gate?.id],
        queryFn: () => api.gates.cameras.query({ gateId: gate!.id }),
        enabled: !!gate,
    });
    const camera =
        cameras.data?.find((c) => c.id === cameraChoice && c.isActive) ?? cameras.data?.find((c) => c.isActive);

    const stream = useQuery({
        queryKey: ["gate-stream", camera?.id],
        queryFn: () => api.gates.stream.query({ cameraId: camera!.id }),
        enabled: !!camera,
    });
    const relayStreamUrl = stream.data?.access?.streamUrl ?? null;

    useEffect(() => {
        if (relayStreamUrl && !hasAutoSelectedRelay) {
            setCameraSource("relay");
            setHasAutoSelectedRelay(true);
        }
    }, [relayStreamUrl, hasAutoSelectedRelay]);

    const detections = useQuery({
        queryKey: ["gate-preview-detections", gate?.id],
        queryFn: () => api.gates.detections.query({ gateId: gate!.id, page: 1 }),
        enabled: !!gate,
        refetchInterval: 2000,
    });

    useEffect(() => {
        if (!gate) return;
        setLiveDetections([]);
        const subPreview = realtimeApi.gates.preview.subscribe(undefined, {
            onData: (item) => {
                if (camera && item.cameraId !== camera.id && item.cameraId !== camera.providerCameraId) return;
                const normalizedItem: PreviewDetection = {
                    cameraId: camera?.id ?? item.cameraId,
                    capturedAt: item.capturedAt,
                    plateNumber: item.plateNumber,
                    confidence: item.confidence,
                    boundingBox: item.boundingBox,
                };
                setLiveDetections((current) => [normalizedItem, ...current].slice(0, 20));
                const box = readBoundingBox(item.boundingBox);
                if (item.plateNumber && box) {
                    setLiveDetection({
                        plate: item.plateNumber,
                        confidence: Number(item.confidence ?? 0.9),
                        normalized_bbox: {
                            x: box.x,
                            y: box.y,
                            width: box.width,
                            height: box.height,
                        },
                    });
                    setRealLatestPlate({
                        plate: item.plateNumber,
                        confidence: Number(item.confidence ?? 0.9),
                        time: dateTime(item.capturedAt),
                    });
                }
                void queryClient.invalidateQueries({ queryKey: ["gate-preview-detections", gate.id] });
                void queryClient.invalidateQueries({ queryKey: ["detections"] });
                void queryClient.invalidateQueries({ queryKey: ["devices-live-state"] });
            },
        });
        const subRfid = realtimeApi.gates.rfidStatus.subscribe(
            { gateId: gate.id },
            {
                onData: (event) => {
                    setRfidStatus(event);
                    void queryClient.invalidateQueries({ queryKey: ["sessions"] });
                    void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
                    void queryClient.invalidateQueries({ queryKey: ["gate-preview-detections", gate.id] });
                    void queryClient.invalidateQueries({ queryKey: ["detections"] });
                    void queryClient.invalidateQueries({ queryKey: ["devices-live-state"] });
                },
            },
        );
        return () => {
            subPreview.unsubscribe();
            subRfid.unsubscribe();
        };
    }, [gate, camera, queryClient]);

    const mergedDetections: PreviewDetection[] = [
        ...liveDetections,
        ...(detections.data?.items ?? []).filter(
            (item) =>
                !liveDetections.some(
                    (live) => live.cameraId === item.cameraId && live.capturedAt === item.capturedAt,
                ),
        ),
    ];
    const latest = mergedDetections.find((d) => !camera || d.cameraId === camera.id);

    useEffect(() => {
        try {
            window.localStorage.setItem(`pbl4_cam_src_${direction}`, cameraSource);
        } catch {
            // ignore
        }
    }, [cameraSource, direction]);

    const detectorStatus = useQuery({
        queryKey: ["detector-status"],
        queryFn: async () => {
            try {
                const res = await fetch("/detector/status");
                if (res.ok) return await res.json();
            } catch {
                /* Detector HTTP server not running */
            }
            return { status: "offline" };
        },
        refetchInterval: 2500,
    });

    useEffect(() => {
        let streamTrack: MediaStream | null = null;
        if (cameraSource === "webcam") {
            navigator.mediaDevices
                ?.getUserMedia({
                    video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: "environment" },
                })
                .then((s) => {
                    streamTrack = s;
                    setLocalStream(s);
                })
                .catch((err) => {
                    console.warn("Không thể mở webcam máy tính:", err);
                    setLocalStream(null);
                });
        } else {
            setLocalStream(null);
        }

        return () => {
            if (streamTrack) {
                streamTrack.getTracks().forEach((t) => t.stop());
            }
        };
    }, [cameraSource]);

    const applyEsp32Url = (rawUrl: string) => {
        const normalized = normalizeEsp32InputUrl(rawUrl);
        setActiveEsp32Url(normalized);
        try {
            window.localStorage.setItem(`pbl4_cam_url_${direction}`, rawUrl);
        } catch {
            // ignore
        }
    };

    const applyEsp32CameraConfig = async (
        overrides?: Partial<{
            res: string;
            quality: number;
            vflip: boolean;
            hmirror: boolean;
            flash: boolean;
        }>,
    ) => {
        const nextRes = overrides?.res ?? esp32Res;
        const nextQuality = overrides?.quality ?? esp32Quality;
        const nextVFlip = overrides?.vflip ?? esp32VFlip;
        const nextHMirror = overrides?.hmirror ?? esp32HMirror;
        const nextFlash = overrides?.flash ?? esp32Flash;

        if (overrides?.res !== undefined) {
            setEsp32Res(nextRes);
            try {
                window.localStorage.setItem(`pbl4_cam_res_${direction}`, nextRes);
            } catch {
                // ignore
            }
        }
        if (overrides?.quality !== undefined) {
            setEsp32Quality(nextQuality);
            try {
                window.localStorage.setItem(`pbl4_cam_qual_${direction}`, String(nextQuality));
            } catch {
                // ignore
            }
        }
        if (overrides?.vflip !== undefined) setEsp32VFlip(nextVFlip);
        if (overrides?.hmirror !== undefined) setEsp32HMirror(nextHMirror);
        if (overrides?.flash !== undefined) setEsp32Flash(nextFlash);

        const resEntry = ESP32_RESOLUTIONS.find((r) => r.res === nextRes) ?? ESP32_RESOLUTIONS[2];
        const targetCameraId = camera?.id || defaultCameraId;
        const streamTarget = activeEsp32Url || normalizeEsp32InputUrl(esp32Url);
        const esp32Origin = getEsp32WebOrigin(streamTarget);

        if (esp32Origin) {
            const directQs = new URLSearchParams({
                res: nextRes,
                framesize: String(resEntry.framesize),
                quality: String(nextQuality),
                vflip: nextVFlip ? "1" : "0",
                hmirror: nextHMirror ? "1" : "0",
                flash: nextFlash ? "1" : "0",
            });
            fetch(`${esp32Origin}/control?${directQs.toString()}`, { mode: "no-cors" }).catch(() => {});
        }

        setIsApplyingCamConfig(true);
        try {
            const response = await fetch("/detector/camera_control", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    camera_id: targetCameraId,
                    stream_url: streamTarget,
                    res: nextRes,
                    framesize: resEntry.framesize,
                    quality: nextQuality,
                    vflip: nextVFlip ? 1 : 0,
                    hmirror: nextHMirror ? 1 : 0,
                    flash: nextFlash ? 1 : 0,
                }),
            });
            if (response.ok) {
                const data = await response.json();
                if (data.success) {
                    const shortRes = resEntry.label.split(" — ")[0];
                    setDetectMessage(`✔ Đã áp dụng cấu hình camera: ${shortRes} • Quality ${nextQuality}`);
                } else {
                    setDetectMessage(
                        `⚠ Chưa áp dụng được cấu hình ESP32-CAM: ${data.error || "Camera không phản hồi"}`,
                    );
                }
            }
        } catch {
            const shortRes = resEntry.label.split(" — ")[0];
            setDetectMessage(`✔ Đã gửi lệnh cấu hình tới camera (${shortRes} • Quality ${nextQuality})`);
        } finally {
            setIsApplyingCamConfig(false);
        }
    };

    useEffect(() => {
        const targetCameraId = camera?.id || defaultCameraId;
        const nextStream = cameraSource === "esp32" ? activeEsp32Url : "";
        fetch("/detector/switch", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ stream: nextStream, camera_id: targetCameraId }),
        }).catch(() => {});
    }, [cameraSource, activeEsp32Url, camera?.id, defaultCameraId]);

    async function triggerDetection(snapshotBase64?: string | null, options?: { fast?: boolean }) {
        if (isDetectingRef.current) return;
        const snap =
            snapshotBase64 ||
            (cameraSource === "esp32" ? "" : previewRef.current?.captureSnapshot() || "");
        if ((cameraSource === "webcam" || cameraSource === "relay") && !snap) {
            if (snapshotBase64 === undefined) {
                setDetectMessage("Chưa nhận được khung hình từ camera. Hãy đảm bảo webcam đang hoạt động.");
            }
            return;
        }
        if (cameraSource === "off") return;

        const targetCameraId = camera?.id || defaultCameraId;

        isDetectingRef.current = true;
        setIsDetecting(true);
        try {
            const res = await fetch("/detector/detect", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    image: snap,
                    stream_url: cameraSource === "esp32" ? activeEsp32Url : "",
                    camera_id: targetCameraId,
                    ingest: false,
                    fast: Boolean(options?.fast),
                }),
            });
            if (res.ok) {
                const data = await res.json();
                if (data.skipped) {
                    return;
                }
                if (data.plates && data.plates.length > 0) {
                    const top = data.plates[0];
                    setLiveDetection(top);
                    setRealLatestPlate({
                        plate: top.plate,
                        confidence: top.confidence,
                        time: new Date().toLocaleTimeString("vi-VN"),
                    });
                    setDetectMessage(
                        `🎯 Nhận diện thành công: ${top.plate} (${Math.round(top.confidence * 100)}%)`,
                    );

                    // Đồng bộ trực tiếp tới backend API để cập nhật trạng thái hiển thị tại cổng theo đúng nghiệp vụ
                    try {
                        const normBbox = top.normalized_bbox ?? {
                            x: (top.bbox?.[0] ?? 120) / 640,
                            y: (top.bbox?.[1] ?? 150) / 480,
                            width: ((top.bbox?.[2] ?? 420) - (top.bbox?.[0] ?? 120)) / 640,
                            height: ((top.bbox?.[3] ?? 260) - (top.bbox?.[1] ?? 150)) / 480,
                        };
                        await api.gates.ingest.mutate({
                            schemaVersion: 1,
                            eventId: crypto.randomUUID(),
                            cameraId: targetCameraId,
                            capturedAt: new Date().toISOString(),
                            plateNumber: top.plate,
                            confidence: top.confidence,
                            boundingBox: {
                                x: Math.max(0, Math.min(0.9, Number(normBbox.x ?? 0.2))),
                                y: Math.max(0, Math.min(0.9, Number(normBbox.y ?? 0.3))),
                                width: Math.max(0.05, Math.min(0.9, Number(normBbox.width ?? 0.4))),
                                height: Math.max(0.05, Math.min(0.9, Number(normBbox.height ?? 0.2))),
                                coordinateSpace: "normalized",
                            },
                        });
                    } catch (err) {
                        console.warn("[gate] Lỗi đồng bộ nhận diện biển số:", err);
                    }

                    void detections.refetch();
                    void liveState.refetch();

                    setTimeout(() => {
                        setLiveDetection((prev) => (prev?.plate === top.plate ? null : prev));
                    }, 6000);
                } else {
                    setLiveDetection(null);
                    if (snapshotBase64 === undefined) {
                        setDetectMessage(
                            data.error
                                ? `AI Detector: ${data.error}`
                                : "ℹ Không phát hiện biển số xe rõ nét trong khung hình. Vui lòng căn chỉnh lại góc nhìn hoặc giữ yên camera.",
                        );
                    }
                }
            } else {
                setDetectMessage(`Lỗi AI Detector HTTP (${res.status}): ${res.statusText}`);
            }
        } catch (err: any) {
            if (cameraSource !== "relay") {
                setDetectMessage(`Chưa kết nối được AI Detector HTTP (cổng 8000): ${err?.message || err}`);
            }
        } finally {
            isDetectingRef.current = false;
            setIsDetecting(false);
        }
    }

    useEffect(() => {
        if (!autoDetect || cameraSource === "off" || cameraSource === "relay") return;
        if (cameraSource === "webcam" && !localStream) return;
        if (cameraSource === "esp32" && !activeEsp32Url) return;
        if (detectorStatus.data?.status !== "online" || detectorStatus.data?.ai_engine !== "yolov5") return;

        const intervalMs = direction === "EXIT" ? 1500 : 1200;
        const initialDelayMs = direction === "EXIT" ? 1200 : 800;
        let active = true;
        let timerId = 0;
        const tick = async () => {
            if (!active) return;
            if (!isDetectingRef.current) {
                await triggerDetection("", { fast: true });
            }
            if (active) {
                timerId = window.setTimeout(tick, intervalMs);
            }
        };
        timerId = window.setTimeout(tick, initialDelayMs);
        return () => {
            active = false;
            window.clearTimeout(timerId);
        };
    }, [cameraSource, autoDetect, localStream, activeEsp32Url, camera?.id, direction, detectorStatus.data?.status, detectorStatus.data?.ai_engine]);

    const tapRfid = useMutation({
        mutationFn: async () => {
            const plateCandidate = realLatestPlate?.plate ?? latest?.plateNumber ?? undefined;
            return await api.devices.command.mutate({
                deviceId: "80000000-0000-0000-0000-000000000001",
                command: "rfid.read",
                payload: {
                    uid: rfidInput.trim().toUpperCase(),
                    direction,
                    gate: direction,
                    plate: plateCandidate,
                },
            });
        },
        onSuccess: async () => {
            await Promise.all([refresh(), liveState.refetch(), detections.refetch()]);
        },
    });

    const screenMessage =
        direction === "ENTRY"
            ? (liveState.data?.entryScreenMessage ?? "Lối vào, còn trống 4 slot")
            : (liveState.data?.exitScreenMessage ?? "Lối ra");

    return (
        <Panel title={title}>
            <Stack spacing={2}>
                {!gate ? (
                    <Alert severity="warning">Chưa cấu hình {direction === "ENTRY" ? "cổng vào" : "cổng ra"}.</Alert>
                ) : (
                    <>
                        <Stack direction="row" sx={{ alignItems: "center", justifyContent: "space-between", gap: 1 }}>
                            <Typography variant="subtitle2">{gate.name}</Typography>
                            <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
                                <Button
                                    size="small"
                                    variant="contained"
                                    color="success"
                                    startIcon={<LockOpenIcon />}
                                    onClick={async () => {
                                        await api.devices.command.mutate({
                                            deviceId: "80000000-0000-0000-0000-000000000001",
                                            command: "barrier.open",
                                            payload: { gate: direction, barrier: direction },
                                        });
                                        await refresh();
                                    }}
                                >
                                    Mở cổng
                                </Button>
                                <Button
                                    size="small"
                                    variant="outlined"
                                    startIcon={<LockIcon />}
                                    onClick={async () => {
                                        await api.devices.command.mutate({
                                            deviceId: "80000000-0000-0000-0000-000000000001",
                                            command: "barrier.close",
                                            payload: { gate: direction, barrier: direction },
                                        });
                                        await refresh();
                                    }}
                                >
                                    Đóng
                                </Button>
                                <Status value={gate.status} />
                            </Stack>
                        </Stack>

                        {/* Màn hình thông báo tại cổng theo đúng Logic nghiệp vụ */}
                        <Box
                            sx={{
                                p: 1.5,
                                bgcolor: "#0b2419",
                                border: "2px solid #2e5c44",
                                borderRadius: 1.5,
                                color: "#69f0ae",
                            }}
                        >
                            <Stack direction="row" spacing={1} sx={{ alignItems: "center", mb: 0.5 }}>
                                <TvIcon fontSize="small" sx={{ color: "#69f0ae" }} />
                                <Typography variant="caption" sx={{ color: "#a5d6a7", fontWeight: 700 }}>
                                    MÀN HÌNH HIỂN THỊ TẠI {direction === "ENTRY" ? "CỔNG VÀO" : "CỔNG RA"}
                                </Typography>
                            </Stack>
                            <Typography
                                variant="subtitle1"
                                sx={{
                                    fontFamily: "'Courier New', Courier, monospace",
                                    fontWeight: 700,
                                    color: "#69f0ae",
                                }}
                            >
                                {screenMessage}
                            </Typography>
                        </Box>

                        {choices.length > 1 && (
                            <TextField
                                select
                                size="small"
                                label="Chọn cổng"
                                value={gate.id}
                                onChange={(e) => {
                                    setGateChoice(e.target.value);
                                    setCameraChoice("");
                                }}
                            >
                                {choices.map((g) => (
                                    <MenuItem key={g.id} value={g.id}>
                                        {g.name}
                                    </MenuItem>
                                ))}
                            </TextField>
                        )}

                        {(cameras.data?.length ?? 0) > 1 && camera && (
                            <TextField
                                select
                                size="small"
                                label="Chọn camera"
                                value={camera.id}
                                onChange={(e) => setCameraChoice(e.target.value)}
                            >
                                {cameras.data!.map((c) => (
                                    <MenuItem key={c.id} value={c.id}>
                                        {c.name}
                                    </MenuItem>
                                ))}
                            </TextField>
                        )}

                        <Box sx={{ display: "flex", flexDirection: "column", gap: 1 }}>
                            <Typography variant="caption" sx={{ fontWeight: 600, color: "text.secondary" }}>
                                NGUỒN CAMERA
                            </Typography>
                            <ToggleButtonGroup
                                size="small"
                                color="primary"
                                exclusive
                                value={cameraSource}
                                onChange={(_, next) => {
                                    if (!next) return;
                                    setCameraSource(next);
                                    if (next === "esp32") setAutoDetect(true);
                                }}
                                sx={{ width: "100%" }}
                            >
                                <ToggleButton value="relay" sx={{ flex: 1, textTransform: "none", py: 0.75 }}>
                                    <RelayIcon fontSize="small" sx={{ mr: 0.5 }} /> Rust Relay
                                </ToggleButton>
                                <ToggleButton value="webcam" sx={{ flex: 1, textTransform: "none", py: 0.75 }}>
                                    <VideocamIcon fontSize="small" sx={{ mr: 0.5 }} /> Camera máy
                                </ToggleButton>
                                <ToggleButton value="esp32" sx={{ flex: 1, textTransform: "none", py: 0.75 }}>
                                    <CameraIcon fontSize="small" sx={{ mr: 0.5 }} /> ESP32-CAM
                                </ToggleButton>
                                <ToggleButton value="off" sx={{ flex: 1, textTransform: "none", py: 0.75 }}>
                                    <VideocamOffIcon fontSize="small" sx={{ mr: 0.5 }} /> Tắt
                                </ToggleButton>
                            </ToggleButtonGroup>
                        </Box>

                        {cameraSource === "esp32" && (
                            <Stack spacing={1.25}>
                                <Stack direction="row" spacing={1}>
                                    <TextField
                                        fullWidth
                                        size="small"
                                        label={`Đường dẫn ESP32-CAM (${direction === "EXIT" ? "Cổng ra" : "Cổng vào"})`}
                                        value={esp32Url}
                                        onChange={(e) => setEsp32Url(e.target.value)}
                                        onKeyDown={(e) => {
                                            if (e.key === "Enter") {
                                                e.preventDefault();
                                                applyEsp32Url(esp32Url);
                                            }
                                        }}
                                        helperText={`Mặc định ${direction === "EXIT" ? "Cổng ra: 192.168.1.51" : "Cổng vào: 192.168.1.50"} — Hỗ trợ chỉ nhập IP hoặc :81/stream`}
                                    />
                                    <Button
                                        variant="outlined"
                                        size="small"
                                        startIcon={<SyncIcon />}
                                        onClick={() => applyEsp32Url(esp32Url)}
                                        sx={{ whiteSpace: "nowrap", height: 40 }}
                                    >
                                        Kết nối
                                    </Button>
                                </Stack>

                                <Stack direction={{ xs: "column", sm: "row" }} spacing={1}>
                                    <TextField
                                        select
                                        fullWidth
                                        size="small"
                                        label="Độ phân giải (Resolution)"
                                        value={esp32Res}
                                        disabled={isApplyingCamConfig}
                                        onChange={(e) => void applyEsp32CameraConfig({ res: e.target.value })}
                                    >
                                        {ESP32_RESOLUTIONS.map((item) => (
                                            <MenuItem key={item.res} value={item.res}>
                                                {item.label}
                                            </MenuItem>
                                        ))}
                                    </TextField>
                                    <TextField
                                        select
                                        fullWidth
                                        size="small"
                                        label="Độ nén JPEG (Quality)"
                                        value={esp32Quality}
                                        disabled={isApplyingCamConfig}
                                        onChange={(e) =>
                                            void applyEsp32CameraConfig({ quality: Number(e.target.value) })
                                        }
                                    >
                                        {ESP32_QUALITIES.map((item) => (
                                            <MenuItem key={item.quality} value={item.quality}>
                                                {item.label}
                                            </MenuItem>
                                        ))}
                                    </TextField>
                                </Stack>

                                <Stack direction="row" spacing={1} sx={{ flexWrap: "wrap", gap: 0.75 }}>
                                    <Button
                                        size="small"
                                        variant={esp32VFlip ? "contained" : "outlined"}
                                        startIcon={<FlipIcon />}
                                        disabled={isApplyingCamConfig}
                                        onClick={() => void applyEsp32CameraConfig({ vflip: !esp32VFlip })}
                                        sx={{ textTransform: "none" }}
                                    >
                                        Lật dọc (V-Flip)
                                    </Button>
                                    <Button
                                        size="small"
                                        variant={esp32HMirror ? "contained" : "outlined"}
                                        startIcon={<FlipIcon sx={{ transform: "rotate(90deg)" }} />}
                                        disabled={isApplyingCamConfig}
                                        onClick={() => void applyEsp32CameraConfig({ hmirror: !esp32HMirror })}
                                        sx={{ textTransform: "none" }}
                                    >
                                        Lật ngang (H-Mirror)
                                    </Button>
                                    <Button
                                        size="small"
                                        variant={esp32Flash ? "contained" : "outlined"}
                                        color={esp32Flash ? "warning" : "primary"}
                                        startIcon={<FlashIcon />}
                                        disabled={isApplyingCamConfig}
                                        onClick={() => void applyEsp32CameraConfig({ flash: !esp32Flash })}
                                        sx={{ textTransform: "none" }}
                                    >
                                        Đèn Flash
                                    </Button>
                                    {getEsp32WebOrigin(activeEsp32Url || esp32Url) && (
                                        <Button
                                            size="small"
                                            variant="outlined"
                                            component="a"
                                            href={getEsp32WebOrigin(activeEsp32Url || esp32Url) ?? undefined}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            startIcon={<OpenInNewIcon />}
                                            sx={{ textTransform: "none" }}
                                        >
                                            Web Camera
                                        </Button>
                                    )}
                                </Stack>
                            </Stack>
                        )}
                    </>
                )}

                <CameraPreview
                    ref={previewRef}
                    key={`${camera?.id ?? direction}-${cameraSource}`}
                    cameraId={camera?.id ?? defaultCameraId}
                    streamUrl={cameraSource === "relay" ? relayStreamUrl : null}
                    stream={cameraSource === "webcam" ? localStream : null}
                    mjpegUrl={cameraSource === "esp32" ? activeEsp32Url : null}
                    detections={mergedDetections}
                    liveDetection={liveDetection}
                    message={
                        !gate
                            ? "Chưa cấu hình cổng"
                            : cameraSource === "relay"
                              ? stream.isPending
                                  ? "Đang tải cấu hình Rust Camera Relay…"
                                  : relayStreamUrl
                                    ? "Đang kết nối WebSocket tới Rust Camera Relay…"
                                    : "Chưa cấu hình CAMERA_RELAY_URL (hoặc có thể chọn tab Camera máy / ESP32-CAM)"
                              : cameraSource === "webcam" && !localStream
                                ? "Đang yêu cầu quyền mở webcam máy tính…"
                                : cameraSource === "esp32"
                                  ? "Đang tải luồng ảnh từ ESP32-CAM…"
                                  : "Camera đang tạm dừng hiển thị"
                    }
                />

                <Stack
                    direction="row"
                    sx={{ alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 1 }}
                >
                    <Stack direction="row" spacing={1} sx={{ alignItems: "center", flexWrap: "wrap" }}>
                        <Chip
                            size="small"
                            variant="outlined"
                            color={
                                cameraSource === "relay"
                                    ? "success"
                                    : detectorStatus.data?.status === "online" &&
                                        detectorStatus.data?.ai_engine === "yolov5"
                                      ? "success"
                                      : detectorStatus.data?.status === "online"
                                        ? "warning"
                                        : "default"
                            }
                            label={
                                cameraSource === "relay"
                                    ? "🟢 AI Detector WS & Rust Relay"
                                    : detectorStatus.data?.status === "online" &&
                                        detectorStatus.data?.ai_engine === "yolov5"
                                      ? (() => {
                                            const cid = camera?.id || defaultCameraId;
                                            const fpsVal = detectorStatus.data?.cameras?.[cid]?.fps;
                                            return cameraSource === "esp32" && typeof fpsVal === "number" && fpsVal > 0
                                                ? `🟢 AI Detector: Sẵn sàng • ${fpsVal.toFixed(1)} FPS`
                                                : "🟢 AI Detector: Sẵn sàng";
                                        })()
                                      : detectorStatus.data?.status === "online"
                                        ? "🟡 AI: Đang nạp mô hình..."
                                        : "⚪ AI Detector HTTP: Chưa bật"
                            }
                        />
                        {cameraSource !== "off" && cameraSource !== "relay" && (
                            <FormControlLabel
                                control={
                                    <Switch
                                        size="small"
                                        checked={autoDetect}
                                        onChange={(e) => setAutoDetect(e.target.checked)}
                                    />
                                }
                                label={<Typography variant="caption">Tự động AI</Typography>}
                            />
                        )}
                    </Stack>

                    {cameraSource !== "off" && (
                        <Button
                            variant="contained"
                            size="small"
                            color="primary"
                            startIcon={<ScanIcon />}
                            disabled={(cameraSource === "webcam" && !localStream) || isDetecting}
                            onClick={() => void triggerDetection(undefined, { fast: false })}
                        >
                            {isDetecting ? "Đang quét…" : "Quét ngay"}
                        </Button>
                    )}
                </Stack>

                {detectMessage && (
                    <Alert
                        severity={
                            detectMessage.startsWith("🎯") || detectMessage.startsWith("✔")
                                ? "success"
                                : detectMessage.startsWith("⚠")
                                  ? "warning"
                                  : "info"
                        }
                        onClose={() => setDetectMessage(null)}
                        sx={{ py: 0.5 }}
                    >
                        {detectMessage}
                    </Alert>
                )}

                <Box sx={{ p: 1.5, bgcolor: "action.hover", borderRadius: 1 }}>
                    <Typography variant="body2" sx={{ fontWeight: 600 }}>
                        Biển số gần nhất:{" "}
                        <span style={{ color: "#00e676", fontSize: "1.05rem" }}>
                            {realLatestPlate?.plate ?? latest?.plateNumber ?? "Chưa có nhận diện"}
                        </span>
                    </Typography>
                    {(realLatestPlate || latest) && (
                        <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.5 }}>
                            Thời gian: {realLatestPlate ? realLatestPlate.time : dateTime(latest!.capturedAt)}
                            {" | Độ tin cậy: "}
                            {realLatestPlate
                                ? `${Math.round(realLatestPlate.confidence * 100)}%`
                                : latest?.confidence != null
                                  ? `${(Number(latest.confidence) * 100).toLocaleString("vi-VN")}%`
                                  : "Chưa xác định"}
                        </Typography>
                    )}
                </Box>

                {/* Quẹt thẻ RFID trực tiếp tại cổng */}
                {gate && (
                    <Stack direction={{ xs: "column", sm: "row" }} spacing={1}>
                        <TextField
                            size="small"
                            fullWidth
                            label={`Quẹt thẻ RFID tại ${direction === "ENTRY" ? "cổng vào" : "cổng ra"}`}
                            placeholder="Nhập mã thẻ RFID (VD: CARD-001)"
                            value={rfidInput}
                            onChange={(e) => setRfidInput(e.target.value)}
                        />
                        <Button
                            variant="contained"
                            startIcon={<CreditCardIcon />}
                            disabled={!rfidInput.trim() || tapRfid.isPending}
                            onClick={() => tapRfid.mutate()}
                            sx={{ whiteSpace: "nowrap" }}
                        >
                            Quẹt thẻ
                        </Button>
                    </Stack>
                )}

                {tapRfid.data && (
                    <Alert
                        severity={tapRfid.data.status === "COMPLETED" ? "success" : "error"}
                        onClose={() => tapRfid.reset()}
                    >
                        {tapRfid.data.message}
                    </Alert>
                )}

                {rfidStatus && (
                    <Alert severity={rfidStatus.accepted ? "success" : "error"} sx={{ mt: 1 }}>
                        <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                            {rfidStatus.member ? "[ĐÃ ĐĂNG KÝ]" : "[CHƯA ĐĂNG KÝ]"}{" "}
                            {rfidStatus.direction === "ENTRY" ? "CỔNG VÀO" : "CỔNG RA"} — Thẻ: {rfidStatus.uid}
                        </Typography>
                        <Typography variant="body2" sx={{ mt: 0.5 }}>
                            <strong>Thông báo màn hình:</strong> {rfidStatus.message}
                        </Typography>
                        {rfidStatus.plate && (
                            <Typography variant="caption" sx={{ display: "block", mt: 0.25 }}>
                                Biển số: {rfidStatus.plate} | Thời gian: {dateTime(rfidStatus.occurredAt)}
                            </Typography>
                        )}
                    </Alert>
                )}
            </Stack>
        </Panel>
    );
}
