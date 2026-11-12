import { useEffect, useState } from "react";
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
import { api, queryClient, realtimeApi, refresh } from "../../services/api";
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
        [barrier, setBarrier] = useState<"ENTRY" | "EXIT">("ENTRY"),
        [slotId, setSlotId] = useState("A-01"),
        [occupied, setOccupied] = useState(true),
        [rfidUid, setRfidUid] = useState("A1B2C3D4"),
        [rfidDirection, setRfidDirection] = useState<"ENTRY" | "EXIT">("ENTRY"),
        [lcdPreset, setLcdPreset] = useState("welcome"),
        [lcdLine1, setLcdLine1] = useState("PBL4 PARKING"),
        [lcdLine2, setLcdLine2] = useState("WELCOME"),
        [beepCount, setBeepCount] = useState(1),
        [confirm, setConfirm] = useState(false),
        [timeout, setTimeout] = useState(false);
    const devices = useQuery({
        queryKey: ["devices", search, page],
        queryFn: () => api.devices.list.query({ search, page }),
    });
    useEffect(() => {
        const subscription = realtimeApi.devices.onUpdate.subscribe(undefined, {
            onData: () => void queryClient.invalidateQueries({ queryKey: ["devices"] }),
            onError: (error) => console.error("[tRPC] device subscription failed:", error),
        });
        return () => subscription.unsubscribe();
    }, []);
    const device = devices.data?.items.find((d) => d.id === deviceId);
    const mqttMode = devices.data?.mode === "mqtt";
    const history = useQuery({
        queryKey: ["device-history", deviceId],
        queryFn: () => api.devices.history.query({ deviceId: deviceId!, page: 1 }),
        enabled: !!deviceId,
    });
    const send = useMutation({
        mutationFn: () =>
            api.devices.command.mutate({
                deviceId: deviceId!,
                command,
                payload: { ...commandPayload(), ...(!mqttMode ? { simulateTimeout: timeout } : {}) },
            }),
        onSuccess: async () => {
            setConfirm(false);
            await refresh();
        },
    });
    const commandPayload = () => {
        if (command === "barrier.open" || command === "barrier.close" || command === "barrier.status")
            return { barrier };
        if (command === "vehicle.presence") return { slotId, occupied };
        if (command === "rfid.read") return { uid: rfidUid.trim().toUpperCase(), direction: rfidDirection };
        if (command === "display.show_message") return { line1: lcdLine1.slice(0, 16), line2: lcdLine2.slice(0, 16) };
        if (command === "buzzer.beep") return { count: beepCount };
        return {};
    };
    return (
        <Page
            title="Quản lý thiết bị"
            description={
                mqttMode
                    ? "Trạng thái, dữ liệu cảm biến và điều khiển thiết bị qua MQTT."
                    : "Trạng thái, dữ liệu cảm biến và điều khiển mô phỏng."
            }
        >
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
                    label="Danh sách thiết bị"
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
                        {device && device.reportedSlots.length > 0 && (
                            <>
                                <Typography variant="subtitle2" component="h3">
                                    Chỗ đỗ do thiết bị báo cáo ({device.reportedSlots.length})
                                </Typography>
                                <DataTable
                                    label="Chỗ đỗ do thiết bị báo cáo"
                                    rows={device.reportedSlots}
                                    columns={[
                                        { label: "Mã chỗ đỗ", render: (slot) => slot.id },
                                        { label: "Mã cảm biến", render: (slot) => slot.sensorId },
                                        {
                                            label: "Trạng thái",
                                            render: (slot) => (
                                                <Status value={slot.occupied ? "OCCUPIED" : "AVAILABLE"} />
                                            ),
                                        },
                                    ]}
                                />
                            </>
                        )}
                        <Typography>
                            Chức năng:{" "}
                            {device?.capabilities.map((c) => commands[c as Command] ?? "Chức năng mở rộng").join(", ")}
                        </Typography>
                        {canWrite && (
                            <Stack spacing={1.5}>
                                <TextField
                                    select
                                    label={mqttMode ? "Lệnh gửi đến thiết bị" : "Lệnh mô phỏng"}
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
                                {(command === "barrier.open" ||
                                    command === "barrier.close" ||
                                    command === "barrier.status") && (
                                    <TextField
                                        select
                                        label="Thanh chắn"
                                        value={barrier}
                                        onChange={(e) => setBarrier(e.target.value as "ENTRY" | "EXIT")}
                                    >
                                        <MenuItem value="ENTRY">Cổng vào</MenuItem>
                                        <MenuItem value="EXIT">Cổng ra</MenuItem>
                                    </TextField>
                                )}
                                {command === "vehicle.presence" && (
                                    <Stack
                                        direction={{ xs: "column", sm: "row" }}
                                        spacing={1}
                                        useFlexGap
                                        sx={{ flexWrap: "wrap" }}
                                    >
                                        <TextField
                                            label="Mã chỗ đỗ"
                                            value={slotId}
                                            onChange={(e) => setSlotId(e.target.value)}
                                        />
                                        <TextField
                                            select
                                            label="Trạng thái cảm biến"
                                            value={occupied ? "occupied" : "free"}
                                            onChange={(e) => setOccupied(e.target.value === "occupied")}
                                        >
                                            <MenuItem value="occupied">Có xe</MenuItem>
                                            <MenuItem value="free">Trống</MenuItem>
                                        </TextField>
                                    </Stack>
                                )}
                                {command === "rfid.read" && (
                                    <Stack
                                        direction={{ xs: "column", sm: "row" }}
                                        spacing={1}
                                        useFlexGap
                                        sx={{ flexWrap: "wrap" }}
                                    >
                                        <TextField
                                            label="Mã thẻ RFID"
                                            value={rfidUid}
                                            onChange={(e) => setRfidUid(e.target.value)}
                                        />
                                        <TextField
                                            select
                                            label="Hướng"
                                            value={rfidDirection}
                                            onChange={(e) => setRfidDirection(e.target.value as "ENTRY" | "EXIT")}
                                        >
                                            <MenuItem value="ENTRY">Vào</MenuItem>
                                            <MenuItem value="EXIT">Ra</MenuItem>
                                        </TextField>
                                    </Stack>
                                )}
                                {command === "display.show_message" && (
                                    <Stack spacing={1}>
                                        <TextField
                                            select
                                            label="Mẫu LCD"
                                            value={lcdPreset}
                                            onChange={(e) => {
                                                const value = e.target.value;
                                                setLcdPreset(value);
                                                if (value === "welcome") {
                                                    setLcdLine1("PBL4 PARKING");
                                                    setLcdLine2("WELCOME");
                                                } else if (value === "available") {
                                                    setLcdLine1("SLOT AVAILABLE");
                                                    setLcdLine2("PLEASE ENTER");
                                                } else if (value === "full") {
                                                    setLcdLine1("PARKING FULL");
                                                    setLcdLine2("SORRY");
                                                }
                                            }}
                                        >
                                            <MenuItem value="welcome">Chào mừng</MenuItem>
                                            <MenuItem value="available">Còn chỗ</MenuItem>
                                            <MenuItem value="full">Hết chỗ</MenuItem>
                                            <MenuItem value="custom">Tùy chọn</MenuItem>
                                        </TextField>
                                        <Stack
                                            direction={{ xs: "column", sm: "row" }}
                                            spacing={1}
                                            useFlexGap
                                            sx={{ flexWrap: "wrap" }}
                                        >
                                            <TextField
                                                label="Dòng 1 (tối đa 16 ký tự)"
                                                value={lcdLine1}
                                                slotProps={{ htmlInput: { maxLength: 16 } }}
                                                onChange={(e) => {
                                                    setLcdPreset("custom");
                                                    setLcdLine1(e.target.value);
                                                }}
                                            />
                                            <TextField
                                                label="Dòng 2 (tối đa 16 ký tự)"
                                                value={lcdLine2}
                                                slotProps={{ htmlInput: { maxLength: 16 } }}
                                                onChange={(e) => {
                                                    setLcdPreset("custom");
                                                    setLcdLine2(e.target.value);
                                                }}
                                            />
                                        </Stack>
                                    </Stack>
                                )}
                                {command === "buzzer.beep" && (
                                    <TextField
                                        type="number"
                                        label="Số lần phát âm báo"
                                        value={beepCount}
                                        slotProps={{ htmlInput: { min: 1, max: 10 } }}
                                        onChange={(e) =>
                                            setBeepCount(Math.min(10, Math.max(1, Number(e.target.value) || 1)))
                                        }
                                    />
                                )}
                                {!mqttMode && (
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
                                )}
                                <Button
                                    variant="contained"
                                    disabled={
                                        send.isPending ||
                                        !device?.capabilities.includes(command) ||
                                        (command === "rfid.read" && !rfidUid.trim()) ||
                                        (command === "vehicle.presence" && !slotId.trim())
                                    }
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
                                <Typography variant="subtitle2" component="h3">
                                    Lịch sử lệnh
                                </Typography>
                                <DataTable
                                    label="Lịch sử lệnh thiết bị"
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
                                <Typography variant="subtitle2" component="h3">
                                    Sự kiện và dữ liệu cảm biến gần đây
                                </Typography>
                                <DataTable
                                    label="Sự kiện và dữ liệu cảm biến gần đây"
                                    rows={history.data.events}
                                    columns={[
                                        {
                                            label: "Sự kiện",
                                            render: (e) =>
                                                e.eventType === "TELEMETRY"
                                                    ? "Dữ liệu cảm biến"
                                                    : e.eventType === "RFID_READ"
                                                      ? "Đọc thẻ RFID"
                                                      : mqttMode
                                                        ? "Lệnh MQTT"
                                                        : "Lệnh mô phỏng",
                                        },
                                        { label: "Thời gian", render: (e) => dateTime(e.recordedAt) },
                                        {
                                            label: "Dữ liệu kỹ thuật",
                                            render: (e) => (
                                                <Typography
                                                    variant="caption"
                                                    component="code"
                                                    sx={{ overflowWrap: "anywhere" }}
                                                >
                                                    {JSON.stringify(e.payload)}
                                                </Typography>
                                            ),
                                        },
                                    ]}
                                />
                            </>
                        )}
                        {device?.metadata !== undefined && device?.metadata !== null && (
                            <>
                                <Typography variant="subtitle2" component="h3">
                                    Trạng thái thời gian thực
                                </Typography>
                                <Typography
                                    component="code"
                                    variant="caption"
                                    sx={{
                                        whiteSpace: "pre-wrap",
                                        overflowWrap: "anywhere",
                                        m: 0,
                                        p: 1,
                                        fontFamily: "monospace, Courier New",
                                        bgcolor: "action.hover",
                                        borderRadius: 1,
                                        display: "block",
                                    }}
                                >
                                    {JSON.stringify(device.metadata, null, 2)}
                                </Typography>
                            </>
                        )}
                    </Stack>
                </DialogContent>
                <DialogActions>
                    <Button onClick={() => setDeviceId(undefined)}>Đóng</Button>
                </DialogActions>
            </Dialog>
            <Dialog open={confirm} onClose={() => setConfirm(false)}>
                <DialogTitle>{mqttMode ? "Xác nhận lệnh MQTT" : "Xác nhận lệnh mô phỏng"}</DialogTitle>
                <DialogContent>
                    {commands[command]} - {device?.name}.{" "}
                    {mqttMode ? "Lệnh sẽ được gửi đến thiết bị thật." : "Không tác động thiết bị thật."}
                </DialogContent>
                <DialogActions>
                    <Button onClick={() => setConfirm(false)}>Hủy</Button>
                    <Button disabled={send.isPending} onClick={() => send.mutate()}>
                        {send.isPending ? "Đang gửi lệnh…" : "Xác nhận"}
                    </Button>
                </DialogActions>
            </Dialog>
        </Page>
    );
}
