import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Box, Chip, Grid, MenuItem, Stack, TextField, Typography } from "@mui/material";
import { api, realtimeApi, refresh } from "../../services/api";
import { Panel, QueryState, Status } from "../../shared/ui";
import { dateTime } from "../../shared/format";
import { CameraPreview } from "./CameraPreview";
import { PlateCrop } from "./PlateCrop";

type Gate = { id: string; name: string; type: "ENTRY" | "EXIT" | "BOTH"; status: string; isActive: boolean };
export function GateCameraPanel({
    title,
    direction,
    gates,
}: {
    title?: string;
    direction: "ENTRY" | "EXIT";
    gates: Gate[];
}) {
    const [gateChoice, setGateChoice] = useState("");
    const [cameraChoice, setCameraChoice] = useState("");
    const choices = gates.filter((g) => g.type === direction || g.type === "BOTH");
    const gate = choices.find((g) => g.id === gateChoice) ?? choices[0];
    const workflow = useQuery({
        queryKey: ["gate-workflow", gate?.id, direction],
        queryFn: () => api.gates.workflow.query({ gateId: gate!.id, direction }),
        enabled: !!gate,
        refetchInterval: 1000,
        staleTime: 0,
    });
    const cameras = useQuery({
        queryKey: ["gate-cameras", gate?.id],
        queryFn: () => api.gates.cameras.query({ gateId: gate!.id }),
        enabled: !!gate,
    });
    const camera =
        cameras.data?.find((c) => c.id === cameraChoice && c.isActive) ?? cameras.data?.find((c) => c.isActive);
    const stream = useQuery({
        queryKey: ["camera-access", camera?.id],
        queryFn: () => api.gates.stream.query({ cameraId: camera!.id }),
        enabled: !!camera,
    });
    const cameraId = camera?.id;
    const [preview, setPreview] = useState<{
        cameraId: string;
        capturedAt: string;
        plateNumber: string | null;
        confidence: number;
        boundingBox: unknown;
    } | null>(null);
    const [now, setNow] = useState(() => Date.now());
    const [previewError, setPreviewError] = useState(false);
    const [rfidStatus, setRfidStatus] = useState<{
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
        snapshotUrl?: string | null;
        boundingBox?: unknown;
        entrySnapshotUrl?: string | null;
        entryBoundingBox?: unknown;
    } | null>(null);
    useEffect(() => {
        if (!cameraId) return;
        const subscription = realtimeApi.gates.preview.subscribe(undefined, {
            onData: (event) => {
                if (event.cameraId === cameraId) {
                    setPreview(event);
                    setNow(Date.now());
                    setPreviewError(false);
                }
            },
            onError: () => setPreviewError(true),
        });
        return () => {
            subscription.unsubscribe();
            setPreview(null);
            setPreviewError(false);
        };
    }, [cameraId]);

    useEffect(() => {
        if (!gate?.id) return;
        const subscription = realtimeApi.gates.rfidStatus.subscribe(
            { gateId: gate.id },
            {
                onData: (event) => {
                    if (event.direction !== direction) return;
                    setRfidStatus(event);
                    void refresh();
                },
                onError: () => setRfidStatus(null),
            },
        );
        return () => {
            subscription.unsubscribe();
            setRfidStatus(null);
        };
    }, [gate?.id, direction]);

    useEffect(() => {
        const timer = window.setInterval(() => setNow(Date.now()), 500);
        return () => window.clearInterval(timer);
    }, []);

    const previewAge = preview ? now - Date.parse(preview.capturedAt) : Number.POSITIVE_INFINITY;
    const latest =
        preview?.cameraId === cameraId && Number.isFinite(previewAge) && previewAge >= -1000 && previewAge < 3000
            ? preview
            : null;
    return (
        <Panel>
            <Stack spacing={2}>
                {!gate ? (
                    <Alert severity="warning">Chưa cấu hình {direction === "ENTRY" ? "cổng vào" : "cổng ra"}.</Alert>
                ) : (
                    <>
                        <Stack direction="row" sx={{ alignItems: "center", justifyContent: "space-between", gap: 1 }}>
                            <Typography variant="subtitle2">{title ? `${title} (${gate.name})` : gate.name}</Typography>
                            <Status value={gate.status} />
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
                        {(cameras.data?.filter((c) => c.isActive).length ?? 0) > 1 && (
                            <TextField
                                select
                                size="small"
                                label="Chọn camera"
                                value={camera?.id ?? ""}
                                onChange={(e) => setCameraChoice(e.target.value)}
                            >
                                {cameras.data
                                    ?.filter((c) => c.isActive)
                                    .map((c) => (
                                        <MenuItem key={c.id} value={c.id}>
                                            {c.name}
                                        </MenuItem>
                                    ))}
                            </TextField>
                        )}
                        <QueryState pending={cameras.isPending} error={cameras.error} retry={cameras.refetch} />
                    </>
                )}
                {gate && <QueryState pending={workflow.isPending} error={workflow.error} retry={workflow.refetch} />}
                {workflow.data && (
                    <Alert
                        severity={
                            workflow.data.phase === "ERROR"
                                ? "error"
                                : workflow.data.phase === "SUCCESS"
                                  ? "success"
                                  : workflow.data.full && direction === "ENTRY"
                                    ? "warning"
                                    : "info"
                        }
                        role="status"
                        aria-live="polite"
                    >
                        <Stack spacing={0.5}>
                            <Typography variant="body2">{workflow.data.message}</Typography>
                            {workflow.data.plate && (
                                <Typography variant="body2">
                                    Biển số: <strong>{workflow.data.plate}</strong> — {workflow.data.member ? "Xe đã đăng ký" : "Vé lượt"}
                                </Typography>
                            )}
                            {workflow.data.phase === "PROCESSING" && (
                                <Typography variant="caption">Đang xác minh và chờ thiết bị phản hồi…</Typography>
                            )}
                            {direction === "ENTRY" && workflow.data.phase !== "IDLE" && (
                                <Typography variant="caption">Còn trống {workflow.data.freeSlots} slot</Typography>
                            )}
                        </Stack>
                    </Alert>
                )}
                <CameraPreview
                    key={camera?.id ?? direction}
                    cameraId={camera?.id ?? ""}
                    streamUrl={stream.data?.access?.streamUrl ?? null}
                    detections={latest ? [latest] : []}
                    message={
                        !gate
                            ? "Chưa cấu hình cổng"
                            : cameras.isPending
                              ? "Đang tải camera…"
                              : !camera
                                ? "Chưa cấu hình camera cho cổng này"
                                : stream.isPending
                                  ? "Đang kiểm tra luồng video…"
                                  : "Chưa kết nối luồng video camera"
                    }
                />
                {rfidStatus && now - Date.parse(rfidStatus.occurredAt) < 15_000 && (
                    <Alert severity={rfidStatus.accepted ? "success" : "error"} sx={{ mt: 1 }}>
                        <Stack spacing={1}>
                            <Stack
                                direction="row"
                                spacing={1}
                                sx={{ alignItems: "center", flexWrap: "wrap", gap: 0.5 }}
                            >
                                <Chip
                                    size="small"
                                    label={rfidStatus.direction === "ENTRY" ? "CỔNG VÀO" : "CỔNG RA"}
                                    color={rfidStatus.direction === "ENTRY" ? "primary" : "secondary"}
                                />
                                <Chip
                                    size="small"
                                    label={rfidStatus.member ? "THÀNH VIÊN" : "KHÁCH VÃNG LAI"}
                                    color={rfidStatus.member ? "success" : "default"}
                                    variant="outlined"
                                />
                                <Chip
                                    size="small"
                                    label={rfidStatus.accepted ? "ĐÃ XÁC NHẬN" : "TỪ CHỐI"}
                                    color={rfidStatus.accepted ? "success" : "error"}
                                />
                            </Stack>

                            <Typography variant="body2">
                                Thẻ RFID: <strong>{rfidStatus.uid || "Không yêu cầu (vé lượt ra bằng biển số)"}</strong>
                            </Typography>

                            {rfidStatus.direction === "EXIT" ? (
                                <Box
                                    sx={{
                                        p: 1,
                                        bgcolor: "background.paper",
                                        borderRadius: 1,
                                        border: 1,
                                        borderColor: "divider",
                                    }}
                                >
                                    <Typography variant="caption" color="textSecondary">
                                        ĐỐI CHIẾU BIỂN SỐ LÚC RA & VÀO:
                                    </Typography>
                                    <Grid container spacing={1} sx={{ mt: 0.5, alignItems: "center" }}>
                                        <Grid size={{ xs: 5 }}>
                                            <Typography variant="caption" color="textSecondary">
                                                Lúc vào (Entry)
                                            </Typography>
                                            <Typography variant="body2" color="primary.main">
                                                {rfidStatus.entryPlate ?? "Chưa ghi nhận"}
                                            </Typography>
                                        </Grid>
                                        <Grid size={{ xs: 2 }} sx={{ textAlign: "center" }}>
                                            {rfidStatus.entryPlate &&
                                            rfidStatus.plate &&
                                            rfidStatus.entryPlate.replace(/[^A-Z0-9]/gi, "").toUpperCase() ===
                                                rfidStatus.plate.replace(/[^A-Z0-9]/gi, "").toUpperCase() ? (
                                                <Chip label="Khớp" color="success" size="small" />
                                            ) : (
                                                <Chip label="Không khớp" color="error" size="small" />
                                            )}
                                        </Grid>
                                        <Grid size={{ xs: 5 }} sx={{ textAlign: "right" }}>
                                            <Typography variant="caption" color="text.secondary">
                                                Lúc ra (Exit)
                                            </Typography>
                                            <Typography
                                                variant="body2"
                                                color={rfidStatus.accepted ? "success.main" : "error.main"}
                                            >
                                                {rfidStatus.plate ?? "Không phát hiện"}
                                            </Typography>
                                        </Grid>
                                    </Grid>
                                </Box>
                            ) : (
                                <Typography variant="body2">
                                    Biển số xe: <strong>{rfidStatus.plate ?? "Không phát hiện"}</strong>
                                </Typography>
                            )}

                            {rfidStatus.direction === "EXIT" && (
                                <Typography variant="body2">
                                    Phí gửi xe:{" "}
                                    <strong>
                                        {rfidStatus.member
                                            ? "0 VND (Miễn phí thành viên)"
                                            : rfidStatus.feeVnd !== null
                                              ? `${rfidStatus.feeVnd.toLocaleString("vi-VN")} VND`
                                              : "Chưa tính"}
                                    </strong>
                                    {rfidStatus.durationMinutes !== null &&
                                        rfidStatus.durationMinutes !== undefined && (
                                            <span> ({rfidStatus.durationMinutes} phút)</span>
                                        )}
                                </Typography>
                            )}

                            <Typography variant="body2">{rfidStatus.message}</Typography>
                            {rfidStatus.snapshotUrl && (
                                <Grid container spacing={1}>
                                    {rfidStatus.direction === "EXIT" && (
                                        <Grid size={{ xs: 6 }}>
                                            <PlateCrop
                                                label="Biển số lúc vào"
                                                snapshotUrl={rfidStatus.entrySnapshotUrl}
                                                boundingBox={rfidStatus.entryBoundingBox}
                                            />
                                        </Grid>
                                    )}
                                    <Grid size={rfidStatus.direction === "EXIT" ? { xs: 6 } : { xs: 12 }}>
                                        <PlateCrop
                                            label={
                                                rfidStatus.direction === "EXIT" ? "Biển số lúc ra" : "Biển số xe"
                                            }
                                            snapshotUrl={rfidStatus.snapshotUrl}
                                            boundingBox={rfidStatus.boundingBox}
                                        />
                                    </Grid>
                                </Grid>
                            )}
                            <Typography variant="caption" color="text.secondary">
                                {dateTime(rfidStatus.occurredAt)}
                            </Typography>
                        </Stack>
                    </Alert>
                )}
                {camera && (
                    <>
                        <QueryState pending={stream.isPending} error={stream.error} retry={stream.refetch} />
                        {/* {stream.data && (
                            <Alert severity="info">
                                {stream.data.access
                                    ? "WebSocket đã sẵn sàng"
                                    : "Chưa cấu hình luồng WebSocket"}
                            </Alert>
                        )} */}
                    </>
                )}
                {!gate?.isActive && gate && <Alert severity="warning">Cổng đang ngừng hoạt động.</Alert>}
                {previewError && <Alert severity="warning">Không thể nhận dữ liệu nhận diện realtime.</Alert>}
                <Typography variant="body2">
                    Biển số gần nhất: <strong>{latest?.plateNumber ?? "Chưa nhận diện"}</strong>
                </Typography>
                {latest && (
                    <Typography variant="caption" color="text.secondary">
                        {dateTime(latest.capturedAt)} - Độ tin cậy:{" "}
                        {latest.confidence
                            ? `${(Number(latest.confidence) * 100).toLocaleString("vi-VN")}%`
                            : "Chưa xác định"}
                    </Typography>
                )}
            </Stack>
        </Panel>
    );
}
