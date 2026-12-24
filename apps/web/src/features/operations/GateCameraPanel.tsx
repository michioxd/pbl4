import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
    Alert,
    Box,
    Button,
    Chip,
    Dialog,
    DialogActions,
    DialogContent,
    DialogContentText,
    DialogTitle,
    Grid,
    MenuItem,
    Stack,
    TextField,
    Typography,
} from "@mui/material";
import { api, realtimeApi, refresh } from "../../services/api";
import { Panel, QueryState, Status } from "../../shared/ui";
import { dateTime, money } from "../../shared/format";
import { CameraPreview } from "./CameraPreview";
import { PlateCrop } from "./PlateCrop";

type Gate = { id: string; name: string; type: "ENTRY" | "EXIT" | "BOTH"; status: string; isActive: boolean };
type CashPayment = { gateId: string; sessionId: string; feeVnd: number };
export function GateCameraPanel({
    title,
    direction,
    gates,
    canWrite,
}: {
    title?: string;
    direction: "ENTRY" | "EXIT";
    gates: Gate[];
    canWrite: boolean;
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
    const gateWorkflow =
        workflow.isSuccess &&
        workflow.isFetchedAfterMount &&
        workflow.data.gateId === gate?.id &&
        workflow.data.direction === direction
            ? workflow.data
            : undefined;
    const cashPayment = direction === "EXIT" ? gateWorkflow?.payment : undefined;
    const [paymentToConfirm, setPaymentToConfirm] = useState<{ payment: CashPayment; plate?: string | null } | null>(
        null,
    );
    const canConfirmPayment =
        paymentToConfirm &&
        canWrite &&
        gate?.isActive &&
        gate.id === paymentToConfirm.payment.gateId &&
        cashPayment?.sessionId === paymentToConfirm.payment.sessionId &&
        cashPayment.feeVnd === paymentToConfirm.payment.feeVnd;
    const confirmPayment = useMutation({
        mutationFn: (input: CashPayment) => api.gates.confirmExitPayment.mutate(input),
        onSettled: () => refresh(),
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
    const [latestRfidStatus, setRfidStatus] = useState<{
        gateId: string;
        direction: "ENTRY" | "EXIT";
        uid: string;
        member: boolean;
        plate: string | null;
        entryPlate?: string | null;
        feeVnd: number | null;
        durationMinutes?: number | null;
        accepted: boolean;
        awaitingPayment?: boolean;
        sessionId?: string;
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
    const rfidStatus =
        latestRfidStatus &&
        latestRfidStatus.gateId === gate?.id &&
        latestRfidStatus.direction === direction &&
        (latestRfidStatus.awaitingPayment
            ? cashPayment && cashPayment.sessionId === latestRfidStatus.sessionId
            : !cashPayment && now - Date.parse(latestRfidStatus.occurredAt) < 15_000)
            ? latestRfidStatus
            : null;
    return (
        <Panel>
            <Stack spacing={2}>
                {!gate ? (
                    <Alert severity="warning">Chưa cấu hình {direction === "ENTRY" ? "cổng vào" : "cổng ra"}.</Alert>
                ) : (
                    <>
                        <Stack
                            direction="row"
                            sx={{ alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 1 }}
                        >
                            <Typography variant="subtitle2" component="h2">
                                {title ? `${title} (${gate.name})` : gate.name}
                            </Typography>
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
                {confirmPayment.error && confirmPayment.variables?.gateId === gate?.id && (
                    <Alert severity="error">{confirmPayment.error.message}</Alert>
                )}
                {gateWorkflow && (
                    <Alert
                        severity={
                            gateWorkflow.phase === "ERROR"
                                ? "error"
                                : gateWorkflow.phase === "SUCCESS"
                                  ? "success"
                                  : cashPayment || (gateWorkflow.full && direction === "ENTRY")
                                    ? "warning"
                                    : "info"
                        }
                        role="status"
                        aria-live="polite"
                    >
                        <Stack spacing={0.5}>
                            <Typography variant="body2">
                                {cashPayment
                                    ? cashPayment.qrUrl
                                        ? gateWorkflow.member
                                            ? "Số dư ví không đủ — chờ thanh toán QR hoặc tiền mặt."
                                            : "Vé lượt — chờ thanh toán QR hoặc tiền mặt."
                                        : gateWorkflow.member
                                          ? "Số dư ví không đủ — chờ thu tiền mặt."
                                          : "Vé lượt — chờ thu tiền mặt."
                                    : gateWorkflow.message}
                            </Typography>
                            {gateWorkflow.plate && (
                                <Typography variant="body2">
                                    Biển số: <strong>{gateWorkflow.plate}</strong> —{" "}
                                    {gateWorkflow.member ? "Xe đã đăng ký" : "Vé lượt"}
                                </Typography>
                            )}
                            {cashPayment && (
                                <Typography variant="body2">
                                    Cần thu: <strong>{money(cashPayment.feeVnd)}</strong>
                                    {rfidStatus?.durationMinutes != null && (
                                        <span> ({rfidStatus.durationMinutes} phút)</span>
                                    )}
                                </Typography>
                            )}
                            {gateWorkflow.phase === "PROCESSING" && (
                                <Typography variant="caption">Đang xác minh và chờ thiết bị phản hồi…</Typography>
                            )}
                            {direction === "ENTRY" && gateWorkflow.phase !== "IDLE" && (
                                <Typography variant="caption">Còn trống {gateWorkflow.freeSlots} chỗ đỗ</Typography>
                            )}
                        </Stack>
                    </Alert>
                )}
                {gate && cashPayment && cashPayment.qrUrl && (
                    <Box
                        sx={{
                            p: 2,
                            border: 1,
                            borderColor: "warning.main",
                            borderRadius: 2,
                            bgcolor: "background.paper",
                        }}
                    >
                        <Stack direction={{ xs: "column", sm: "row" }} spacing={2} sx={{ alignItems: "center" }}>
                            <Box
                                component="img"
                                src={cashPayment.qrUrl}
                                alt="Mã VietQR thanh toán phí gửi xe"
                                sx={{
                                    width: "100%",
                                    maxWidth: 220,
                                    aspectRatio: "1 / 1",
                                    objectFit: "contain",
                                    borderRadius: 1,
                                    border: 1,
                                    borderColor: "divider",
                                    bgcolor: "common.white",
                                    p: 0.5,
                                }}
                            />
                            <Stack spacing={0.75} sx={{ minWidth: 0, flex: 1, overflowWrap: "anywhere" }}>
                                <Typography variant="subtitle2">Quét mã QR để mở barrier tự động</Typography>
                                <Typography variant="body2">
                                    Số tiền: <strong>{money(cashPayment.feeVnd)}</strong>
                                </Typography>
                                {cashPayment.bankCode && (
                                    <Typography variant="body2">
                                        Ngân hàng: <strong>{cashPayment.bankCode}</strong>
                                    </Typography>
                                )}
                                {cashPayment.accountNumber && (
                                    <Typography variant="body2">
                                        Số tài khoản: <strong>{cashPayment.accountNumber}</strong>
                                    </Typography>
                                )}
                                {cashPayment.accountName && (
                                    <Typography variant="body2">
                                        Chủ tài khoản: <strong>{cashPayment.accountName}</strong>
                                    </Typography>
                                )}
                                {cashPayment.paymentCode && (
                                    <Typography variant="body2">
                                        Nội dung CK: <strong>{cashPayment.paymentCode}</strong>
                                    </Typography>
                                )}
                                <Typography variant="caption" color="text.secondary">
                                    Hệ thống tự động kiểm tra giao dịch mỗi vài giây và mở cổng ra ngay khi nhận đủ
                                    tiền. Cũng có thể dùng mã QR tĩnh in sẵn (nhập đúng số tiền).
                                </Typography>
                            </Stack>
                        </Stack>
                    </Box>
                )}
                {gate && cashPayment && canWrite && (
                    <Button
                        variant="contained"
                        disabled={!gate.isActive || confirmPayment.isPending}
                        onClick={() =>
                            setPaymentToConfirm({
                                payment: {
                                    gateId: gate.id,
                                    sessionId: cashPayment.sessionId,
                                    feeVnd: cashPayment.feeVnd,
                                },
                                plate: gateWorkflow?.plate,
                            })
                        }
                    >
                        {confirmPayment.isPending ? "Đang kiểm tra và mở cổng…" : "Đã thu tiền — mở cổng ra"}
                    </Button>
                )}
                <Dialog open={!!paymentToConfirm} onClose={() => setPaymentToConfirm(null)} fullWidth maxWidth="xs">
                    <DialogTitle>Xác nhận thu tiền mặt</DialogTitle>
                    <DialogContent>
                        {paymentToConfirm && (
                            <DialogContentText>
                                Xác nhận đã thu {money(paymentToConfirm.payment.feeVnd)}
                                {paymentToConfirm.plate ? ` cho xe ${paymentToConfirm.plate}` : ""}?
                            </DialogContentText>
                        )}
                        {paymentToConfirm && !canConfirmPayment && (
                            <Alert severity="warning" sx={{ mt: 1 }}>
                                Khoản thu không còn khả dụng. Hãy đóng hộp thoại và kiểm tra lại.
                            </Alert>
                        )}
                    </DialogContent>
                    <DialogActions>
                        <Button autoFocus onClick={() => setPaymentToConfirm(null)}>
                            Hủy
                        </Button>
                        <Button
                            variant="contained"
                            disabled={!canConfirmPayment || confirmPayment.isPending}
                            onClick={() => {
                                if (!canConfirmPayment || confirmPayment.isPending) return;
                                confirmPayment.mutate(paymentToConfirm.payment);
                                setPaymentToConfirm(null);
                            }}
                        >
                            Xác nhận
                        </Button>
                    </DialogActions>
                </Dialog>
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
                <Box
                    role="region"
                    aria-label={`Kết quả xe ${direction === "ENTRY" ? "vào" : "ra"}`}
                    tabIndex={0}
                    sx={{
                        height: { xs: 520, sm: 480 },
                        overflowY: "auto",
                        scrollbarGutter: "stable",
                        border: 1,
                        borderColor: "divider",
                        borderRadius: 1,
                    }}
                >
                    {rfidStatus ? (
                        <Alert
                            severity={
                                rfidStatus.awaitingPayment ? "warning" : rfidStatus.accepted ? "success" : "error"
                            }
                            sx={{
                                minHeight: "100%",
                                boxSizing: "border-box",
                                overflowWrap: "anywhere",
                                "& .MuiAlert-message": { width: "100%", minWidth: 0 },
                            }}
                        >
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
                                        label={
                                            rfidStatus.awaitingPayment
                                                ? "CHỜ THU TIỀN"
                                                : rfidStatus.accepted
                                                  ? "ĐÃ XÁC NHẬN"
                                                  : "TỪ CHỐI"
                                        }
                                        color={
                                            rfidStatus.awaitingPayment
                                                ? "warning"
                                                : rfidStatus.accepted
                                                  ? "success"
                                                  : "error"
                                        }
                                    />
                                </Stack>

                                <Typography variant="body2">
                                    Thẻ RFID: <strong>{rfidStatus.uid || "Không ghi nhận"}</strong>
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
                                            <Grid size={{ xs: 12, sm: 5 }}>
                                                <Typography variant="caption" color="textSecondary">
                                                    Lúc vào
                                                </Typography>
                                                <Typography variant="body2" color="primary.main">
                                                    {rfidStatus.entryPlate ?? "Chưa ghi nhận"}
                                                </Typography>
                                            </Grid>
                                            <Grid size={{ xs: 12, sm: 2 }} sx={{ textAlign: "center" }}>
                                                {rfidStatus.entryPlate &&
                                                rfidStatus.plate &&
                                                rfidStatus.entryPlate.replace(/[^A-Z0-9]/gi, "").toUpperCase() ===
                                                    rfidStatus.plate.replace(/[^A-Z0-9]/gi, "").toUpperCase() ? (
                                                    <Chip label="Khớp" color="success" size="small" />
                                                ) : (
                                                    <Chip label="Không khớp" color="error" size="small" />
                                                )}
                                            </Grid>
                                            <Grid
                                                size={{ xs: 12, sm: 5 }}
                                                sx={{ textAlign: { xs: "left", sm: "right" } }}
                                            >
                                                <Typography variant="caption" color="text.secondary">
                                                    Lúc ra
                                                </Typography>
                                                <Typography
                                                    variant="body2"
                                                    color={
                                                        rfidStatus.awaitingPayment
                                                            ? "warning.main"
                                                            : rfidStatus.accepted
                                                              ? "success.main"
                                                              : "error.main"
                                                    }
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

                                {rfidStatus.direction === "EXIT" && !rfidStatus.awaitingPayment && (
                                    <Typography variant="body2">
                                        Phí gửi xe:{" "}
                                        <strong>
                                            {rfidStatus.feeVnd === null ? "Chưa tính" : money(rfidStatus.feeVnd)}
                                        </strong>
                                        {rfidStatus.durationMinutes !== null &&
                                            rfidStatus.durationMinutes !== undefined && (
                                                <span> ({rfidStatus.durationMinutes} phút)</span>
                                            )}
                                    </Typography>
                                )}

                                {!rfidStatus.awaitingPayment && (
                                    <Typography variant="body2">{rfidStatus.message}</Typography>
                                )}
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
                    ) : (
                        <Stack
                            spacing={2}
                            sx={{ height: "100%", p: 2, boxSizing: "border-box", justifyContent: "center" }}
                        >
                            <Typography variant="subtitle2" color="text.secondary" align="center">
                                {cashPayment
                                    ? "Chưa có ảnh đối chiếu trực tiếp"
                                    : `Chờ kết quả xe ${direction === "ENTRY" ? "vào" : "ra"}`}
                            </Typography>
                            <Typography variant="body2" color="text.secondary" align="center">
                                {cashPayment
                                    ? "Xem phí cần thu ở trạng thái cổng phía trên."
                                    : direction === "ENTRY"
                                      ? "Khi xe đã được nhận diện, quẹt thẻ RFID để vào bãi."
                                      : "Khi xe đã được nhận diện, quẹt lại thẻ RFID đã dùng lúc vào."}
                            </Typography>
                            <Grid container spacing={1}>
                                {(direction === "EXIT"
                                    ? ["Ảnh biển số lúc vào", "Ảnh biển số lúc ra"]
                                    : ["Ảnh biển số xe"]
                                ).map((label) => (
                                    <Grid key={label} size={{ xs: direction === "EXIT" ? 6 : 12 }}>
                                        <Box
                                            sx={{
                                                aspectRatio: "3 / 1",
                                                border: "1px dashed",
                                                borderColor: "divider",
                                                borderRadius: 1,
                                                display: "flex",
                                                alignItems: "center",
                                                justifyContent: "center",
                                                p: 1,
                                                boxSizing: "border-box",
                                            }}
                                        >
                                            <Typography variant="caption" color="text.secondary" align="center">
                                                {label}
                                            </Typography>
                                        </Box>
                                    </Grid>
                                ))}
                            </Grid>
                        </Stack>
                    )}
                </Box>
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
                {previewError && <Alert severity="warning">Không thể nhận dữ liệu nhận diện thời gian thực.</Alert>}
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
