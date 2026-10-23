import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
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
} from "@mui/icons-material";
import { api, refresh } from "../../services/api";
import { Panel, Status } from "../../shared/ui";
import { dateTime } from "../../shared/format";
import { CameraPreview, type CameraPreviewHandle, type LivePlateDetection } from "./CameraPreview";

type Gate = { id: string; name: string; type: "ENTRY" | "EXIT" | "BOTH"; status: string; isActive: boolean };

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

    const [gateChoice, setGateChoice] = useState("");
    const [cameraChoice, setCameraChoice] = useState("");

    // Chế độ nguồn camera: "webcam" | "esp32" | "off"
    const [cameraSource, setCameraSource] = useState<"webcam" | "esp32" | "off">("webcam");
    const [esp32Url, setEsp32Url] = useState("http://192.168.1.50:81/stream");
    const [activeEsp32Url, setActiveEsp32Url] = useState("http://192.168.1.50:81/stream");
    const [localStream, setLocalStream] = useState<MediaStream | null>(null);
    const [autoDetect, setAutoDetect] = useState(true);
    const [isDetecting, setIsDetecting] = useState(false);
    const [detectMessage, setDetectMessage] = useState<string | null>(null);

    // Lưu trữ kết quả AI nhận diện thực tế
    const [liveDetection, setLiveDetection] = useState<LivePlateDetection | null>(null);
    const [realLatestPlate, setRealLatestPlate] = useState<{
        plate: string;
        confidence: number;
        time: string;
    } | null>(null);

    const choices = gates.filter((g) => g.type === direction || g.type === "BOTH");
    const gate = choices.find((g) => g.id === gateChoice) ?? choices[0];

    const cameras = useQuery({
        queryKey: ["gate-cameras", gate?.id],
        queryFn: () => api.gates.cameras.query({ gateId: gate!.id }),
        enabled: !!gate,
    });
    const camera =
        cameras.data?.find((c) => c.id === cameraChoice && c.isActive) ?? cameras.data?.find((c) => c.isActive);

    // Lắng nghe các biển số nhận diện từ server
    const detections = useQuery({
        queryKey: ["gate-preview-detections", gate?.id],
        queryFn: () => api.gates.detections.query({ gateId: gate!.id, page: 1 }),
        enabled: !!gate,
        refetchInterval: 1000,
    });
    const latest = detections.data?.items.find((d) => d.cameraId === camera?.id);

    // Kiểm tra trạng thái AI detector service
    const detectorStatus = useQuery({
        queryKey: ["detector-status"],
        queryFn: async () => {
            try {
                const res = await fetch("/detector/status");
                if (res.ok) return await res.json();
            } catch {
                /* Detector server not running */
            }
            return { status: "offline" };
        },
        refetchInterval: 2000,
    });

    // Quản lý bật/tắt Webcam của máy tính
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

    // Cập nhật cấu hình ESP32-CAM URL khi người dùng nhập
    const applyEsp32Url = (rawUrl: string) => {
        const normalized = normalizeEsp32InputUrl(rawUrl);
        setActiveEsp32Url(normalized);
        const targetCameraId = camera?.id || "40000000-0000-0000-0000-000000000001";
        // Giải phóng kết nối ngầm nếu có để trình duyệt không bị tranh chấp cổng 81 với ESP32-CAM
        fetch("/detector/switch", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ stream: "", camera_id: targetCameraId }),
        }).catch(() => {});
    };

    useEffect(() => {
        if (cameraSource === "esp32") {
            const timer = setTimeout(() => {
                applyEsp32Url(esp32Url);
            }, 350);
            return () => clearTimeout(timer);
        }
    }, [cameraSource, esp32Url, camera?.id]);

    // Hàm gửi snapshot từ Webcam hoặc ESP32-CAM lên AI Detector để nhận diện biển số
    async function triggerDetection(snapshotBase64?: string | null) {
        const snap = snapshotBase64 || previewRef.current?.captureSnapshot() || "";
        if (cameraSource === "webcam" && !snap) return;
        if (cameraSource === "off") return;

        const targetCameraId = camera?.id || "40000000-0000-0000-0000-000000000001";
        setIsDetecting(true);
        try {
            const res = await fetch("/detector/detect", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    image: snap,
                    stream_url: cameraSource === "esp32" ? activeEsp32Url : "",
                    camera_id: targetCameraId,
                    ingest: true,
                }),
            });
            if (res.ok) {
                const data = await res.json();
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
                    void detections.refetch();

                    // Giữ khung nhận diện 5 giây
                    setTimeout(() => {
                        setLiveDetection((prev) => (prev?.plate === top.plate ? null : prev));
                    }, 5000);
                } else {
                    setLiveDetection(null);
                }
            }
        } catch {
            setDetectMessage("Chưa kết nối được AI Detector (cổng 8000)");
        } finally {
            setIsDetecting(false);
        }
    }

    // Tự động nhận diện mỗi 1.2 giây cho CẢ Camera máy VÀ ESP32-CAM!
    useEffect(() => {
        if (!autoDetect || cameraSource === "off") return;
        if (cameraSource === "webcam" && !localStream) return;
        if (cameraSource === "esp32" && !activeEsp32Url) return;

        const interval = setInterval(() => {
            void triggerDetection();
        }, 1200);
        return () => clearInterval(interval);
    }, [cameraSource, autoDetect, localStream, activeEsp32Url, camera?.id]);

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
                                            payload: { gate: direction },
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
                                            payload: { gate: direction },
                                        });
                                        await refresh();
                                    }}
                                >
                                    Đóng
                                </Button>
                                <Status value={gate.status} />
                            </Stack>
                        </Stack>

                        {/* Chọn cổng */}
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

                        {/* Chọn nguồn Camera: Webcam vs ESP32-CAM */}
                        <Box sx={{ display: "flex", flexDirection: "column", gap: 1 }}>
                            <Typography variant="caption" sx={{ fontWeight: 600, color: "text.secondary" }}>
                                NGUỒN CAMERA
                            </Typography>
                            <ToggleButtonGroup
                                size="small"
                                color="primary"
                                exclusive
                                value={cameraSource}
                                onChange={(_, next) => next && setCameraSource(next)}
                                sx={{ width: "100%" }}
                            >
                                <ToggleButton value="webcam" sx={{ flex: 1, textTransform: "none", py: 0.75 }}>
                                    <VideocamIcon fontSize="small" sx={{ mr: 0.5 }} /> Camera máy
                                </ToggleButton>
                                <ToggleButton value="esp32" sx={{ flex: 1, textTransform: "none", py: 0.75 }}>
                                    <CameraIcon fontSize="small" sx={{ mr: 0.5 }} /> ESP32-CAM
                                </ToggleButton>
                                <ToggleButton value="off" sx={{ flex: 1, textTransform: "none", py: 0.75 }}>
                                    <VideocamOffIcon fontSize="small" sx={{ mr: 0.5 }} /> Tắt Camera
                                </ToggleButton>
                            </ToggleButtonGroup>
                        </Box>

                        {/* Cấu hình URL khi chọn ESP32-CAM */}
                        {cameraSource === "esp32" && (
                            <Stack direction="row" spacing={1}>
                                <TextField
                                    fullWidth
                                    size="small"
                                    label="Đường dẫn Stream ESP32-CAM (MJPEG)"
                                    value={esp32Url}
                                    onChange={(e) => setEsp32Url(e.target.value)}
                                    helperText="Ví dụ: http://192.168.1.50:81/stream (hoặc chỉ nhập IP 192.168.1.50)"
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
                        )}
                    </>
                )}

                {/* Khung hiển thị Video Camera */}
                <CameraPreview
                    ref={previewRef}
                    key={`${camera?.id ?? direction}-${cameraSource}`}
                    cameraId={camera?.id ?? "40000000-0000-0000-0000-000000000001"}
                    stream={cameraSource === "webcam" ? localStream : null}
                    mjpegUrl={cameraSource === "esp32" ? activeEsp32Url : null}
                    detections={detections.data?.items ?? []}
                    liveDetection={liveDetection}
                    message={
                        !gate
                            ? "Chưa cấu hình cổng"
                            : cameraSource === "webcam" && !localStream
                              ? "Đang yêu cầu quyền mở webcam máy tính…"
                              : cameraSource === "esp32"
                                ? "Đang tải luồng ảnh từ ESP32-CAM…"
                                : "Camera đang tạm dừng hiển thị"
                    }
                />

                {/* Thanh điều khiển Nhận diện Biển số (AI) - Hoạt động cho cả Camera máy VÀ ESP32-CAM */}
                <Stack
                    direction="row"
                    sx={{ alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 1 }}
                >
                    <Stack direction="row" spacing={1} sx={{ alignItems: "center", flexWrap: "wrap" }}>
                        <Chip
                            size="small"
                            variant="outlined"
                            color={detectorStatus.data?.status === "online" ? "success" : "default"}
                            label={
                                detectorStatus.data?.status === "online"
                                    ? "🟢 AI Detector: Hoạt động"
                                    : "⚪ AI Detector: Chưa bật"
                            }
                        />
                        {cameraSource !== "off" && (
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
                            onClick={() => void triggerDetection()}
                        >
                            {isDetecting ? "Đang quét…" : "Quét ngay"}
                        </Button>
                    )}
                </Stack>

                {detectMessage && (
                    <Alert
                        severity={detectMessage.startsWith("🎯") ? "success" : "info"}
                        onClose={() => setDetectMessage(null)}
                        sx={{ py: 0.5 }}
                    >
                        {detectMessage}
                    </Alert>
                )}

                {/* Thông tin biển số nhận diện gần nhất */}
                <Box sx={{ p: 1.5, bgcolor: "action.hover", borderRadius: 1 }}>
                    <Typography variant="body2" sx={{ fontWeight: 600 }}>
                        Biển số nhận diện gần nhất:{" "}
                        <span style={{ color: "#00e676", fontSize: "1.05rem" }}>
                            {realLatestPlate?.plate ?? latest?.plateNumber ?? "Chưa có nhận diện"}
                        </span>
                    </Typography>
                    {(realLatestPlate || latest) && (
                        <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.5 }}>
                            Thời gian: {realLatestPlate ? realLatestPlate.time : dateTime(latest!.capturedAt)}
                            {" | Độ chính xác: "}
                            {realLatestPlate
                                ? `${Math.round(realLatestPlate.confidence * 100)}%`
                                : latest?.confidence
                                  ? `${Math.round(Number(latest.confidence) * 100)}%`
                                  : "Chưa xác định"}
                        </Typography>
                    )}
                </Box>
            </Stack>
        </Panel>
    );
}
