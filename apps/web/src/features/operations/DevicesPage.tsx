import { useState } from "react";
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
import { dateTime, labels } from "../../shared/format";
const commands = {
    "barrier.status": "Kiểm tra cổng",
    "barrier.open": "Mở cổng",
    "barrier.close": "Đóng cổng",
    "rfid.read": "Đọc thẻ RFID",
    "vehicle.presence": "Kiểm tra xe",
    "display.show_message": "Hiển thị thông báo",
    "buzzer.beep": "Phát âm báo",
};
type Command = keyof typeof commands;
export function DevicesPage({ canWrite }: { canWrite: boolean }) {
    const [search, setSearch] = useState(""),
        [page, setPage] = useState(1),
        [deviceId, setDeviceId] = useState<string>(),
        [command, setCommand] = useState<Command>("barrier.status"),
        [confirm, setConfirm] = useState(false),
        [timeout, setTimeout] = useState(false);
    const devices = useQuery({
        queryKey: ["devices", search, page],
        queryFn: () => api.devices.list.query({ search, page }),
    });
    const device = devices.data?.items.find((d) => d.id === deviceId);
    const history = useQuery({
        queryKey: ["device-history", deviceId],
        queryFn: () => api.devices.history.query({ deviceId: deviceId!, page: 1 }),
        enabled: !!deviceId,
    });
    const send = useMutation({
        mutationFn: () =>
            api.devices.command.mutate({ deviceId: deviceId!, command, payload: { simulateTimeout: timeout } }),
        onSuccess: async () => {
            setConfirm(false);
            await refresh();
        },
    });
    return (
        <Page title="Quản lý thiết bị" description="Trạng thái, dữ liệu cảm biến và điều khiển mô phỏng.">
            <TextField
                size="small"
                label="Tìm thiết bị"
                value={search}
                onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(1);
                }}
                sx={{ maxWidth: 360 }}
            />
            <QueryState pending={devices.isPending} error={devices.error} retry={devices.refetch} />
            {devices.data && (
                <DataTable
                    rows={devices.data.items}
                    page={page}
                    total={devices.data.total}
                    onPage={setPage}
                    columns={[
                        {
                            label: "Tên",
                            render: (d) => (
                                <Button
                                    onClick={() => {
                                        setDeviceId(d.id);
                                        send.reset();
                                    }}
                                >
                                    {d.name}
                                </Button>
                            ),
                        },
                        { label: "Loại", render: (d) => labels[d.type] ?? "Thiết bị điều khiển" },
                        { label: "Số sê-ri", render: (d) => d.serialNumber || "—" },
                        { label: "Phiên bản phần mềm", render: (d) => d.firmwareVersion || "—" },
                        { label: "Trạng thái", render: (d) => <Status value={d.status} /> },
                        { label: "Lần cuối kết nối", render: (d) => dateTime(d.lastSeenAt) },
                    ]}
                />
            )}
            <Dialog open={!!deviceId} onClose={() => setDeviceId(undefined)} fullWidth maxWidth="md">
                <DialogTitle>{device?.name}</DialogTitle>
                <DialogContent>
                    <Stack spacing={2} sx={{ pt: 1 }}>
                        <Alert severity="info">
                            Mô phỏng: kết quả lệnh không xác nhận trạng thái hoặc an toàn phần cứng thực.
                        </Alert>
                        <Typography>
                            Chức năng:{" "}
                            {device?.capabilities.map((c) => commands[c as Command] ?? "Chức năng mở rộng").join(", ")}
                        </Typography>
                        {canWrite && (
                            <Stack direction={{ xs: "column", sm: "row" }} sx={{ gap: 1 }}>
                                <TextField
                                    select
                                    label="Lệnh mô phỏng"
                                    value={command}
                                    onChange={(e) => setCommand(e.target.value as Command)}
                                    sx={{ minWidth: 180 }}
                                >
                                    {Object.entries(commands)
                                        .filter(([key]) => device?.capabilities.includes(key))
                                        .map(([key, label]) => (
                                            <MenuItem key={key} value={key}>
                                                {label}
                                            </MenuItem>
                                        ))}
                                </TextField>
                                <TextField
                                    select
                                    label="Kết quả mô phỏng"
                                    value={timeout ? "timeout" : "success"}
                                    onChange={(e) => setTimeout(e.target.value === "timeout")}
                                    sx={{ minWidth: 180 }}
                                >
                                    <MenuItem value="success">Thành công</MenuItem>
                                    <MenuItem value="timeout">Hết thời gian chờ</MenuItem>
                                </TextField>
                                <Button
                                    variant="contained"
                                    disabled={send.isPending || !device?.capabilities.includes(command)}
                                    onClick={() => setConfirm(true)}
                                >
                                    Gửi lệnh
                                </Button>
                            </Stack>
                        )}
                        {send.error && <Alert severity="error">{send.error.message}</Alert>}
                        {send.data && (
                            <Alert severity={send.data.status === "COMPLETED" ? "success" : "warning"}>
                                {send.data.message}
                            </Alert>
                        )}
                        <QueryState pending={history.isPending} error={history.error} retry={history.refetch} />
                        {history.data && (
                            <>
                                <Typography variant="subtitle2">Lịch sử lệnh</Typography>
                                <DataTable
                                    rows={history.data.commands}
                                    columns={[
                                        {
                                            label: "Lệnh",
                                            render: (h) => commands[h.command as Command] ?? "Lệnh mở rộng",
                                        },
                                        { label: "Trạng thái", render: (h) => <Status value={h.status} /> },
                                        { label: "Thời gian", render: (h) => dateTime(h.createdAt) },
                                        { label: "Hết hạn", render: (h) => dateTime(h.expiresAt) },
                                    ]}
                                />
                                <Typography variant="subtitle2">Sự kiện và dữ liệu cảm biến gần đây</Typography>
                                <DataTable
                                    rows={history.data.events}
                                    columns={[
                                        {
                                            label: "Sự kiện",
                                            render: (e) =>
                                                e.eventType === "TELEMETRY"
                                                    ? "Dữ liệu cảm biến"
                                                    : e.eventType === "RFID_READ"
                                                      ? "Đọc thẻ RFID"
                                                      : "Lệnh mô phỏng",
                                        },
                                        { label: "Thời gian", render: (e) => dateTime(e.recordedAt) },
                                        {
                                            label: "Dữ liệu kỹ thuật",
                                            render: (e) => (
                                                <Typography variant="caption" component="code">
                                                    {JSON.stringify(e.payload)}
                                                </Typography>
                                            ),
                                        },
                                    ]}
                                />
                            </>
                        )}
                    </Stack>
                </DialogContent>
                <DialogActions>
                    <Button onClick={() => setDeviceId(undefined)}>Đóng</Button>
                </DialogActions>
            </Dialog>
            <Dialog open={confirm} onClose={() => setConfirm(false)}>
                <DialogTitle>Xác nhận lệnh mô phỏng</DialogTitle>
                <DialogContent>
                    {commands[command]} - {device?.name}. Không tác động thiết bị thật.
                </DialogContent>
                <DialogActions>
                    <Button onClick={() => setConfirm(false)}>Hủy</Button>
                    <Button disabled={send.isPending} onClick={() => send.mutate()}>
                        Xác nhận
                    </Button>
                </DialogActions>
            </Dialog>
        </Page>
    );
}
