import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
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

    // Chế độ nguồn camera: "relay" (Rust Camera Relay WS) | "webcam" (Camera máy) | "esp32" (ESP32-CAM HTTP) | "off"
    const [cameraSource, setCameraSource] = useState<"relay" | "webcam" | "esp32" | "off">("webcam");
    const [hasAutoSelectedRelay, setHasAutoSelectedRelay] = useState(false);
    const [esp32Url, setEsp32Url] = useState("http://192.168.1.50:81/stream");
    const [activeEsp32Url, setActiveEsp32Url] = useState("http://192.168.1.50:81/stream");
    const [localStream, setLocalStream] = useState<MediaStream | null>(null);
    const [autoDetect, setAutoDetect] = useState(direction === "ENTRY");
    const [isDetecting, setIsDetecting] = useState(false);
    const isDetectingRef = useRef(false);
    const [detectMessage, setDetectMessage] = useState<string | null>(null);

    // Dữ liệu realtime từ WebSocket tRPC (main) & AI Detector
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

    // Lắng nghe các biển số nhận diện từ server
    const detections = useQuery({
        queryKey: ["gate-preview-detections", gate?.id],
        queryFn: () => api.gates.detections.query({ gateId: gate!.id, page: 1 }),
        enabled: !!gate,
        refetchInterval: 2000,
    });

    // Subscribes tới tRPC WebSocket (preview + rfidStatus từ nhánh main)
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

    // Kiểm tra trạng thái AI detector service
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
        refetchInterval: 3000,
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

    // Hàm gửi snapshot từ Relay, Webcam hoặc ESP32-CAM lên AI Detector để nhận diện biển số
    async function triggerDetection(snapshotBase64?: string | null) {
        if (isDetectingRef.current) return;
        const snap = snapshotBase64 || previewRef.current?.captureSnapshot() || "";
        if ((cameraSource === "webcam" || cameraSource === "relay") && !snap) {
            if (snapshotBase64 === undefined) {
                setDetectMessage("Chưa nhận được khung hình từ camera. Hãy đảm bảo webcam đang hoạt động.");
            }
            return;
        }
        if (cameraSource === "off") return;

        const defaultCameraId =
            direction === "EXIT"
                ? "40000000-0000-0000-0000-000000000002"
                : "40000000-0000-0000-0000-000000000001";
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

        let active = true;
        let timerId = 0;
        const tick = async () => {
            if (!active) return;
            if (!isDetectingRef.current) {
                await triggerDetection("");
            }
            if (active) {
                timerId = window.setTimeout(tick, 1500);
            }
        };
        timerId = window.setTimeout(tick, 1000);
        return () => {
            active = false;
            window.clearTimeout(timerId);
        };
    }, [cameraSource, autoDetect, localStream, activeEsp32Url, camera?.id, detectorStatus.data?.status, detectorStatus.data?.ai_engine]);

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

                        {/* Chọn nguồn Camera: Rust Camera Relay vs Webcam vs ESP32-CAM */}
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

                {/* Thanh điều khiển Nhận diện Biển số (AI) */}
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
                                      ? "🟢 AI Detector: Sẵn sàng"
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

                {/* Thẻ trạng thái quẹt thẻ RFID realtime (từ nhánh main) */}
                {rfidStatus && (
                    <Alert severity={rfidStatus.accepted ? "success" : "error"} sx={{ mt: 1 }}>
                        <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                            {rfidStatus.member ? "[THÀNH VIÊN]" : "[KHÁCH VÃNG LAI]"}{" "}
                            {rfidStatus.direction === "ENTRY" ? "VÀO BÃI" : "RA BÃI"} — Thẻ: {rfidStatus.uid}
                        </Typography>
                        {rfidStatus.direction === "EXIT" ? (
                            <Stack spacing={0.25} sx={{ mt: 0.5 }}>
                                <Typography variant="body2">
                                    Biển số lúc vào: <strong>{rfidStatus.entryPlate ?? "—"}</strong>
                                </Typography>
                                <Typography variant="body2">
                                    Biển số lúc ra: <strong>{rfidStatus.plate ?? "Không nhận diện được"}</strong>
                                </Typography>
                                {rfidStatus.feeVnd !== null && (
                                    <Typography variant="body2" color="primary" sx={{ fontWeight: 700 }}>
                                        Phí gửi xe: {rfidStatus.feeVnd.toLocaleString("vi-VN")} VND
                                        {rfidStatus.durationMinutes != null ? ` (${rfidStatus.durationMinutes} phút)` : ""}
                                    </Typography>
                                )}
                            </Stack>
                        ) : (
                            <Stack spacing={0.25} sx={{ mt: 0.5 }}>
                                <Typography variant="body2">
                                    Biển số nhận diện: <strong>{rfidStatus.plate ?? "Không nhận diện được"}</strong>
                                </Typography>
                                {rfidStatus.member && rfidStatus.entryPlate && (
                                    <Typography variant="body2">
                                        Biển số đăng ký thẻ: <strong>{rfidStatus.entryPlate}</strong>
                                    </Typography>
                                )}
                            </Stack>
                        )}
                        <Typography variant="caption" sx={{ display: "block", mt: 0.5 }}>
                            {rfidStatus.message} ({dateTime(rfidStatus.occurredAt)})
                        </Typography>
                    </Alert>
                )}
            </Stack>
        </Panel>
    );
}
