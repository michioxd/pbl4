import { useState } from "react";
import AddIcon from "@mui/icons-material/Add";
import DeleteIcon from "@mui/icons-material/Delete";
import EditIcon from "@mui/icons-material/Edit";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
    Alert,
    Box,
    Button,
    Dialog,
    DialogActions,
    DialogContent,
    DialogTitle,
    LinearProgress,
    MenuItem,
    Stack,
    TextField,
    Typography,
} from "@mui/material";
import { api, refresh } from "../../services/api";
import { Page, Panel, QueryState, Status } from "../../shared/ui";
import { labels } from "../../shared/format";
import { ZoneDialog } from "./ZoneDialog";

export function ParkingPage({ canEdit = false }: { canEdit?: boolean }) {
    const [status, setStatus] = useState("");
    const [zone, setZone] = useState("");
    const parking = useQuery({ queryKey: ["parking"], queryFn: () => api.parking.get.query() });

    const [zoneEditor, setZoneEditor] = useState<{ id: string; name: string; floor: number } | null | undefined>();
    const [removeZoneId, setRemoveZoneId] = useState<string>();
    const deleteZone = useMutation({
        mutationFn: () => api.parking.removeZone.mutate({ id: removeZoneId! }),
        onSuccess: async () => {
            if (zone === removeZoneId) setZone("");
            setRemoveZoneId(undefined);
            await refresh();
        },
    });
    const [adding, setAdding] = useState(false);
    const [zoneId, setZoneId] = useState("");
    const [code, setCode] = useState("");
    const [vehicleType, setVehicleType] = useState<"CAR" | "MOTORBIKE" | "TRUCK" | "BUS" | "OTHER">("CAR");
    const [removeId, setRemoveId] = useState<string>();
    const add = useMutation({
        mutationFn: () => api.parking.addSpace.mutate({ zoneId, code, vehicleType }),
        onSuccess: async () => {
            setAdding(false);
            setCode("");
            await refresh();
        },
    });
    const remove = useMutation({
        mutationFn: () => api.parking.removeSpace.mutate({ id: removeId! }),
        onSuccess: async () => {
            setRemoveId(undefined);
            await refresh();
        },
    });
    return (
        <Page
            title="Bãi đỗ xe"
            description="Các chỗ đỗ tự sắp xếp theo khu vực. Chỉ quản trị viên được quản lý khu vực và chỗ đỗ."
            action={
                canEdit && (
                    <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: "wrap" }}>
                        <Button
                            variant="outlined"
                            startIcon={<AddIcon />}
                            disabled={!parking.data}
                            onClick={() => setZoneEditor(null)}
                        >
                            Thêm khu vực
                        </Button>
                        <Button
                            variant="contained"
                            startIcon={<AddIcon />}
                            disabled={!parking.data?.zones.length}
                            onClick={() => {
                                setZoneId(zone || parking.data?.zones[0]?.id || "");
                                add.reset();
                                setAdding(true);
                            }}
                        >
                            Thêm chỗ đỗ
                        </Button>
                    </Stack>
                )
            }
        >
            <QueryState pending={parking.isPending} error={parking.error} retry={parking.refetch} />
            {parking.data && (
                <Stack spacing={2}>
                    <LinearProgress
                        aria-label="Tỷ lệ sử dụng chỗ đỗ"
                        variant="determinate"
                        value={
                            parking.data.occupancy.total
                                ? (parking.data.occupancy.occupied / parking.data.occupancy.total) * 100
                                : 0
                        }
                    />
                    <Stack direction={{ xs: "column", sm: "row" }} spacing={2} useFlexGap sx={{ flexWrap: "wrap" }}>
                        <TextField
                            select
                            size="small"
                            label="Khu vực"
                            value={zone}
                            onChange={(e) => setZone(e.target.value)}
                            sx={{ minWidth: 180 }}
                        >
                            <MenuItem value="">Tất cả khu vực</MenuItem>
                            {parking.data.zones.map((item) => (
                                <MenuItem key={item.id} value={item.id}>
                                    {item.name}
                                </MenuItem>
                            ))}
                        </TextField>
                        <TextField
                            select
                            size="small"
                            label="Tình trạng chỗ đỗ"
                            value={status}
                            onChange={(e) => setStatus(e.target.value)}
                            sx={{ minWidth: 180 }}
                        >
                            <MenuItem value="">Tất cả</MenuItem>
                            {["AVAILABLE", "OCCUPIED", "RESERVED", "MAINTENANCE"].map((item) => (
                                <MenuItem key={item} value={item}>
                                    {labels[item]}
                                </MenuItem>
                            ))}
                        </TextField>
                    </Stack>
                    {parking.data.zones
                        .filter((item) => !zone || item.id === zone)
                        .map((item) => (
                            <Panel key={item.id} title={item.name}>
                                <Stack
                                    direction="row"
                                    sx={{
                                        alignItems: "center",
                                        justifyContent: "space-between",
                                        flexWrap: "wrap",
                                        gap: 1,
                                        mb: 2,
                                    }}
                                >
                                    <Typography variant="body2" color="text.secondary">
                                        Tầng {item.floor} -{" "}
                                        {parking.data.spaces.filter((space) => space.zoneId === item.id).length} chỗ đỗ
                                    </Typography>
                                    {canEdit && (
                                        <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: "wrap" }}>
                                            <Button
                                                size="small"
                                                startIcon={<EditIcon />}
                                                onClick={() => setZoneEditor(item)}
                                            >
                                                Sửa khu vực
                                            </Button>
                                            <Button
                                                size="small"
                                                color="error"
                                                startIcon={<DeleteIcon />}
                                                disabled={parking.data.spaces.some((space) => space.zoneId === item.id)}
                                                onClick={() => {
                                                    deleteZone.reset();
                                                    setRemoveZoneId(item.id);
                                                }}
                                            >
                                                Xóa khu vực
                                            </Button>
                                        </Stack>
                                    )}
                                </Stack>
                                {!parking.data.spaces.some(
                                    (space) => space.zoneId === item.id && (!status || space.status === status),
                                ) && (
                                    <Typography variant="body2" color="text.secondary" role="status">
                                        Không có chỗ đỗ phù hợp trong khu vực này.
                                    </Typography>
                                )}
                                <Box
                                    sx={{
                                        display: "grid",
                                        gridTemplateColumns: "repeat(auto-fill, minmax(120px, 1fr))",
                                        gap: 2,
                                    }}
                                >
                                    {parking.data.spaces
                                        .filter(
                                            (space) => space.zoneId === item.id && (!status || space.status === status),
                                        )
                                        .map((space) => (
                                            <Box
                                                key={space.id}
                                                sx={{
                                                    p: 1.5,
                                                    border: 1,
                                                    borderColor: "divider",
                                                    borderRadius: 1,
                                                    bgcolor:
                                                        space.status === "OCCUPIED"
                                                            ? "action.selected"
                                                            : "background.paper",
                                                }}
                                            >
                                                <Typography variant="subtitle2" sx={{ mb: 1 }}>
                                                    {space.code}
                                                </Typography>
                                                <Status value={space.status} />
                                                <Typography variant="caption" sx={{ display: "block", mt: 1 }}>
                                                    {labels[space.vehicleType]}
                                                </Typography>
                                                {canEdit && (
                                                    <Button
                                                        size="small"
                                                        color="error"
                                                        startIcon={<DeleteIcon />}
                                                        disabled={space.status !== "AVAILABLE"}
                                                        onClick={() => {
                                                            remove.reset();
                                                            setRemoveId(space.id);
                                                        }}
                                                    >
                                                        Xóa chỗ
                                                    </Button>
                                                )}
                                            </Box>
                                        ))}
                                </Box>
                            </Panel>
                        ))}
                    {!parking.data.spaces.length && <Typography>Chưa có chỗ đỗ.</Typography>}
                </Stack>
            )}
            <Dialog open={adding} onClose={() => setAdding(false)} fullWidth maxWidth="sm">
                <Stack
                    component="form"
                    onSubmit={(event) => {
                        event.preventDefault();
                        add.mutate();
                    }}
                >
                    <DialogTitle>Thêm chỗ đỗ</DialogTitle>
                    <DialogContent>
                        <Stack spacing={2} sx={{ pt: 1 }}>
                            <TextField
                                required
                                select
                                label="Khu vực"
                                value={zoneId}
                                onChange={(event) => setZoneId(event.target.value)}
                            >
                                {parking.data?.zones.map((item) => (
                                    <MenuItem key={item.id} value={item.id}>
                                        {item.name}
                                    </MenuItem>
                                ))}
                            </TextField>
                            <TextField
                                autoFocus
                                required
                                label="Mã chỗ đỗ"
                                value={code}
                                onChange={(event) => setCode(event.target.value)}
                                slotProps={{ htmlInput: { maxLength: 32 } }}
                            />
                            <TextField
                                select
                                label="Loại xe"
                                value={vehicleType}
                                onChange={(event) => setVehicleType(event.target.value as typeof vehicleType)}
                            >
                                {["CAR", "MOTORBIKE", "TRUCK", "BUS", "OTHER"].map((value) => (
                                    <MenuItem key={value} value={value}>
                                        {labels[value]}
                                    </MenuItem>
                                ))}
                            </TextField>
                            {add.error && <Alert severity="error">{add.error.message}</Alert>}
                        </Stack>
                    </DialogContent>
                    <DialogActions>
                        <Button onClick={() => setAdding(false)}>Hủy</Button>
                        <Button type="submit" variant="contained" disabled={add.isPending || !zoneId || !code.trim()}>
                            {add.isPending ? "Đang thêm…" : "Thêm chỗ đỗ"}
                        </Button>
                    </DialogActions>
                </Stack>
            </Dialog>
            <Dialog open={!!removeId} onClose={() => setRemoveId(undefined)}>
                <DialogTitle>Xóa chỗ đỗ?</DialogTitle>
                <DialogContent>
                    Chỗ đỗ {parking.data?.spaces.find((item) => item.id === removeId)?.code} sẽ bị xóa khỏi bãi. Lịch sử
                    phiên đỗ vẫn được giữ lại.
                    {remove.error && (
                        <Alert severity="error" sx={{ mt: 2 }}>
                            {remove.error.message}
                        </Alert>
                    )}
                </DialogContent>
                <DialogActions>
                    <Button onClick={() => setRemoveId(undefined)}>Hủy</Button>
                    <Button color="error" disabled={remove.isPending} onClick={() => remove.mutate()}>
                        Xác nhận xóa
                    </Button>
                </DialogActions>
            </Dialog>
            {canEdit && zoneEditor !== undefined && (
                <ZoneDialog zone={zoneEditor} onClose={() => setZoneEditor(undefined)} />
            )}
            <Dialog open={!!removeZoneId} onClose={deleteZone.isPending ? undefined : () => setRemoveZoneId(undefined)}>
                <DialogTitle>Xóa khu vực?</DialogTitle>
                <DialogContent>
                    Khu vực {parking.data?.zones.find((item) => item.id === removeZoneId)?.name} sẽ bị xóa. Chỉ có thể
                    xóa khu vực không còn chỗ đỗ.
                    {deleteZone.error && (
                        <Alert severity="error" sx={{ mt: 2 }}>
                            {deleteZone.error.message}
                        </Alert>
                    )}
                </DialogContent>
                <DialogActions>
                    <Button disabled={deleteZone.isPending} onClick={() => setRemoveZoneId(undefined)}>
                        Hủy
                    </Button>
                    <Button color="error" disabled={deleteZone.isPending} onClick={() => deleteZone.mutate()}>
                        Xác nhận xóa
                    </Button>
                </DialogActions>
            </Dialog>
        </Page>
    );
}
