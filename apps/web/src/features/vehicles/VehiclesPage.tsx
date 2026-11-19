import { useEffect, useState } from "react";
import AddIcon from "@mui/icons-material/Add";
import BlockIcon from "@mui/icons-material/Block";
import CreditCardIcon from "@mui/icons-material/CreditCard";
import EditIcon from "@mui/icons-material/Edit";
import HistoryIcon from "@mui/icons-material/History";
import VisibilityIcon from "@mui/icons-material/Visibility";
import { useSearchParams, Link } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
    Alert,
    Button,
    Chip,
    CircularProgress,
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
import { labels } from "../../shared/format";

type VehicleType = "CAR" | "MOTORBIKE" | "TRUCK" | "BUS" | "OTHER";
export function VehiclesPage({ canWrite }: { canWrite: boolean }) {
    const [params] = useSearchParams();
    const [search, setSearch] = useState(params.get("q") ?? "");
    const [status, setStatus] = useState<"" | "ACTIVE" | "INACTIVE" | "BLACKLISTED">("");
    const [page, setPage] = useState(1);
    const [editing, setEditing] = useState(false);
    const [id, setId] = useState<string>();
    const [licensePlate, setPlate] = useState("");
    const [ownerName, setOwner] = useState("");
    const [ownerPhone, setPhone] = useState("");
    const [vehicleType, setType] = useState<VehicleType>("MOTORBIKE");
    const [formTagCode, setFormTagCode] = useState("");
    const [disableId, setDisableId] = useState<string>();
    const [detailId, setDetailId] = useState<string>();
    const [tagCode, setTagCode] = useState("");
    const [isScanningRfid, setIsScanningRfid] = useState(false);
    const [scanTarget, setScanTarget] = useState<"form" | "detail" | null>(null);
    const [scanStartedAt, setScanStartedAt] = useState(0);
    const [baselineRfidAt, setBaselineRfidAt] = useState<string | null>(null);
    const [scannedNotice, setScannedNotice] = useState<string | null>(null);

    const query = useQuery({
        queryKey: ["vehicles", search, status, page],
        queryFn: () => api.vehicles.list.query({ search, page, status: status || undefined }),
    });
    const detail = useQuery({
        queryKey: ["vehicle", detailId],
        queryFn: () => api.vehicles.get.query({ id: detailId! }),
        enabled: !!detailId,
    });
    const liveState = useQuery({
        queryKey: ["devices-live-state"],
        queryFn: () => api.devices.liveState.query(),
        enabled: editing || !!detailId,
        refetchInterval: isScanningRfid ? 600 : 2500,
    });

    const startScan = (target: "form" | "detail") => {
        setScannedNotice(null);
        setBaselineRfidAt(liveState.data?.lastRfidAt ?? null);
        setScanStartedAt(Date.now());
        setScanTarget(target);
        setIsScanningRfid(true);
        void api.vehicles.startRfidScan.mutate().catch(() => {});
    };

    const stopScan = () => {
        setIsScanningRfid(false);
        setScanTarget(null);
        void api.vehicles.cancelRfidScan.mutate().catch(() => {});
    };

    const closeEditDialog = () => {
        if (isScanningRfid) stopScan();
        setEditing(false);
    };

    const closeDetailDialog = () => {
        if (isScanningRfid) stopScan();
        setDetailId(undefined);
    };

    useEffect(() => {
        if (!isScanningRfid || !scanTarget) return;
        const uid = liveState.data?.lastRfidUid;
        const at = liveState.data?.lastRfidAt;
        if (!uid || !at || at === baselineRfidAt) return;
        const rfidTs = Date.parse(at);
        if (!Number.isFinite(rfidTs) || rfidTs < scanStartedAt - 2000) return;

        if (scanTarget === "form") {
            setFormTagCode(uid);
        } else {
            setTagCode(uid);
        }
        setIsScanningRfid(false);
        setScanTarget(null);
        setScannedNotice(`✔ Đã quét và tự động điền mã thẻ RFID: ${uid}`);
    }, [
        isScanningRfid,
        scanTarget,
        scanStartedAt,
        baselineRfidAt,
        liveState.data?.lastRfidUid,
        liveState.data?.lastRfidAt,
    ]);

    const save = useMutation({
        mutationFn: () =>
            api.vehicles.save.mutate({
                id,
                licensePlate,
                ownerName,
                ownerPhone,
                vehicleType,
                tagCode: formTagCode.trim() || undefined,
            }),
        onSuccess: async () => {
            if (isScanningRfid) stopScan();
            setEditing(false);
            await refresh();
        },
    });
    const disable = useMutation({
        mutationFn: () => api.vehicles.disable.mutate({ id: disableId! }),
        onSuccess: async () => {
            setDisableId(undefined);
            await refresh();
        },
    });
    const associateTag = useMutation({
        mutationFn: () => api.vehicles.associateTag.mutate({ vehicleId: detailId!, tagCode: tagCode.trim() }),
        onSuccess: async () => {
            if (isScanningRfid) stopScan();
            setTagCode("");
            setScannedNotice(null);
            await refresh();
        },
    });
    const recentUid = liveState.data?.lastRfidUid;
    return (
        <Page
            title="Quản lý xe"
            description="Thông tin xe đăng ký, chủ xe và thẻ RFID."
            action={
                canWrite && (
                    <Button
                        variant="contained"
                        startIcon={<AddIcon />}
                        onClick={() => {
                            setId(undefined);
                            setPlate("");
                            setOwner("");
                            setPhone("");
                            setType("MOTORBIKE");
                            setFormTagCode("");
                            setScannedNotice(null);
                            setIsScanningRfid(false);
                            setScanTarget(null);
                            save.reset();
                            setEditing(true);
                        }}
                    >
                        Thêm xe
                    </Button>
                )
            }
        >
            <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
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
                    select
                    size="small"
                    label="Trạng thái"
                    value={status}
                    sx={{ minWidth: 180 }}
                    onChange={(e) => {
                        setStatus(e.target.value as typeof status);
                        setPage(1);
                    }}
                >
                    <MenuItem value="">Tất cả</MenuItem>
                    {["ACTIVE", "INACTIVE", "BLACKLISTED"].map((s) => (
                        <MenuItem key={s} value={s}>
                            {labels[s]}
                        </MenuItem>
                    ))}
                </TextField>
            </Stack>
            <QueryState pending={query.isPending} error={query.error} retry={query.refetch} />
            {query.data && (
                <DataTable
                    rows={query.data.items}
                    page={page}
                    total={query.data.total}
                    onPage={setPage}
                    columns={[
                        {
                            label: "Biển số xe",
                            render: (v) => (
                                <Button
                                    startIcon={<VisibilityIcon />}
                                    onClick={() => {
                                        setTagCode("");
                                        setScannedNotice(null);
                                        setIsScanningRfid(false);
                                        setScanTarget(null);
                                        setDetailId(v.id);
                                    }}
                                >
                                    {v.licensePlate}
                                </Button>
                            ),
                        },
                        { label: "Loại xe", render: (v) => labels[v.vehicleType] },
                        {
                            label: "Thẻ RFID",
                            render: (v) =>
                                v.rfidTags?.length ? (
                                    <Stack direction="row" spacing={0.5} sx={{ flexWrap: "wrap", gap: 0.5 }}>
                                        {v.rfidTags.map((tag) => (
                                            <Chip key={tag} size="small" variant="outlined" label={tag} />
                                        ))}
                                    </Stack>
                                ) : (
                                    <Typography variant="caption" color="text.secondary">
                                        Chưa gắn thẻ
                                    </Typography>
                                ),
                        },
                        { label: "Chủ xe", render: (v) => v.ownerName || "Chưa cung cấp" },
                        { label: "Điện thoại", render: (v) => v.ownerPhone || "—" },
                        { label: "Trạng thái", render: (v) => <Status value={v.status} /> },
                        {
                            label: "Thao tác",
                            render: (v) => (
                                <Stack direction="row" spacing={1}>
                                    <Button
                                        component={Link}
                                        startIcon={<HistoryIcon />}
                                        to={`/history?plate=${encodeURIComponent(v.licensePlate)}`}
                                    >
                                        Lịch sử
                                    </Button>
                                    {canWrite && (
                                        <>
                                            <Button
                                                startIcon={<EditIcon />}
                                                onClick={() => {
                                                    setId(v.id);
                                                    setPlate(v.licensePlate);
                                                    setOwner(v.ownerName ?? "");
                                                    setPhone(v.ownerPhone ?? "");
                                                    setType(v.vehicleType);
                                                    setFormTagCode(v.rfidTags?.[0] ?? "");
                                                    setScannedNotice(null);
                                                    setIsScanningRfid(false);
                                                    setScanTarget(null);
                                                    save.reset();
                                                    setEditing(true);
                                                }}
                                            >
                                                Sửa
                                            </Button>
                                            <Button
                                                color="error"
                                                startIcon={<BlockIcon />}
                                                disabled={v.status !== "ACTIVE"}
                                                onClick={() => setDisableId(v.id)}
                                            >
                                                Vô hiệu hóa
                                            </Button>
                                        </>
                                    )}
                                </Stack>
                            ),
                        },
                    ]}
                />
            )}
            <Dialog open={editing} onClose={closeEditDialog} fullWidth maxWidth="sm">
                <Stack
                    component="form"
                    onSubmit={(e) => {
                        e.preventDefault();
                        save.mutate();
                    }}
                >
                    <DialogTitle>{id ? "Cập nhật xe" : "Thêm xe đăng ký"}</DialogTitle>
                    <DialogContent>
                        <Stack spacing={2} sx={{ pt: 1 }}>
                            <TextField
                                required
                                label="Biển số xe"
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
                                {["MOTORBIKE", "CAR", "TRUCK", "BUS", "OTHER"].map((t) => (
                                    <MenuItem key={t} value={t}>
                                        {labels[t]}
                                    </MenuItem>
                                ))}
                            </TextField>
                            <TextField
                                label="Tên chủ xe"
                                value={ownerName}
                                onChange={(e) => setOwner(e.target.value)}
                            />
                            <TextField
                                label="Số điện thoại"
                                value={ownerPhone}
                                onChange={(e) => setPhone(e.target.value)}
                            />
                            <Stack direction={{ xs: "column", sm: "row" }} spacing={1} sx={{ alignItems: { sm: "stretch" } }}>
                                <TextField
                                    fullWidth
                                    label="Mã thẻ RFID (Tùy chọn — nhập tay hoặc bấm Quét thẻ)"
                                    placeholder="VD: A1B2C3D4"
                                    value={formTagCode}
                                    onChange={(e) => setFormTagCode(e.target.value.toUpperCase())}
                                    slotProps={{ htmlInput: { maxLength: 64 } }}
                                />
                                <Button
                                    variant={isScanningRfid && scanTarget === "form" ? "contained" : "outlined"}
                                    color={isScanningRfid && scanTarget === "form" ? "warning" : "primary"}
                                    startIcon={
                                        isScanningRfid && scanTarget === "form" ? (
                                            <CircularProgress size={16} color="inherit" />
                                        ) : (
                                            <CreditCardIcon />
                                        )
                                    }
                                    onClick={() =>
                                        isScanningRfid && scanTarget === "form" ? stopScan() : startScan("form")
                                    }
                                    sx={{ whiteSpace: "nowrap" }}
                                >
                                    {isScanningRfid && scanTarget === "form" ? "Đang chờ quẹt thẻ… (Hủy)" : "Quét thẻ RFID"}
                                </Button>
                            </Stack>
                            {isScanningRfid && scanTarget === "form" && (
                                <Alert severity="info">
                                    Đang chờ quẹt thẻ trên đầu đọc RFID RC522… Hãy đưa thẻ lại gần đầu đọc để tự động điền mã.
                                </Alert>
                            )}
                            {scannedNotice && !isScanningRfid && (
                                <Alert severity="success" onClose={() => setScannedNotice(null)}>
                                    {scannedNotice}
                                </Alert>
                            )}
                            {recentUid && formTagCode !== recentUid && (
                                <Chip
                                    size="small"
                                    variant="outlined"
                                    color="primary"
                                    icon={<CreditCardIcon />}
                                    label={`Thẻ vừa quẹt gần nhất: ${recentUid} (Bấm để điền)`}
                                    onClick={() => {
                                        setFormTagCode(recentUid);
                                        setScannedNotice(`✔ Đã điền mã thẻ gần nhất: ${recentUid}`);
                                    }}
                                    sx={{ alignSelf: "flex-start" }}
                                />
                            )}
                            {save.error && <Alert severity="error">{save.error.message}</Alert>}
                        </Stack>
                    </DialogContent>
                    <DialogActions>
                        <Button onClick={closeEditDialog}>Hủy</Button>
                        <Button type="submit" variant="contained" disabled={save.isPending}>
                            Lưu xe
                        </Button>
                    </DialogActions>
                </Stack>
            </Dialog>
            <Dialog open={!!disableId} onClose={() => setDisableId(undefined)}>
                <DialogTitle>Vô hiệu hóa xe?</DialogTitle>
                <DialogContent>
                    Xe sẽ không còn được sử dụng để cấp quyền vào bãi tự động.
                    {disable.error && <Alert severity="error">{disable.error.message}</Alert>}
                </DialogContent>
                <DialogActions>
                    <Button onClick={() => setDisableId(undefined)}>Hủy</Button>
                    <Button color="error" disabled={disable.isPending} onClick={() => disable.mutate()}>
                        Xác nhận vô hiệu hóa
                    </Button>
                </DialogActions>
            </Dialog>
            <Dialog open={!!detailId} onClose={closeDetailDialog} fullWidth>
                <DialogTitle>Chi tiết xe</DialogTitle>
                <DialogContent>
                    <QueryState pending={detail.isPending} error={detail.error} retry={detail.refetch} />
                    {detail.data && (
                        <Stack spacing={2}>
                            <Typography>
                                {detail.data.licensePlate} - {labels[detail.data.vehicleType]}
                            </Typography>
                            <Typography>Chủ xe: {detail.data.ownerName || "Chưa cung cấp"}</Typography>
                            <Typography>
                                Thẻ RFID:{" "}
                                {detail.data.rfidTags.length
                                    ? detail.data.rfidTags.map((tag) => tag.tagCode).join(", ")
                                    : "Chưa liên kết thẻ"}
                            </Typography>
                            <Status value={detail.data.status} />
                            {canWrite && (
                                <Stack spacing={1.5}>
                                    <Stack
                                        component="form"
                                        direction={{ xs: "column", sm: "row" }}
                                        sx={{ gap: 1, alignItems: { sm: "stretch" } }}
                                        onSubmit={(event) => {
                                            event.preventDefault();
                                            associateTag.mutate();
                                        }}
                                    >
                                        <TextField
                                            required
                                            fullWidth
                                            label="Mã thẻ RFID"
                                            value={tagCode}
                                            onChange={(event) => setTagCode(event.target.value.toUpperCase())}
                                            slotProps={{ htmlInput: { maxLength: 128 } }}
                                        />
                                        <Button
                                            variant={isScanningRfid && scanTarget === "detail" ? "contained" : "outlined"}
                                            color={isScanningRfid && scanTarget === "detail" ? "warning" : "primary"}
                                            startIcon={
                                                isScanningRfid && scanTarget === "detail" ? (
                                                    <CircularProgress size={16} color="inherit" />
                                                ) : (
                                                    <CreditCardIcon />
                                                )
                                            }
                                            onClick={() =>
                                                isScanningRfid && scanTarget === "detail"
                                                    ? stopScan()
                                                    : startScan("detail")
                                            }
                                            sx={{ whiteSpace: "nowrap" }}
                                        >
                                            {isScanningRfid && scanTarget === "detail"
                                                ? "Đang chờ quẹt… (Hủy)"
                                                : "Quét thẻ RFID"}
                                        </Button>
                                        <Button
                                            type="submit"
                                            variant="contained"
                                            disabled={associateTag.isPending || !tagCode.trim()}
                                            sx={{ whiteSpace: "nowrap" }}
                                        >
                                            Liên kết thẻ
                                        </Button>
                                    </Stack>
                                    {isScanningRfid && scanTarget === "detail" && (
                                        <Alert severity="info">
                                            Đang chờ quẹt thẻ trên đầu đọc RFID RC522… Hãy đưa thẻ lại gần đầu đọc để tự động điền mã.
                                        </Alert>
                                    )}
                                    {scannedNotice && !isScanningRfid && (
                                        <Alert severity="success" onClose={() => setScannedNotice(null)}>
                                            {scannedNotice}
                                        </Alert>
                                    )}
                                    {recentUid && tagCode !== recentUid && (
                                        <Chip
                                            size="small"
                                            variant="outlined"
                                            color="primary"
                                            icon={<CreditCardIcon />}
                                            label={`Thẻ vừa quẹt gần nhất: ${recentUid} (Bấm để điền)`}
                                            onClick={() => {
                                                setTagCode(recentUid);
                                                setScannedNotice(`✔ Đã điền mã thẻ gần nhất: ${recentUid}`);
                                            }}
                                            sx={{ alignSelf: "flex-start" }}
                                        />
                                    )}
                                </Stack>
                            )}
                            {associateTag.error && <Alert severity="error">{associateTag.error.message}</Alert>}
                            {associateTag.isSuccess && <Alert severity="success">Đã liên kết thẻ RFID.</Alert>}
                        </Stack>
                    )}
                </DialogContent>
                <DialogActions>
                    <Button onClick={closeDetailDialog}>Đóng</Button>
                </DialogActions>
            </Dialog>
        </Page>
    );
}
