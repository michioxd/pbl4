import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, MenuItem, Stack, TextField, Typography } from "@mui/material";
import { api } from "../../services/api";
import { Panel, QueryState, Status } from "../../shared/ui";
import { dateTime } from "../../shared/format";
import { CameraPreview } from "./CameraPreview";

type Gate = { id: string; name: string; type: "ENTRY" | "EXIT" | "BOTH"; status: string; isActive: boolean };
export function GateCameraPanel({
    title,
    direction,
    gates,
}: {
    title: string;
    direction: "ENTRY" | "EXIT";
    gates: Gate[];
}) {
    const [gateChoice, setGateChoice] = useState("");
    const [cameraChoice, setCameraChoice] = useState("");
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
        queryKey: ["camera-access", camera?.id],
        queryFn: () => api.gates.stream.query({ cameraId: camera!.id }),
        enabled: !!camera,
    });
    const detections = useQuery({
        queryKey: ["gate-preview-detections", gate?.id],
        queryFn: () => api.gates.detections.query({ gateId: gate!.id, page: 1 }),
        enabled: !!gate,
        refetchInterval: 1000,
    });
    const latest = detections.data?.items.find((d) => d.cameraId === camera?.id);
    return (
        <Panel title={title}>
            <Stack spacing={2}>
                {!gate ? (
                    <Alert severity="warning">Chưa cấu hình {direction === "ENTRY" ? "cổng vào" : "cổng ra"}.</Alert>
                ) : (
                    <>
                        <Stack direction="row" sx={{ alignItems: "center", justifyContent: "space-between", gap: 1 }}>
                            <Typography variant="subtitle2">{gate.name}</Typography>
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
                <CameraPreview
                    key={camera?.id ?? direction}
                    cameraId={camera?.id ?? ""}
                    detections={detections.data?.items ?? []}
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
                {camera && (
                    <>
                        <Typography variant="body2">{camera.name}</Typography>
                        <QueryState pending={stream.isPending} error={stream.error} retry={stream.refetch} />
                        {stream.data && (
                            <Alert severity="info">
                                {stream.data.access
                                    ? "Đã có thông tin WebRTC. Cần adapter phát video theo giao thức của máy chủ camera."
                                    : "Chưa cấu hình luồng WebRTC - Chế độ mô phỏng"}
                            </Alert>
                        )}
                    </>
                )}
                {!gate?.isActive && gate && <Alert severity="warning">Cổng đang ngừng hoạt động.</Alert>}
                <QueryState
                    pending={!!gate && detections.isPending}
                    error={detections.error}
                    retry={detections.refetch}
                />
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
