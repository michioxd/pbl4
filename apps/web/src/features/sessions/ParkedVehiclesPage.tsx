import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import LogoutRounded from "@mui/icons-material/LogoutRounded";
import VisibilityRounded from "@mui/icons-material/VisibilityRounded";
import {
    Alert,
    Button,
    Dialog,
    DialogActions,
    DialogContent,
    DialogTitle,
    MenuItem,
    Stack,
    TextField,
    Typography,
} from "@mui/material";
import { api, refresh } from "../../services/api";
import { dateTime, labels, money } from "../../shared/format";
import { DataTable, Page, QueryState, Status } from "../../shared/ui";

type PaymentStatus = "PAID" | "UNPAID";

export function ParkedVehiclesPage({ canWrite }: { canWrite: boolean }) {
    const [search, setSearch] = useState("");
    const [page, setPage] = useState(1);
    const [selectedId, setSelectedId] = useState<string>();
    const [confirming, setConfirming] = useState(false);
    const [exitGateId, setExitGateId] = useState("");
    const [reason, setReason] = useState("");
    const [paymentStatus, setPaymentStatus] = useState<PaymentStatus>("PAID");
    const [success, setSuccess] = useState<string>();

    const parked = useQuery({
        queryKey: ["parked-vehicles", search, page],
        queryFn: () => api.sessions.parked.query({ search: search || undefined, page }),
    });
    const gates = useQuery({
        queryKey: ["exit-gates"],
        queryFn: () => api.gates.list.query({ page: 1 }),
    });
    const quote = useQuery({
        queryKey: ["quote", selectedId],
        queryFn: () => api.sessions.quote.query({ sessionId: selectedId! }),
        enabled: !!selectedId,
    });
    const selected = parked.data?.items.find((item) => item.id === selectedId);
    const manualExit = useMutation({
        mutationFn: () =>
            api.sessions.manualExit.mutate({
                sessionId: selectedId!,
                exitGateId,
                reason: reason.trim(),
                paymentStatus,
            }),
        onSuccess: async (result) => {
            setSuccess(
                result.paymentStatus === "PAID"
                    ? `Đã xác nhận xe ra và ghi nhận tiền mặt thủ công (${money(result.feeVnd)}).`
                    : `Đã xác nhận xe ra (${money(result.feeVnd)} chưa thanh toán). Khoản nợ vẫn được lưu.`,
            );
            setSelectedId(undefined);
            setConfirming(false);
            await refresh();
        },
    });

    const open = (id: string, confirm = false) => {
        setSelectedId(id);
        setConfirming(confirm);
        setExitGateId("");
        setReason("");
        setPaymentStatus("PAID");
        manualExit.reset();
    };
    const close = () => {
        if (manualExit.isPending) return;
        setSelectedId(undefined);
        setConfirming(false);
    };

    return (
        <Page title="Xe đang trong bãi" description="Theo dõi xe đang đỗ và xử lý xe ra thủ công.">
            {success && (
                <Alert severity="success" onClose={() => setSuccess(undefined)}>
                    {success}
                </Alert>
            )}
            <TextField
                size="small"
                label="Tìm biển số xe"
                value={search}
                sx={{ maxWidth: 360 }}
                onChange={(event) => {
                    setSearch(event.target.value);
                    setPage(1);
                }}
            />
            <QueryState pending={parked.isPending} error={parked.error} retry={parked.refetch} />
            {parked.data && (
                <DataTable
                    label="Danh sách xe đang trong bãi"
                    rows={parked.data.items}
                    page={page}
                    total={parked.data.total}
                    onPage={setPage}
                    columns={[
                        { label: "Biển số xe", render: (row) => row.licensePlate },
                        { label: "Loại xe", render: (row) => labels[row.vehicleType] ?? row.vehicleType },
                        { label: "Chỗ đỗ", render: (row) => row.spaceCode ?? "—" },
                        { label: "Khu vực", render: (row) => row.zoneName ?? "—" },
                        { label: "Giờ vào", render: (row) => dateTime(row.entryTime) },
                        { label: "Trạng thái", render: (row) => <Status value={row.status} /> },
                        {
                            label: "Thanh toán",
                            render: (row) => <Status value={row.paymentStatus} />,
                        },
                        {
                            label: "Thao tác",
                            render: (row) => (
                                <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: "wrap" }}>
                                    <Button startIcon={<VisibilityRounded />} onClick={() => open(row.id)}>
                                        Xem chi tiết
                                    </Button>
                                    {canWrite && (
                                        <Button startIcon={<LogoutRounded />} onClick={() => open(row.id, true)}>
                                            Xác nhận xe ra
                                        </Button>
                                    )}
                                </Stack>
                            ),
                        },
                    ]}
                />
            )}
            <Dialog open={!!selectedId} onClose={close} fullWidth maxWidth="sm">
                <DialogTitle>{confirming ? "Xác nhận xe ra thủ công" : "Chi tiết xe đang đỗ"}</DialogTitle>
                <DialogContent>
                    <Stack spacing={2} sx={{ pt: 1, overflowWrap: "anywhere" }}>
                        <Typography>
                            <strong>Biển số:</strong> {selected?.licensePlate ?? "—"}
                        </Typography>
                        <Typography>
                            <strong>Loại xe:</strong>{" "}
                            {selected ? (labels[selected.vehicleType] ?? selected.vehicleType) : "—"}
                        </Typography>
                        <Typography>
                            <strong>Vị trí:</strong>{" "}
                            {[selected?.spaceCode, selected?.zoneName].filter(Boolean).join(" · ") || "—"}
                        </Typography>
                        <Typography>
                            <strong>Giờ vào:</strong> {dateTime(selected?.entryTime)}
                        </Typography>
                        <Typography>
                            <strong>Phí tạm tính:</strong> {quote.data ? money(quote.data.feeVnd) : "Đang tính…"}
                        </Typography>
                        <QueryState pending={quote.isPending} error={quote.error} retry={quote.refetch} />
                        {confirming && (
                            <>
                                <TextField
                                    required
                                    select
                                    label="Cổng ra"
                                    value={exitGateId}
                                    onChange={(event) => setExitGateId(event.target.value)}
                                    error={!!gates.error}
                                    helperText={gates.error?.message}
                                >
                                    {gates.data?.items
                                        .filter((gate) => gate.type === "EXIT" || gate.type === "BOTH")
                                        .map((gate) => (
                                            <MenuItem key={gate.id} value={gate.id}>
                                                {gate.name}
                                            </MenuItem>
                                        ))}
                                </TextField>
                                <TextField
                                    required
                                    label="Lý do xử lý thủ công"
                                    value={reason}
                                    onChange={(event) => setReason(event.target.value)}
                                    error={reason.length > 0 && reason.trim().length < 3}
                                    helperText="Nhập ít nhất 3 ký tự."
                                />
                                <TextField
                                    select
                                    label="Trạng thái thanh toán"
                                    value={paymentStatus}
                                    onChange={(event) => setPaymentStatus(event.target.value as PaymentStatus)}
                                >
                                    <MenuItem value="PAID">Đã thu tiền mặt thủ công</MenuItem>
                                    <MenuItem value="UNPAID">Chưa thanh toán — tiếp tục lưu nợ</MenuItem>
                                </TextField>
                                {paymentStatus === "PAID" ? (
                                    <Alert severity="info">
                                        Thao tác này ghi nhận tiền mặt thủ công, không phải thanh toán qua nhà cung cấp.
                                    </Alert>
                                ) : (
                                    <Alert severity="warning">
                                        Xe được xác nhận ra nhưng khoản nợ vẫn được lưu để xử lý sau.
                                    </Alert>
                                )}
                                {manualExit.error && <Alert severity="error">{manualExit.error.message}</Alert>}
                            </>
                        )}
                    </Stack>
                </DialogContent>
                <DialogActions>
                    <Button onClick={close}>Đóng</Button>
                    {confirming && (
                        <Button
                            variant="contained"
                            startIcon={<LogoutRounded />}
                            disabled={manualExit.isPending || !exitGateId || reason.trim().length < 3}
                            onClick={() => manualExit.mutate()}
                        >
                            {manualExit.isPending
                                ? "Đang xác nhận…"
                                : `Xác nhận ${paymentStatus === "PAID" ? "đã thu tiền mặt" : "ra bãi và lưu nợ"}`}
                        </Button>
                    )}
                </DialogActions>
            </Dialog>
        </Page>
    );
}
