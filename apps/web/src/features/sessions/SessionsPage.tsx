import { useState } from "react";
import AddIcon from "@mui/icons-material/Add";
import CheckIcon from "@mui/icons-material/Check";
import LogoutIcon from "@mui/icons-material/Logout";
import PaymentsIcon from "@mui/icons-material/Payments";
import VisibilityIcon from "@mui/icons-material/Visibility";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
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
import { DataTable, Page, QueryState, Status } from "../../shared/ui";
import { dateTime, labels, money } from "../../shared/format";

type Action = "exit" | "pay" | "complete";
export function SessionsPage({ canWrite, history = false }: { canWrite: boolean; history?: boolean }) {
    const [params] = useSearchParams();
    const [search, setSearch] = useState(params.get("plate") ?? "");
    const [status, setStatus] = useState<
        "" | "PARKED" | "AWAITING_PAYMENT" | "PAID" | "EXITING" | "COMPLETED" | "DISPUTED" | "CANCELLED"
    >("");
    const [from, setFrom] = useState("");
    const [to, setTo] = useState("");
    const [page, setPage] = useState(1);
    const [createOpen, setCreateOpen] = useState(false);
    const [plate, setPlate] = useState("");
    const [type, setType] = useState<"CAR" | "MOTORBIKE" | "TRUCK" | "BUS" | "OTHER">("MOTORBIKE");
    const [gateId, setGateId] = useState("");
    const [spaceId, setSpaceId] = useState("");
    const [selectedId, setSelectedId] = useState<string>();
    const [action, setAction] = useState<Action>();
    const [exitGateId, setExitGateId] = useState("");
    const [reason, setReason] = useState("");
    const [visitorOnly, setVisitorOnly] = useState(!history);
    const query = useQuery({
        queryKey: ["sessions", search, status, page, from, to, visitorOnly],
        queryFn: () =>
            api.sessions.list.query({
                search,
                page,
                status: status || undefined,
                from: from ? `${from}T00:00:00+07:00` : undefined,
                to: to ? `${to}T23:59:59+07:00` : undefined,
                visitorOnly: visitorOnly || undefined,
            }),
    });
    const gates = useQuery({
        queryKey: ["gates-options"],
        queryFn: () => api.gates.list.query({ page: 1 }),
    });
    const parking = useQuery({
        queryKey: ["parking"],
        queryFn: () => api.parking.get.query(),
    });
    const quote = useQuery({
        queryKey: ["quote", selectedId],
        queryFn: () => api.sessions.quote.query({ sessionId: selectedId! }),
        enabled: !!selectedId,
    });
    const detail = useQuery({
        queryKey: ["session-detail", selectedId],
        queryFn: () => api.sessions.get.query({ sessionId: selectedId! }),
        enabled: !!selectedId,
    });
    const selected = detail.data ?? query.data?.items.find((s) => s.id === selectedId);
    const create = useMutation({
        mutationFn: () =>
            api.sessions.create.mutate({
                licensePlate: plate,
                vehicleType: type,
                entryGateId: gateId,
                spaceId,
            }),
        onSuccess: async () => {
            setCreateOpen(false);
            await refresh();
        },
    });
    const update = useMutation({
        mutationFn: async () => {
            if (!selectedId) throw new Error("Vui lòng chọn phiên đỗ xe.");
            if (action === "exit") return api.sessions.exit.mutate({ sessionId: selectedId, exitGateId, reason });
            if (action === "pay")
                return api.sessions.pay.mutate({
                    sessionId: selectedId,
                    amountVnd: selected?.finalFeeVnd ?? quote.data?.feeVnd ?? 0,
                    method: "SIMULATED",
                });
            return api.sessions.complete.mutate({ sessionId: selectedId });
        },
        onSuccess: async () => {
            setAction(undefined);
            await refresh();
        },
    });
    return (
        <Page
            title={history ? "Lịch sử xe" : "Khách vãng lai"}
            description={
                history
                    ? "Tra cứu phiên đỗ, thời điểm vào/ra và trạng thái thanh toán."
                    : "Ghi nhận xe vào, tính phí và thanh toán mô phỏng."
            }
            action={
                !history &&
                canWrite && (
                    <Button
                        variant="contained"
                        startIcon={<AddIcon />}
                        onClick={() => {
                            create.reset();
                            setCreateOpen(true);
                        }}
                    >
                        Tạo phiên thủ công
                    </Button>
                )
            }
        >
            {!history && (
                <Alert severity="info">
                    Thanh toán trong môi trường này là mô phỏng, không chuyển tiền thật. Điều khiển cổng không được tự
                    động thực hiện từ nhận diện AI.
                </Alert>
            )}
            <Stack
                direction={{ xs: "column", md: "row" }}
                spacing={2}
                useFlexGap
                sx={{ flexWrap: "wrap", "& > .MuiTextField-root": { minWidth: 180, flex: { md: "0 1 200px" } } }}
            >
                {!history && (
                    <TextField
                        select
                        size="small"
                        label="Đối tượng"
                        value={visitorOnly ? "visitors" : "all"}
                        sx={{ minWidth: 180 }}
                        onChange={(event) => {
                            setVisitorOnly(event.target.value === "visitors");
                            setPage(1);
                        }}
                    >
                        <MenuItem value="visitors">Khách vãng lai</MenuItem>
                        <MenuItem value="all">Tất cả xe</MenuItem>
                    </TextField>
                )}
                <TextField
                    size="small"
                    label="Tìm biển số xe"
                    value={search}
                    onChange={(e) => {
                        setSearch(e.target.value);
                        setPage(1);
                    }}
                />
                <TextField
                    size="small"
                    select
                    label="Trạng thái"
                    value={status}
                    sx={{ minWidth: 180 }}
                    onChange={(e) => {
                        setStatus(e.target.value as typeof status);
                        setPage(1);
                    }}
                >
                    <MenuItem value="">Tất cả</MenuItem>
                    {["PARKED", "AWAITING_PAYMENT", "PAID", "EXITING", "COMPLETED", "DISPUTED", "CANCELLED"].map(
                        (s) => (
                            <MenuItem key={s} value={s}>
                                {labels[s]}
                            </MenuItem>
                        ),
                    )}
                </TextField>
                <TextField
                    size="small"
                    label="Từ ngày"
                    type="date"
                    value={from}
                    onChange={(e) => {
                        setFrom(e.target.value);
                        setPage(1);
                    }}
                    slotProps={{ inputLabel: { shrink: true } }}
                />
                <TextField
                    size="small"
                    label="Đến ngày"
                    type="date"
                    value={to}
                    onChange={(e) => {
                        setTo(e.target.value);
                        setPage(1);
                    }}
                    slotProps={{ inputLabel: { shrink: true }, htmlInput: { min: from } }}
                />
            </Stack>
            <QueryState pending={query.isPending} error={query.error} retry={query.refetch} />
            {query.data && (
                <DataTable
                    label={history ? "Lịch sử phiên đỗ xe" : "Danh sách phiên đỗ xe"}
                    rows={query.data.items}
                    page={page}
                    total={query.data.total}
                    onPage={setPage}
                    columns={[
                        {
                            label: "Biển số xe",
                            render: (s) => (
                                <Button
                                    startIcon={<VisibilityIcon />}
                                    onClick={() => {
                                        setSelectedId(s.id);
                                        setAction(undefined);
                                    }}
                                >
                                    {s.licensePlate}
                                </Button>
                            ),
                        },
                        {
                            label: "Đối tượng",
                            render: (s) => (s.vehicleId ? "Xe đăng ký" : "Khách vãng lai"),
                        },
                        { label: "Giờ vào", render: (s) => dateTime(s.entryTime) },
                        { label: "Giờ ra", render: (s) => dateTime(s.exitTime) },
                        {
                            label: "Phí đỗ xe",
                            align: "right",
                            render: (s) => (s.finalFeeVnd === null ? "Chưa chốt phí" : money(s.finalFeeVnd)),
                        },
                        { label: "Trạng thái", render: (s) => <Status value={s.status} /> },
                        { label: "Thanh toán", render: (s) => <Status value={s.paymentStatus} /> },
                        {
                            label: "Thao tác",
                            render: (s) =>
                                canWrite &&
                                !history && (
                                    <>
                                        {s.status === "PARKED" && (
                                            <Button
                                                startIcon={<LogoutIcon />}
                                                onClick={() => {
                                                    setSelectedId(s.id);
                                                    setAction("exit");
                                                    update.reset();
                                                }}
                                            >
                                                Xác nhận ra
                                            </Button>
                                        )}
                                        {(s.status === "AWAITING_PAYMENT" ||
                                            (s.status === "COMPLETED" && s.paymentStatus === "UNPAID")) && (
                                            <Button
                                                startIcon={<PaymentsIcon />}
                                                onClick={() => {
                                                    setSelectedId(s.id);
                                                    setAction("pay");
                                                    update.reset();
                                                }}
                                            >
                                                Thanh toán
                                            </Button>
                                        )}
                                        {s.status === "PAID" && (
                                            <Button
                                                startIcon={<CheckIcon />}
                                                onClick={() => {
                                                    setSelectedId(s.id);
                                                    setAction("complete");
                                                    update.reset();
                                                }}
                                            >
                                                Hoàn tất ra bãi
                                            </Button>
                                        )}
                                    </>
                                ),
                        },
                    ]}
                />
            )}
            <Dialog open={createOpen} onClose={() => setCreateOpen(false)} fullWidth maxWidth="sm">
                <Stack
                    component="form"
                    onSubmit={(e) => {
                        e.preventDefault();
                        create.mutate();
                    }}
                >
                    <DialogTitle>Tạo phiên đỗ xe thủ công</DialogTitle>
                    <DialogContent>
                        <Stack spacing={2} sx={{ pt: 1 }}>
                            <QueryState
                                pending={gates.isPending || parking.isPending}
                                error={gates.error ?? parking.error}
                                retry={() => {
                                    void gates.refetch();
                                    void parking.refetch();
                                }}
                            />
                            <TextField
                                required
                                label="Biển số xe"
                                value={plate}
                                onChange={(e) => setPlate(e.target.value)}
                            />
                            <TextField
                                select
                                label="Loại xe"
                                value={type}
                                onChange={(e) => setType(e.target.value as typeof type)}
                            >
                                {["MOTORBIKE", "CAR", "TRUCK", "BUS", "OTHER"].map((t) => (
                                    <MenuItem key={t} value={t}>
                                        {labels[t]}
                                    </MenuItem>
                                ))}
                            </TextField>
                            <TextField
                                required
                                select
                                label="Cổng vào"
                                value={gateId}
                                onChange={(e) => setGateId(e.target.value)}
                            >
                                {gates.data?.items
                                    .filter((g) => g.type !== "EXIT")
                                    .map((g) => (
                                        <MenuItem key={g.id} value={g.id}>
                                            {g.name}
                                        </MenuItem>
                                    ))}
                            </TextField>
                            <TextField
                                required
                                select
                                label="Chỗ đỗ trống"
                                value={spaceId}
                                onChange={(e) => setSpaceId(e.target.value)}
                            >
                                {parking.data?.spaces
                                    .filter((s) => s.status === "AVAILABLE" && s.vehicleType === type)
                                    .map((s) => (
                                        <MenuItem key={s.id} value={s.id}>
                                            {s.code}
                                        </MenuItem>
                                    ))}
                            </TextField>
                            {parking.data &&
                                !parking.data.spaces.some(
                                    (s) => s.status === "AVAILABLE" && s.vehicleType === type,
                                ) && <Alert severity="warning">Không có chỗ trống phù hợp loại xe.</Alert>}
                            {create.error && <Alert severity="error">{create.error.message}</Alert>}
                        </Stack>
                    </DialogContent>
                    <DialogActions>
                        <Button onClick={() => setCreateOpen(false)}>Hủy</Button>
                        <Button type="submit" variant="contained" disabled={create.isPending || !spaceId || !gateId}>
                            {create.isPending ? "Đang ghi nhận…" : "Ghi nhận xe vào"}
                        </Button>
                    </DialogActions>
                </Stack>
            </Dialog>
            <Dialog
                open={!!selectedId}
                onClose={() => {
                    setSelectedId(undefined);
                    setAction(undefined);
                }}
                fullWidth
                maxWidth="sm"
            >
                <DialogTitle>
                    {action === "exit"
                        ? "Xác nhận bằng chứng xe ra"
                        : action === "pay"
                          ? "Xác nhận thanh toán mô phỏng"
                          : action === "complete"
                            ? "Xác nhận xe đã ra khỏi bãi"
                            : "Chi tiết phiên đỗ xe"}
                </DialogTitle>
                <DialogContent>
                    <Stack spacing={2} sx={{ pt: 1, overflowWrap: "anywhere" }}>
                        <Typography variant="h6" component="p">
                            {selected?.licensePlate}
                        </Typography>
                        <Typography>Giờ vào: {dateTime(selected?.entryTime)}</Typography>
                        <Typography>Giờ ra: {dateTime(selected?.exitTime)}</Typography>
                        <Typography>
                            Cổng vào: {gates.data?.items.find((g) => g.id === selected?.entryGateId)?.name ?? "—"}
                        </Typography>
                        <QueryState
                            pending={quote.isPending || detail.isPending}
                            error={quote.error ?? detail.error}
                            retry={() => {
                                void quote.refetch();
                                void detail.refetch();
                            }}
                        />
                        {quote.data && (
                            <Typography>
                                Phí ước tính: {money(quote.data.feeVnd)} - {quote.data.durationMinutes} phút
                            </Typography>
                        )}
                        {selected?.finalFeeVnd != null && (
                            <Typography>Phí đã chốt: {money(selected.finalFeeVnd)}</Typography>
                        )}
                        {detail.data && (
                            <>
                                <Typography variant="subtitle1" component="h3">
                                    Thanh toán
                                </Typography>
                                {detail.data.payments.length ? (
                                    detail.data.payments.map((payment) => (
                                        <Typography key={payment.id}>
                                            {money(payment.amountVnd)} - {labels[payment.status]} -{" "}
                                            {labels[payment.method] ?? payment.method} -{" "}
                                            {dateTime(payment.processedAt ?? payment.createdAt)}
                                        </Typography>
                                    ))
                                ) : (
                                    <Typography color="text.secondary">Chưa có thanh toán.</Typography>
                                )}
                                <Typography variant="subtitle1" component="h3">
                                    Bằng chứng nhận diện
                                </Typography>
                                <Typography>
                                    Xe vào:{" "}
                                    {detail.data.entryEvidence
                                        ? `${detail.data.entryEvidence.plateNumber ?? "Không rõ biển số"} - ${dateTime(detail.data.entryEvidence.capturedAt)} - ${detail.data.entryEvidence.verified ? "Đã xác minh" : "Chưa xác minh"}`
                                        : "Không có"}
                                </Typography>
                                <Typography>
                                    Xe ra:{" "}
                                    {detail.data.exitEvidence
                                        ? `${detail.data.exitEvidence.plateNumber ?? "Không rõ biển số"} - ${dateTime(detail.data.exitEvidence.capturedAt)} - ${detail.data.exitEvidence.verified ? "Đã xác minh" : "Chưa xác minh"}`
                                        : "Không có"}
                                </Typography>
                                <Typography variant="subtitle1" component="h3">
                                    Nhật ký thao tác
                                </Typography>
                                {detail.data.auditLogs.length ? (
                                    detail.data.auditLogs.map((log) => (
                                        <Typography key={log.id}>
                                            {labels[log.action] ?? log.action} - {log.actorUsername ?? "Hệ thống"} -{" "}
                                            {dateTime(log.createdAt)}
                                            {log.reason ? ` - ${log.reason}` : ""}
                                        </Typography>
                                    ))
                                ) : (
                                    <Typography color="text.secondary">Chưa có nhật ký.</Typography>
                                )}
                            </>
                        )}
                        {action === "exit" && (
                            <TextField
                                required
                                select
                                label="Cổng ra được xác minh thủ công"
                                value={exitGateId}
                                onChange={(e) => setExitGateId(e.target.value)}
                            >
                                {gates.data?.items
                                    .filter((g) => g.type !== "ENTRY")
                                    .map((g) => (
                                        <MenuItem key={g.id} value={g.id}>
                                            {g.name}
                                        </MenuItem>
                                    ))}
                            </TextField>
                        )}
                        {action === "exit" && (
                            <TextField
                                required
                                label="Lý do xác minh thủ công"
                                value={reason}
                                onChange={(e) => setReason(e.target.value)}
                            />
                        )}
                        {action && (
                            <Alert severity="warning">
                                Chỉ xác nhận sau khi kiểm tra thực tế. Thao tác được ghi nhận với tài khoản hiện tại.
                            </Alert>
                        )}
                        {update.error && <Alert severity="error">{update.error.message}</Alert>}
                        {update.isSuccess && <Alert severity="success">Đã cập nhật phiên đỗ xe.</Alert>}
                    </Stack>
                </DialogContent>
                <DialogActions>
                    <Button
                        onClick={() => {
                            setSelectedId(undefined);
                            setAction(undefined);
                        }}
                    >
                        Đóng
                    </Button>
                    {action && (
                        <Button
                            variant="contained"
                            disabled={
                                update.isPending || (action === "exit" && (!exitGateId || reason.trim().length < 3))
                            }
                            onClick={() => update.mutate()}
                        >
                            {update.isPending ? "Đang xác nhận…" : "Xác nhận"}
                        </Button>
                    )}
                </DialogActions>
            </Dialog>
        </Page>
    );
}
