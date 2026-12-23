import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
    Alert,
    Box,
    Button,
    Chip,
    Dialog,
    DialogActions,
    DialogContent,
    DialogTitle,
    MenuItem,
    Stack,
    TextField,
    Typography,
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import DeleteIcon from "@mui/icons-material/Delete";
import EditIcon from "@mui/icons-material/Edit";
import { api, refresh } from "../../services/api";
import { DataTable, Page, Panel, QueryState, Status } from "../../shared/ui";
import { dateTime, errorMessage, labels, money } from "../../shared/format";
import { newIdempotencyKey, parseTopUpAmount, TOP_UP_PRESETS } from "./wallet";

type VehicleType = "CAR" | "MOTORBIKE" | "TRUCK" | "BUS" | "OTHER";
const VEHICLE_TYPES: VehicleType[] = ["MOTORBIKE", "CAR", "TRUCK", "BUS", "OTHER"];

export function CustomerOverviewPage() {
    const wallet = useQuery({
        queryKey: ["customer", "wallet", 1],
        queryFn: () => api.customer.wallet.query({ page: 1 }),
    });
    const active = useQuery({
        queryKey: ["customer", "sessions", "active"],
        queryFn: () => api.customer.mySessions.query({ page: 1, activeOnly: true }),
    });
    const vehicles = useQuery({ queryKey: ["customer", "vehicles"], queryFn: () => api.customer.myVehicles.query() });
    const failed = wallet.error ?? active.error ?? vehicles.error;
    if (!wallet.data || !active.data || !vehicles.data || failed)
        return (
            <QueryState
                pending={!failed}
                error={failed}
                retry={() => Promise.all([wallet.refetch(), active.refetch(), vehicles.refetch()])}
            />
        );
    const awaiting = active.data.items.filter((session) => session.status === "AWAITING_PAYMENT");
    return (
        <Page title="Tổng quan" description="Số dư ví và xe đang gửi trong bãi.">
            {awaiting.length > 0 && (
                <Alert severity="warning">
                    Có {awaiting.length} xe chờ thanh toán. Nếu số dư ví không đủ, vui lòng thanh toán tiền mặt với nhân
                    viên trực cổng ra.
                </Alert>
            )}
            <Box sx={{ display: "grid", gap: 2, gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr" } }}>
                <Panel title="Số dư ví">
                    <Typography variant="h4" component="p" sx={{ mb: 1 }}>
                        {money(wallet.data.balanceVnd)}
                    </Typography>
                    <Button component={Link} to="/me/wallet" size="small">
                        Nạp tiền
                    </Button>
                </Panel>
                <Panel title="Xe đã đăng ký">
                    <Typography variant="h4" component="p" sx={{ mb: 1 }}>
                        {vehicles.data.length}
                    </Typography>
                    <Button component={Link} to="/me/vehicles" size="small">
                        Quản lý xe
                    </Button>
                </Panel>
            </Box>
            <Typography variant="subtitle2" component="h2">
                Xe đang gửi
            </Typography>
            <SessionTable rows={active.data.items} />
        </Page>
    );
}

type SessionRow = Awaited<ReturnType<typeof api.customer.mySessions.query>>["items"][number];

function SessionTable({
    rows,
    page,
    total,
    onPage,
}: {
    rows: SessionRow[];
    page?: number;
    total?: number;
    onPage?: (page: number) => void;
}) {
    return (
        <DataTable
            rows={rows}
            page={page}
            total={total}
            onPage={onPage}
            columns={[
                { label: "Biển số", render: (s) => s.licensePlate },
                { label: "Chỗ đỗ", render: (s) => (s.spaceCode ? `${s.spaceCode} (${s.zoneName ?? "—"})` : "—") },
                { label: "Giờ vào", render: (s) => dateTime(s.entryTime) },
                { label: "Giờ ra", render: (s) => dateTime(s.exitTime) },
                { label: "Trạng thái", render: (s) => <Status value={s.status} /> },
                { label: "Phí", render: (s) => (s.finalFeeVnd === null ? "—" : money(s.finalFeeVnd)) },
                { label: "Thanh toán", render: (s) => <Status value={s.paymentStatus} /> },
            ]}
        />
    );
}

export function CustomerHistoryPage() {
    const [page, setPage] = useState(1);
    const query = useQuery({
        queryKey: ["customer", "sessions", page],
        queryFn: () => api.customer.mySessions.query({ page }),
    });
    return (
        <Page title="Lịch sử gửi xe" description="Các lượt gửi của xe bạn đã đăng ký.">
            {query.data ? (
                <SessionTable rows={query.data.items} page={page} total={query.data.total} onPage={setPage} />
            ) : (
                <QueryState pending={query.isPending} error={query.error} retry={query.refetch} />
            )}
        </Page>
    );
}

export function CustomerVehiclesPage() {
    const query = useQuery({ queryKey: ["customer", "vehicles"], queryFn: () => api.customer.myVehicles.query() });
    const [dialogOpen, setDialogOpen] = useState(false);
    const [id, setId] = useState<string>();
    const [licensePlate, setPlate] = useState("");
    const [vehicleType, setType] = useState<VehicleType>("MOTORBIKE");
    const [removing, setRemoving] = useState<{ id: string; licensePlate: string }>();
    const save = useMutation({
        mutationFn: () =>
            id
                ? api.customer.updateVehicle.mutate({ id, licensePlate, vehicleType })
                : api.customer.addVehicle.mutate({ licensePlate, vehicleType }),
        onSuccess: async () => {
            setDialogOpen(false);
            await refresh();
        },
    });
    const remove = useMutation({
        mutationFn: () => api.customer.removeVehicle.mutate({ id: removing!.id }),
        onSuccess: async () => {
            setRemoving(undefined);
            await refresh();
        },
    });
    const openDialog = (vehicle?: { id: string; licensePlate: string; vehicleType: VehicleType }) => {
        setId(vehicle?.id);
        setPlate(vehicle?.licensePlate ?? "");
        setType(vehicle?.vehicleType ?? "MOTORBIKE");
        save.reset();
        setDialogOpen(true);
    };
    return (
        <Page
            title="Xe của tôi"
            description="Phí gửi xe được trừ vào ví khi ra cổng nếu số dư đủ."
            action={
                <Button variant="contained" startIcon={<AddIcon />} onClick={() => openDialog()}>
                    Thêm xe
                </Button>
            }
        >
            {query.data ? (
                <DataTable
                    rows={query.data}
                    columns={[
                        { label: "Biển số", render: (v) => v.licensePlate },
                        { label: "Loại xe", render: (v) => labels[v.vehicleType] },
                        { label: "Trạng thái", render: (v) => <Status value={v.status} /> },
                        { label: "Ngày thêm", render: (v) => dateTime(v.createdAt) },
                        {
                            label: "Thao tác",
                            render: (v) => (
                                <Stack direction="row" spacing={1}>
                                    <Button size="small" startIcon={<EditIcon />} onClick={() => openDialog(v)}>
                                        Sửa
                                    </Button>
                                    <Button
                                        size="small"
                                        color="error"
                                        startIcon={<DeleteIcon />}
                                        onClick={() => {
                                            remove.reset();
                                            setRemoving(v);
                                        }}
                                    >
                                        Xóa
                                    </Button>
                                </Stack>
                            ),
                        },
                    ]}
                />
            ) : (
                <QueryState pending={query.isPending} error={query.error} retry={query.refetch} />
            )}
            <Dialog open={dialogOpen} onClose={() => setDialogOpen(false)} fullWidth maxWidth="xs">
                <form
                    onSubmit={(event) => {
                        event.preventDefault();
                        save.mutate();
                    }}
                >
                    <DialogTitle>{id ? "Sửa thông tin xe" : "Thêm xe"}</DialogTitle>
                    <DialogContent>
                        <Stack spacing={2} sx={{ mt: 1 }}>
                            <TextField
                                required
                                autoFocus
                                label="Biển số xe"
                                placeholder="43A-123.45"
                                value={licensePlate}
                                onChange={(e) => setPlate(e.target.value)}
                                slotProps={{ htmlInput: { maxLength: 20 } }}
                            />
                            <TextField
                                select
                                label="Loại xe"
                                value={vehicleType}
                                onChange={(e) => setType(e.target.value as VehicleType)}
                            >
                                {VEHICLE_TYPES.map((type) => (
                                    <MenuItem key={type} value={type}>
                                        {labels[type]}
                                    </MenuItem>
                                ))}
                            </TextField>
                            {save.error && <Alert severity="error">{errorMessage(save.error)}</Alert>}
                        </Stack>
                    </DialogContent>
                    <DialogActions>
                        <Button onClick={() => setDialogOpen(false)}>Hủy</Button>
                        <Button type="submit" variant="contained" disabled={save.isPending}>
                            Lưu
                        </Button>
                    </DialogActions>
                </form>
            </Dialog>
            <Dialog open={Boolean(removing)} onClose={() => setRemoving(undefined)} fullWidth maxWidth="xs">
                <DialogTitle>Xóa xe {removing?.licensePlate}?</DialogTitle>
                <DialogContent>
                    <Typography variant="body2">
                        Xe sẽ không còn trong danh sách và không được trừ phí vào ví nữa. Lịch sử gửi xe đã có vẫn được
                        giữ lại.
                    </Typography>
                    {remove.error && (
                        <Alert severity="error" sx={{ mt: 2 }}>
                            {errorMessage(remove.error)}
                        </Alert>
                    )}
                </DialogContent>
                <DialogActions>
                    <Button onClick={() => setRemoving(undefined)}>Hủy</Button>
                    <Button
                        color="error"
                        variant="contained"
                        disabled={remove.isPending}
                        onClick={() => remove.mutate()}
                    >
                        Xóa xe
                    </Button>
                </DialogActions>
            </Dialog>
        </Page>
    );
}

export function CustomerWalletPage() {
    const [page, setPage] = useState(1);
    const query = useQuery({
        queryKey: ["customer", "wallet", page],
        queryFn: () => api.customer.wallet.query({ page }),
    });
    const paymentConfig = useQuery({
        queryKey: ["customer", "paymentConfig"],
        queryFn: () => api.customer.paymentConfig.query(),
    });
    const sepayEnabled = Boolean(paymentConfig.data?.sepayEnabled);
    const [open, setOpen] = useState(false);
    const [amount, setAmount] = useState("");
    // Kept across retries of one attempt, so a lost response cannot credit the wallet twice.
    const [idempotencyKey, setIdempotencyKey] = useState("");
    const [amountError, setAmountError] = useState("");
    const [intentId, setIntentId] = useState<string | null>(null);
    const [copiedCode, setCopiedCode] = useState(false);
    const topUp = useMutation({
        mutationFn: (amountVnd: number) => api.customer.topUp.mutate({ amountVnd, idempotencyKey }),
        onSuccess: async () => {
            setOpen(false);
            setPage(1);
            await refresh();
        },
    });
    const createIntent = useMutation({
        mutationFn: (amountVnd: number) => api.customer.createTopUpIntent.mutate({ amountVnd }),
        onSuccess: (data) => {
            setIntentId(data.intentId);
            setCopiedCode(false);
        },
    });
    const intentQuery = useQuery({
        queryKey: ["customer", "topUpIntent", intentId],
        queryFn: () => api.customer.getTopUpIntent.query({ intentId: intentId! }),
        enabled: open && sepayEnabled && Boolean(intentId),
        refetchInterval: (q) => (q.state.data?.status === "PENDING" || !q.state.data ? 2000 : false),
        staleTime: 0,
    });
    useEffect(() => {
        if (intentQuery.data?.status === "COMPLETED") {
            setPage(1);
            void refresh();
        }
    }, [intentQuery.data?.status]);
    const activeIntent = intentQuery.data ?? createIntent.data;
    const resetTopUpDialog = () => {
        setAmount("");
        setAmountError("");
        setIdempotencyKey(newIdempotencyKey());
        setIntentId(null);
        setCopiedCode(false);
        topUp.reset();
        createIntent.reset();
    };
    return (
        <Page
            title="Ví"
            description={
                sepayEnabled
                    ? "Nạp tiền tự động qua chuyển khoản VietQR. Nếu số dư không đủ khi ra cổng, bạn có thể quét QR hoặc thanh toán tiền mặt."
                    : "Nếu số dư không đủ để trừ phí gửi xe, vui lòng thanh toán tiền mặt tại cổng ra."
            }
            action={
                <Button
                    variant="contained"
                    startIcon={<AddIcon />}
                    onClick={() => {
                        resetTopUpDialog();
                        setOpen(true);
                    }}
                >
                    Nạp tiền
                </Button>
            }
        >
            {query.data ? (
                <>
                    <Panel title="Số dư hiện tại">
                        <Typography variant="h4" component="p">
                            {money(query.data.balanceVnd)}
                        </Typography>
                    </Panel>
                    <DataTable
                        rows={query.data.items}
                        page={page}
                        total={query.data.total}
                        onPage={setPage}
                        columns={[
                            { label: "Thời gian", render: (t) => dateTime(t.createdAt) },
                            { label: "Loại", render: (t) => labels[t.type] },
                            { label: "Biển số", render: (t) => t.licensePlate ?? "—" },
                            {
                                label: "Số tiền",
                                render: (t) => (
                                    <Typography
                                        variant="body2"
                                        color={t.type === "CHARGE" ? "error.main" : "success.main"}
                                    >
                                        {t.type === "CHARGE" ? "−" : "+"}
                                        {money(t.amountVnd)}
                                    </Typography>
                                ),
                            },
                            { label: "Số dư sau", render: (t) => money(t.balanceAfterVnd) },
                        ]}
                    />
                </>
            ) : (
                <QueryState pending={query.isPending} error={query.error} retry={query.refetch} />
            )}
            <Dialog open={open} onClose={() => setOpen(false)} fullWidth maxWidth="xs">
                {sepayEnabled && intentId && activeIntent ? (
                    <>
                        <DialogTitle>Quét mã VietQR để nạp tiền</DialogTitle>
                        <DialogContent>
                            <Stack spacing={2} sx={{ mt: 1, alignItems: "center" }}>
                                {activeIntent.status === "COMPLETED" ? (
                                    <Alert severity="success" sx={{ width: "100%" }}>
                                        Đã nhận tiền và cộng vào ví thành công!
                                        {activeIntent.balanceVnd !== null && (
                                            <>
                                                {" "}
                                                Số dư mới: <strong>{money(activeIntent.balanceVnd)}</strong>
                                            </>
                                        )}
                                    </Alert>
                                ) : activeIntent.status === "EXPIRED" ? (
                                    <Alert severity="warning" sx={{ width: "100%" }}>
                                        Mã QR đã hết hạn. Vui lòng tạo mã mới.
                                    </Alert>
                                ) : (
                                    <>
                                        <Box
                                            component="img"
                                            src={activeIntent.qrUrl}
                                            alt="Mã VietQR nạp tiền vào ví"
                                            sx={{
                                                width: "100%",
                                                maxWidth: 240,
                                                aspectRatio: "1 / 1",
                                                objectFit: "contain",
                                                borderRadius: 1,
                                                border: 1,
                                                borderColor: "divider",
                                                bgcolor: "common.white",
                                                p: 0.5,
                                            }}
                                        />
                                        <Stack spacing={0.75} sx={{ width: "100%", overflowWrap: "anywhere" }}>
                                            <Typography variant="body2">
                                                Số tiền: <strong>{money(activeIntent.amountVnd)}</strong>
                                            </Typography>
                                            <Typography variant="body2">
                                                Ngân hàng: <strong>{activeIntent.bankCode}</strong>
                                            </Typography>
                                            <Typography variant="body2">
                                                Số tài khoản: <strong>{activeIntent.accountNumber}</strong>
                                            </Typography>
                                            {activeIntent.accountName && (
                                                <Typography variant="body2">
                                                    Chủ tài khoản: <strong>{activeIntent.accountName}</strong>
                                                </Typography>
                                            )}
                                            <Stack
                                                direction="row"
                                                spacing={1}
                                                sx={{ alignItems: "center", flexWrap: "wrap" }}
                                            >
                                                <Typography variant="body2">
                                                    Nội dung CK: <strong>{activeIntent.code}</strong>
                                                </Typography>
                                                <Button
                                                    size="small"
                                                    onClick={() => {
                                                        void navigator.clipboard
                                                            ?.writeText(activeIntent.code)
                                                            .then(() => setCopiedCode(true));
                                                    }}
                                                >
                                                    {copiedCode ? "Đã chép" : "Sao chép"}
                                                </Button>
                                            </Stack>
                                        </Stack>
                                        <Alert severity="info" sx={{ width: "100%" }}>
                                            Hệ thống đang tự động kiểm tra giao dịch. Số dư sẽ cập nhật ngay khi tiền
                                            vào tài khoản.
                                        </Alert>
                                        {intentQuery.error && (
                                            <Alert severity="error" sx={{ width: "100%" }}>
                                                {errorMessage(intentQuery.error)}
                                            </Alert>
                                        )}
                                    </>
                                )}
                            </Stack>
                        </DialogContent>
                        <DialogActions>
                            {activeIntent.status === "EXPIRED" && (
                                <Button
                                    onClick={() => {
                                        setIntentId(null);
                                        createIntent.reset();
                                    }}
                                >
                                    Tạo mã mới
                                </Button>
                            )}
                            <Button
                                variant={activeIntent.status === "COMPLETED" ? "contained" : "text"}
                                onClick={() => setOpen(false)}
                            >
                                Đóng
                            </Button>
                        </DialogActions>
                    </>
                ) : (
                    <form
                        noValidate
                        onSubmit={(event) => {
                            event.preventDefault();
                            const parsed = parseTopUpAmount(amount);
                            setAmountError(parsed.error ?? "");
                            if (parsed.amountVnd === undefined) return;
                            if (sepayEnabled) {
                                createIntent.mutate(parsed.amountVnd);
                            } else {
                                topUp.mutate(parsed.amountVnd);
                            }
                        }}
                    >
                        <DialogTitle>Nạp tiền vào ví</DialogTitle>
                        <DialogContent>
                            <Stack spacing={2} sx={{ mt: 1 }}>
                                <Alert severity="info">
                                    {sepayEnabled
                                        ? "Nhập số tiền cần nạp để tạo mã VietQR chuyển khoản."
                                        : "Đây là thanh toán mô phỏng, không phát sinh tiền thật."}
                                </Alert>
                                <Stack direction="row" sx={{ flexWrap: "wrap", gap: 1 }}>
                                    {TOP_UP_PRESETS.map((preset) => (
                                        <Chip
                                            key={preset}
                                            label={money(preset)}
                                            variant="outlined"
                                            onClick={() => setAmount(String(preset))}
                                        />
                                    ))}
                                </Stack>
                                <TextField
                                    required
                                    label="Số tiền (đ)"
                                    inputMode="numeric"
                                    value={amount}
                                    onChange={(e) => setAmount(e.target.value)}
                                    error={Boolean(amountError)}
                                    helperText={amountError}
                                />
                                {(topUp.error || createIntent.error) && (
                                    <Alert severity="error">{errorMessage(topUp.error ?? createIntent.error)}</Alert>
                                )}
                            </Stack>
                        </DialogContent>
                        <DialogActions>
                            <Button onClick={() => setOpen(false)}>Hủy</Button>
                            <Button
                                type="submit"
                                variant="contained"
                                disabled={topUp.isPending || createIntent.isPending}
                            >
                                {sepayEnabled
                                    ? createIntent.isPending
                                        ? "Đang tạo mã…"
                                        : "Tạo mã QR"
                                    : topUp.isPending
                                      ? "Đang nạp…"
                                      : "Nạp tiền"}
                            </Button>
                        </DialogActions>
                    </form>
                )}
            </Dialog>
        </Page>
    );
}
