import { useState } from "react";
import AddIcon from "@mui/icons-material/Add";
import BlockIcon from "@mui/icons-material/Block";
import DeleteIcon from "@mui/icons-material/Delete";
import EditIcon from "@mui/icons-material/Edit";
import HistoryIcon from "@mui/icons-material/History";
import VisibilityIcon from "@mui/icons-material/Visibility";
import { useSearchParams, Link } from "react-router-dom";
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
    const [disableId, setDisableId] = useState<string>();
    const [detailId, setDetailId] = useState<string>();
    const [deleteTarget, setDeleteTarget] = useState<{ id: string; licensePlate: string }>();
    const [tagCode, setTagCode] = useState("");
    const query = useQuery({
        queryKey: ["vehicles", search, status, page],
        queryFn: () => api.vehicles.list.query({ search, page, status: status || undefined }),
    });
    const detail = useQuery({
        queryKey: ["vehicle", detailId],
        queryFn: () => api.vehicles.get.query({ id: detailId! }),
        enabled: !!detailId,
    });
    const save = useMutation({
        mutationFn: () =>
            api.vehicles.save.mutate({
                id,
                licensePlate,
                ownerName,
                ownerPhone,
                vehicleType,
            }),
        onSuccess: async () => {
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
    const remove = useMutation({
        mutationFn: (id: string) => api.vehicles.remove.mutate({ id }),
        onSuccess: async () => {
            setDeleteTarget(undefined);
            if (page > 1 && query.data?.items.length === 1) setPage(page - 1);
            await refresh();
        },
    });
    const dissociateTag = useMutation({
        mutationFn: (input: { vehicleId: string; tagId: string }) => api.vehicles.dissociateTag.mutate(input),
        onSuccess: () => refresh(),
    });
    const associateTag = useMutation({
        mutationFn: () => api.vehicles.associateTag.mutate({ vehicleId: detailId!, tagCode: tagCode.trim() }),
        onSuccess: async () => {
            setTagCode("");
            await refresh();
        },
    });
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
                            save.reset();
                            setEditing(true);
                        }}
                    >
                        Thêm xe
                    </Button>
                )
            }
        >
            <Stack direction={{ xs: "column", sm: "row" }} spacing={2} useFlexGap sx={{ flexWrap: "wrap" }}>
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
                    label="Danh sách xe đăng ký"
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
                                        associateTag.reset();
                                        dissociateTag.reset();
                                        setDetailId(v.id);
                                    }}
                                >
                                    {v.licensePlate}
                                </Button>
                            ),
                        },
                        { label: "Loại xe", render: (v) => labels[v.vehicleType] },
                        { label: "Chủ xe", render: (v) => v.ownerName || "Chưa cung cấp" },
                        {
                            label: "Tài khoản sở hữu",
                            render: (v) =>
                                v.ownerAccount
                                    ? `${v.ownerAccount.fullName} (@${v.ownerAccount.username})`
                                    : "Chưa liên kết",
                        },
                        { label: "Điện thoại", render: (v) => v.ownerPhone || "—" },
                        { label: "Trạng thái", render: (v) => <Status value={v.status} /> },
                        {
                            label: "Thao tác",
                            render: (v) => (
                                <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: "wrap" }}>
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
                                            <Button
                                                color="error"
                                                startIcon={<DeleteIcon />}
                                                onClick={() => {
                                                    remove.reset();
                                                    setDeleteTarget({ id: v.id, licensePlate: v.licensePlate });
                                                }}
                                            >
                                                Xóa xe
                                            </Button>
                                        </>
                                    )}
                                </Stack>
                            ),
                        },
                    ]}
                />
            )}
            <Dialog open={editing} onClose={() => setEditing(false)} fullWidth maxWidth="sm">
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
                            {save.error && <Alert severity="error">{save.error.message}</Alert>}
                        </Stack>
                    </DialogContent>
                    <DialogActions>
                        <Button onClick={() => setEditing(false)}>Hủy</Button>
                        <Button type="submit" variant="contained" disabled={save.isPending}>
                            {save.isPending ? "Đang lưu…" : "Lưu xe"}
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
            <Dialog open={!!deleteTarget} onClose={() => !remove.isPending && setDeleteTarget(undefined)}>
                <DialogTitle>Xóa xe {deleteTarget?.licensePlate}?</DialogTitle>
                <DialogContent>
                    Thao tác này cũng gỡ các thẻ RFID của xe. Xe đã có phiên gửi không thể xóa.
                    {remove.error && <Alert severity="error">{remove.error.message}</Alert>}
                </DialogContent>
                <DialogActions>
                    <Button disabled={remove.isPending} onClick={() => setDeleteTarget(undefined)}>
                        Hủy
                    </Button>
                    <Button
                        color="error"
                        variant="contained"
                        disabled={remove.isPending || !deleteTarget}
                        onClick={() => deleteTarget && remove.mutate(deleteTarget.id)}
                    >
                        Xác nhận xóa
                    </Button>
                </DialogActions>
            </Dialog>
            <Dialog
                open={!!detailId}
                onClose={() => {
                    if (!associateTag.isPending && !dissociateTag.isPending) setDetailId(undefined);
                }}
                fullWidth
            >
                <DialogTitle>Chi tiết xe</DialogTitle>
                <DialogContent>
                    <QueryState pending={detail.isPending} error={detail.error} retry={detail.refetch} />
                    {detail.data && (
                        <Stack spacing={2} sx={{ pt: 1, overflowWrap: "anywhere" }}>
                            <Typography>
                                {detail.data.licensePlate} - {labels[detail.data.vehicleType]}
                            </Typography>
                            <Typography>Chủ xe: {detail.data.ownerName || "Chưa cung cấp"}</Typography>
                            <Typography>Thẻ RFID</Typography>
                            {detail.data.rfidTags.length === 0 && <Typography>Chưa liên kết thẻ</Typography>}
                            {detail.data.rfidTags.map((tag) => (
                                <Stack key={tag.id} direction="row" alignItems="center" justifyContent="space-between">
                                    <Typography>{tag.tagCode}</Typography>
                                    {canWrite && (
                                        <Button
                                            color="error"
                                            disabled={dissociateTag.isPending || associateTag.isPending}
                                            onClick={() => {
                                                associateTag.reset();
                                                dissociateTag.mutate({ vehicleId: tag.vehicleId, tagId: tag.id });
                                            }}
                                        >
                                            Gỡ thẻ
                                        </Button>
                                    )}
                                </Stack>
                            ))}
                            <Status value={detail.data.status} />
                            {canWrite && (
                                <Stack
                                    component="form"
                                    direction={{ xs: "column", sm: "row" }}
                                    sx={{ gap: 1 }}
                                    onSubmit={(event) => {
                                        event.preventDefault();
                                        dissociateTag.reset();
                                        associateTag.mutate();
                                    }}
                                >
                                    <TextField
                                        required
                                        label="Mã thẻ RFID"
                                        value={tagCode}
                                        onChange={(event) => setTagCode(event.target.value)}
                                        slotProps={{ htmlInput: { maxLength: 64 } }}
                                    />
                                    <Button
                                        type="submit"
                                        variant="contained"
                                        disabled={associateTag.isPending || dissociateTag.isPending || !tagCode.trim()}
                                    >
                                        {associateTag.isPending ? "Đang liên kết…" : "Liên kết thẻ"}
                                    </Button>
                                </Stack>
                            )}
                            {associateTag.error && <Alert severity="error">{associateTag.error.message}</Alert>}
                            {associateTag.isSuccess && <Alert severity="success">Đã liên kết thẻ RFID.</Alert>}
                            {dissociateTag.error && <Alert severity="error">{dissociateTag.error.message}</Alert>}
                            {dissociateTag.isSuccess && <Alert severity="success">Đã gỡ thẻ RFID.</Alert>}
                        </Stack>
                    )}
                </DialogContent>
                <DialogActions>
                    <Button
                        disabled={associateTag.isPending || dissociateTag.isPending}
                        onClick={() => setDetailId(undefined)}
                    >
                        Đóng
                    </Button>
                </DialogActions>
            </Dialog>
        </Page>
    );
}
