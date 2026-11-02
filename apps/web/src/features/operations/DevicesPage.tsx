import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
    Alert,
    Box,
    Button,
    Card,
    CardContent,
    Chip,
    Dialog,
    DialogActions,
    DialogContent,
    DialogTitle,
    Divider,
    Grid,
    MenuItem,
    Stack,
    TextField,
    Typography,
} from "@mui/material";
import RouterIcon from "@mui/icons-material/Router";
import LockOpenIcon from "@mui/icons-material/LockOpen";
import LockIcon from "@mui/icons-material/Lock";
import CreditCardIcon from "@mui/icons-material/CreditCard";
import TvIcon from "@mui/icons-material/Tv";
import SensorsIcon from "@mui/icons-material/Sensors";
import { api, queryClient, realtimeApi, refresh } from "../../services/api";
import { DataTable, Page, QueryState, Status } from "../../shared/ui";
import { dateTime, labels } from "../../shared/format";

const commands = {
    "barrier.open": "Mở thanh chắn (Barrier)",
    "barrier.close": "Đóng thanh chắn (Barrier)",
    "barrier.status": "Đồng bộ trạng thái cổng",
    "display.show_message": "Gửi thông điệp ra màn hình LCD",
    "rfid.read": "Quẹt thẻ RFID (Check-in / Check-out)",
    "vehicle.presence": "Đọc cảm biến hồng ngoại (IR)",
    "buzzer.beep": "Phát còi báo hiệu",
};
type Command = keyof typeof commands;

function LcdScreenPreview({
    title,
    address,
    lines,
}: {
    title: string;
    address: string;
    lines: [string, string, string, string];
}) {
    return (
        <Box
            sx={{
                bgcolor: "#0f291e",
                border: "3px solid #2e5c44",
                borderRadius: 2,
                p: 1.5,
                fontFamily: "'Courier New', Courier, monospace",
                color: "#69f0ae",
                boxShadow: "inset 0 0 12px rgba(0,0,0,0.7)",
            }}
        >
            <Stack direction="row" sx={{ justifyContent: "space-between", mb: 1, opacity: 0.85 }}>
                <Typography variant="caption" sx={{ color: "#a5d6a7", fontWeight: 700 }}>
                    {title}
                </Typography>
                <Typography variant="caption" sx={{ color: "#81c784", fontFamily: "monospace" }}>
                    I2C: {address} (20x4)
                </Typography>
            </Stack>
            <Box
                sx={{
                    bgcolor: "#091a12",
                    p: 1.2,
                    borderRadius: 1,
                    border: "1px solid rgba(105, 240, 174, 0.25)",
                }}
            >
                {lines.map((line, i) => (
                    <Typography
                        key={i}
                        sx={{
                            fontFamily: "'Courier New', Courier, monospace",
                            fontSize: "0.92rem",
                            fontWeight: 700,
                            letterSpacing: "0.08em",
                            lineHeight: 1.45,
                            whiteSpace: "pre",
                            color: "#69f0ae",
                            textShadow: "0 0 6px rgba(105, 240, 174, 0.45)",
                        }}
                    >
                        {(line || "").padEnd(20, " ").slice(0, 20)}
                    </Typography>
                ))}
            </Box>
        </Box>
    );
}

export function DevicesPage({ canWrite }: { canWrite: boolean }) {
    const [search, setSearch] = useState("");
    const [page, setPage] = useState(1);
    const [deviceId, setDeviceId] = useState<string>();
    const [command, setCommand] = useState<Command>("barrier.open");
    const [targetGate, setTargetGate] = useState<"ENTRY" | "EXIT">("ENTRY");
    const [rfidUid, setRfidUid] = useState("RFID-SEED-CAR-001");
    const [rfidPlate, setRfidPlate] = useState("");
    const [lcdLine1, setLcdLine1] = useState("=== THONG BAO ===");
    const [lcdLine2, setLcdLine2] = useState("BAI DO XE THONG MINH");
    const [lcdLine3, setLcdLine3] = useState("KHU VUC AN NINH CAO");
    const [lcdLine4, setLcdLine4] = useState("XIN CAM ON QUY KHACH");

    const devices = useQuery({
        queryKey: ["devices", search, page],
        queryFn: () => api.devices.list.query({ search, page }),
        refetchInterval: 3000,
    });

    const liveState = useQuery({
        queryKey: ["devices-live-state"],
        queryFn: () => api.devices.liveState.query(),
        refetchInterval: 2000,
    });

    const defaultDevice = devices.data?.items[0];
    const activeDeviceId = deviceId ?? defaultDevice?.id;
    const device = devices.data?.items.find((d) => d.id === activeDeviceId);

    const history = useQuery({
        queryKey: ["device-history", activeDeviceId],
        queryFn: () => api.devices.history.query({ deviceId: activeDeviceId!, page: 1 }),
        enabled: !!activeDeviceId,
        refetchInterval: 3000,
    });

    // Đồng bộ thời gian thực qua WebSocket tRPC (từ nhánh main)
    useEffect(() => {
        const subscription = realtimeApi.devices.onUpdate.subscribe(undefined, {
            onData: (update) => {
                void queryClient.invalidateQueries({ queryKey: ["devices"] });
                void queryClient.invalidateQueries({ queryKey: ["devices-live-state"] });
                if (activeDeviceId && update.deviceId === activeDeviceId) {
                    void queryClient.invalidateQueries({ queryKey: ["device-history", activeDeviceId] });
                }
            },
        });
        return () => subscription.unsubscribe();
    }, [activeDeviceId]);

    const sendCommand = useMutation({
        mutationFn: (input: { cmd: Command; payload?: Record<string, unknown> }) =>
            api.devices.command.mutate({
                deviceId: activeDeviceId!,
                command: input.cmd,
                payload: input.payload,
            }),
        onSuccess: async () => {
            await Promise.all([refresh(), liveState.refetch(), history.refetch()]);
        },
    });

    const live = liveState.data ?? devices.data?.live;

    const handleSendCustomCommand = () => {
        if (!activeDeviceId) return;
        const payload: Record<string, unknown> = { gate: targetGate, barrier: targetGate };
        if (command === "display.show_message") {
            payload.lcd = targetGate === "EXIT" ? 2 : 1;
            payload.line1 = lcdLine1;
            payload.line2 = lcdLine2;
            payload.line3 = lcdLine3;
            payload.line4 = lcdLine4;
        } else if (command === "rfid.read") {
            payload.uid = rfidUid;
            payload.gate = "AUTO";
            if (rfidPlate.trim()) payload.plate = rfidPlate.trim();
        }
        sendCommand.mutate({ cmd: command, payload });
    };

    return (
        <Page
            title="Điều khiển & Giám sát Phần cứng (MQTT)"
            description="Kết nối trực tiếp bộ điều khiển trung tâm ESP32 qua giao thức MQTT: Servo Barrier, 2 màn hình LCD 2004 I2C, cảm biến hồng ngoại IR và đầu đọc thẻ RFID RC522."
        >
            {live && (
                <Grid container spacing={2}>
                    <Grid size={{ xs: 12, lg: 5 }}>
                        <Card variant="outlined" sx={{ height: "100%" }}>
                            <CardContent>
                                <Stack spacing={2}>
                                    <Stack
                                        direction="row"
                                        sx={{ justifyContent: "space-between", alignItems: "center" }}
                                    >
                                        <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
                                            <RouterIcon color="primary" />
                                            <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
                                                Trạng thái MQTT Broker & ESP32
                                            </Typography>
                                        </Stack>
                                        <Chip
                                            size="small"
                                            color={live.mqtt.connectedCount > 0 || live.online ? "success" : "warning"}
                                            label={
                                                live.mqtt.connectedCount > 0
                                                    ? `ESP32 ĐANG KẾT NỐI (${live.mqtt.connectedCount})`
                                                    : "SẴN SÀNG CHỜ ESP32"
                                            }
                                        />
                                    </Stack>

                                    <Alert severity="info" sx={{ py: 0.5 }}>
                                        <Typography variant="body2">
                                            <strong>MQTT Broker IP (điền vào code Arduino/PlatformIO):</strong>{" "}
                                            <code>{live.mqtt.lanIps.join(" hoặc ")}</code> — Port:{" "}
                                            <code>{live.mqtt.port}</code>
                                        </Typography>
                                    </Alert>

                                    <Grid container spacing={1.5}>
                                        <Grid size={{ xs: 6 }}>
                                            <Box sx={{ p: 1.25, bgcolor: "action.hover", borderRadius: 1.5 }}>
                                                <Typography variant="caption" color="text.secondary">
                                                    Barrier Cổng Vào (GPIO13)
                                                </Typography>
                                                <Stack
                                                    direction="row"
                                                    spacing={1}
                                                    sx={{ alignItems: "center", mt: 0.5 }}
                                                >
                                                    <Chip
                                                        size="small"
                                                        color={live.barrierEntry === "OPEN" ? "success" : "default"}
                                                        label={live.barrierEntry === "OPEN" ? "ĐANG MỞ" : "ĐANG ĐÓNG"}
                                                    />
                                                </Stack>
                                                {canWrite && activeDeviceId && (
                                                    <Stack direction="row" spacing={0.5} sx={{ mt: 1 }}>
                                                        <Button
                                                            size="small"
                                                            variant="contained"
                                                            color="success"
                                                            startIcon={<LockOpenIcon />}
                                                            disabled={sendCommand.isPending}
                                                            onClick={() =>
                                                                sendCommand.mutate({
                                                                    cmd: "barrier.open",
                                                                    payload: { gate: "ENTRY", barrier: "ENTRY" },
                                                                })
                                                            }
                                                        >
                                                            Mở
                                                        </Button>
                                                        <Button
                                                            size="small"
                                                            variant="outlined"
                                                            startIcon={<LockIcon />}
                                                            disabled={sendCommand.isPending}
                                                            onClick={() =>
                                                                sendCommand.mutate({
                                                                    cmd: "barrier.close",
                                                                    payload: { gate: "ENTRY", barrier: "ENTRY" },
                                                                })
                                                            }
                                                        >
                                                            Đóng
                                                        </Button>
                                                    </Stack>
                                                )}
                                            </Box>
                                        </Grid>

                                        <Grid size={{ xs: 6 }}>
                                            <Box sx={{ p: 1.25, bgcolor: "action.hover", borderRadius: 1.5 }}>
                                                <Typography variant="caption" color="text.secondary">
                                                    Barrier Cổng Ra (GPIO14)
                                                </Typography>
                                                <Stack
                                                    direction="row"
                                                    spacing={1}
                                                    sx={{ alignItems: "center", mt: 0.5 }}
                                                >
                                                    <Chip
                                                        size="small"
                                                        color={live.barrierExit === "OPEN" ? "success" : "default"}
                                                        label={live.barrierExit === "OPEN" ? "ĐANG MỞ" : "ĐANG ĐÓNG"}
                                                    />
                                                </Stack>
                                                {canWrite && activeDeviceId && (
                                                    <Stack direction="row" spacing={0.5} sx={{ mt: 1 }}>
                                                        <Button
                                                            size="small"
                                                            variant="contained"
                                                            color="success"
                                                            startIcon={<LockOpenIcon />}
                                                            disabled={sendCommand.isPending}
                                                            onClick={() =>
                                                                sendCommand.mutate({
                                                                    cmd: "barrier.open",
                                                                    payload: { gate: "EXIT", barrier: "EXIT" },
                                                                })
                                                            }
                                                        >
                                                            Mở
                                                        </Button>
                                                        <Button
                                                            size="small"
                                                            variant="outlined"
                                                            startIcon={<LockIcon />}
                                                            disabled={sendCommand.isPending}
                                                            onClick={() =>
                                                                sendCommand.mutate({
                                                                    cmd: "barrier.close",
                                                                    payload: { gate: "EXIT", barrier: "EXIT" },
                                                                })
                                                            }
                                                        >
                                                            Đóng
                                                        </Button>
                                                    </Stack>
                                                )}
                                            </Box>
                                        </Grid>
                                    </Grid>

                                    <Divider />

                                    <Stack direction="row" spacing={1} sx={{ alignItems: "center", flexWrap: "wrap" }}>
                                        <SensorsIcon fontSize="small" color="action" />
                                        <Chip
                                            size="small"
                                            variant={live.irEntryTrigger ? "filled" : "outlined"}
                                            color={live.irEntryTrigger ? "warning" : "default"}
                                            label={`IR Cổng vào (GPIO34): ${live.irEntryTrigger ? "CÓ XE" : "Trống"}`}
                                        />
                                        <Chip
                                            size="small"
                                            variant={live.irEntrySafety ? "filled" : "outlined"}
                                            color={live.irEntrySafety ? "error" : "default"}
                                            label={`IR An toàn (GPIO35): ${live.irEntrySafety ? "VƯỚNG XE" : "An toàn"}`}
                                        />
                                        <Chip
                                            size="small"
                                            variant="outlined"
                                            icon={<CreditCardIcon />}
                                            label={`Thẻ RFID gần nhất: ${live.lastRfidUid ?? "Chưa quẹt"}`}
                                        />
                                    </Stack>

                                    {live.lastActionMessage && (
                                        <Alert severity="success" sx={{ py: 0.5 }}>
                                            {live.lastActionMessage}
                                        </Alert>
                                    )}
                                </Stack>
                            </CardContent>
                        </Card>
                    </Grid>

                    <Grid size={{ xs: 12, lg: 7 }}>
                        <Card variant="outlined" sx={{ height: "100%" }}>
                            <CardContent>
                                <Stack spacing={2}>
                                    <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
                                        <TvIcon color="primary" />
                                        <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
                                            Màn hình LCD 2004 (Đồng bộ thời gian thực với phần cứng I2C)
                                        </Typography>
                                    </Stack>
                                    <Grid container spacing={2}>
                                        <Grid size={{ xs: 12, md: 6 }}>
                                            <LcdScreenPreview
                                                title="LCD #1 — CỔNG VÀO (GPIO21/22)"
                                                address="0x27"
                                                lines={live.lcd1Lines}
                                            />
                                        </Grid>
                                        <Grid size={{ xs: 12, md: 6 }}>
                                            <LcdScreenPreview
                                                title="LCD #2 — CỔNG RA (Hàn chân A0)"
                                                address="0x26"
                                                lines={live.lcd2Lines}
                                            />
                                        </Grid>
                                    </Grid>

                                    {canWrite && activeDeviceId && (
                                        <Box sx={{ pt: 0.5 }}>
                                            <Typography variant="subtitle2" sx={{ mb: 1 }}>
                                                Kiểm tra nhanh luồng Quẹt thẻ RFID (Tự động Vào/Ra, Cấp chỗ & Tính phí):
                                            </Typography>
                                            <Stack direction={{ xs: "column", sm: "row" }} spacing={1}>
                                                <TextField
                                                    size="small"
                                                    label="Mã UID Thẻ RFID"
                                                    value={rfidUid}
                                                    onChange={(e) => setRfidUid(e.target.value)}
                                                    sx={{ minWidth: 180 }}
                                                />
                                                <TextField
                                                    size="small"
                                                    label="Biển số (để trống = lấy từ Camera AI)"
                                                    placeholder="VD: 29A-12345"
                                                    value={rfidPlate}
                                                    onChange={(e) => setRfidPlate(e.target.value)}
                                                    sx={{ flex: 1 }}
                                                />
                                                <Button
                                                    variant="contained"
                                                    startIcon={<CreditCardIcon />}
                                                    disabled={sendCommand.isPending || !rfidUid.trim()}
                                                    onClick={() =>
                                                        sendCommand.mutate({
                                                            cmd: "rfid.read",
                                                            payload: {
                                                                uid: rfidUid.trim(),
                                                                gate: "AUTO",
                                                                plate: rfidPlate.trim() || undefined,
                                                            },
                                                        })
                                                    }
                                                >
                                                    Quẹt thẻ RFID
                                                </Button>
                                            </Stack>
                                        </Box>
                                    )}
                                </Stack>
                            </CardContent>
                        </Card>
                    </Grid>
                </Grid>
            )}

            {sendCommand.error && <Alert severity="error">{sendCommand.error.message}</Alert>}
            {sendCommand.data && (
                <Alert severity={sendCommand.data.status === "COMPLETED" ? "success" : "warning"}>
                    {sendCommand.data.message}
                </Alert>
            )}

            <Stack direction={{ xs: "column", sm: "row" }} sx={{ justifyContent: "space-between", gap: 2 }}>
                <TextField
                    size="small"
                    label="Tìm thiết bị phần cứng"
                    value={search}
                    onChange={(e) => {
                        setSearch(e.target.value);
                        setPage(1);
                    }}
                    sx={{ maxWidth: 360 }}
                />
                {canWrite && activeDeviceId && (
                    <Button variant="outlined" onClick={() => setDeviceId(activeDeviceId)}>
                        Bảng điều khiển nâng cao & Lịch sử MQTT
                    </Button>
                )}
            </Stack>

            <QueryState pending={devices.isPending} error={devices.error} retry={devices.refetch} />
            {devices.data && (
                <DataTable
                    rows={devices.data.items}
                    page={page}
                    total={devices.data.total}
                    onPage={setPage}
                    columns={[
                        {
                            label: "Tên thiết bị",
                            render: (d) => (
                                <Button
                                    onClick={() => {
                                        setDeviceId(d.id);
                                        sendCommand.reset();
                                    }}
                                >
                                    {d.name}
                                </Button>
                            ),
                        },
                        { label: "Loại", render: (d) => labels[d.type] ?? "Bộ điều khiển ESP32" },
                        { label: "Mã định danh (Serial)", render: (d) => d.serialNumber || "—" },
                        { label: "Firmware", render: (d) => d.firmwareVersion || "—" },
                        { label: "Trạng thái", render: (d) => <Status value={d.status} /> },
                        { label: "Lần cuối giao tiếp", render: (d) => dateTime(d.lastSeenAt) },
                    ]}
                />
            )}

            <Dialog open={!!deviceId} onClose={() => setDeviceId(undefined)} fullWidth maxWidth="md">
                <DialogTitle>{device?.name ?? "Điều khiển thiết bị ESP32"}</DialogTitle>
                <DialogContent>
                    <Stack spacing={2} sx={{ pt: 1 }}>
                        <Alert severity="success">
                            Chế độ điều khiển phần cứng qua giao thức MQTT (Port {live?.mqtt.port ?? 1883}). Mọi lệnh
                            được truyền trực tiếp tới vi điều khiển ESP32.
                        </Alert>
                        <Typography variant="body2">
                            <strong>Tập lệnh hỗ trợ:</strong>{" "}
                            {device?.capabilities
                                .map((c) => commands[c as Command] ?? c)
                                .join(" • ")}
                        </Typography>
                        {device?.reportedSlots && device.reportedSlots.length > 0 && (
                            <>
                                <Typography variant="subtitle2">Ô đỗ do thiết bị báo cáo</Typography>
                                <DataTable
                                    rows={device.reportedSlots}
                                    columns={[
                                        { label: "Ô đỗ", render: (slot) => slot.id },
                                        { label: "Cảm biến", render: (slot) => slot.sensorId ?? "—" },
                                        {
                                            label: "Trạng thái",
                                            render: (slot) => (
                                                <Chip
                                                    size="small"
                                                    color={slot.occupied ? "warning" : "success"}
                                                    label={
                                                        slot.occupied === undefined
                                                            ? "Chưa rõ"
                                                            : slot.occupied
                                                              ? "Đang đỗ"
                                                              : "Trống"
                                                    }
                                                />
                                            ),
                                        },
                                    ]}
                                />
                            </>
                        )}
                        {device?.metadata !== undefined && device?.metadata !== null && (
                            <Typography variant="caption" component="pre" sx={{ m: 0, whiteSpace: "pre-wrap" }}>
                                {JSON.stringify(device.metadata, null, 2)}
                            </Typography>
                        )}
                        {canWrite && (
                            <Stack spacing={1.5}>
                                <Stack direction={{ xs: "column", sm: "row" }} sx={{ gap: 1 }}>
                                    <TextField
                                        select
                                        size="small"
                                        label="Lệnh điều khiển MQTT"
                                        value={command}
                                        onChange={(e) => setCommand(e.target.value as Command)}
                                        sx={{ minWidth: 240 }}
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
                                        size="small"
                                        label="Cổng / Màn hình đích"
                                        value={targetGate}
                                        onChange={(e) => setTargetGate(e.target.value as "ENTRY" | "EXIT")}
                                        sx={{ minWidth: 200 }}
                                    >
                                        <MenuItem value="ENTRY">Cổng vào (Servo GPIO13 / LCD1 0x27)</MenuItem>
                                        <MenuItem value="EXIT">Cổng ra (Servo GPIO14 / LCD2 0x26)</MenuItem>
                                    </TextField>
                                    <Button
                                        variant="contained"
                                        disabled={sendCommand.isPending}
                                        onClick={handleSendCustomCommand}
                                    >
                                        Thực thi lệnh
                                    </Button>
                                </Stack>

                                {command === "display.show_message" && (
                                    <Grid container spacing={1}>
                                        <Grid size={{ xs: 12, sm: 6 }}>
                                            <TextField
                                                fullWidth
                                                size="small"
                                                label="Dòng 1 (Tối đa 20 ký tự)"
                                                value={lcdLine1}
                                                onChange={(e) => setLcdLine1(e.target.value)}
                                            />
                                        </Grid>
                                        <Grid size={{ xs: 12, sm: 6 }}>
                                            <TextField
                                                fullWidth
                                                size="small"
                                                label="Dòng 2 (Tối đa 20 ký tự)"
                                                value={lcdLine2}
                                                onChange={(e) => setLcdLine2(e.target.value)}
                                            />
                                        </Grid>
                                        <Grid size={{ xs: 12, sm: 6 }}>
                                            <TextField
                                                fullWidth
                                                size="small"
                                                label="Dòng 3 (Tối đa 20 ký tự)"
                                                value={lcdLine3}
                                                onChange={(e) => setLcdLine3(e.target.value)}
                                            />
                                        </Grid>
                                        <Grid size={{ xs: 12, sm: 6 }}>
                                            <TextField
                                                fullWidth
                                                size="small"
                                                label="Dòng 4 (Tối đa 20 ký tự)"
                                                value={lcdLine4}
                                                onChange={(e) => setLcdLine4(e.target.value)}
                                            />
                                        </Grid>
                                    </Grid>
                                )}
                            </Stack>
                        )}

                        <QueryState pending={history.isPending} error={history.error} retry={history.refetch} />
                        {history.data && (
                            <>
                                <Typography variant="subtitle2">Lịch sử lệnh điều khiển MQTT</Typography>
                                <DataTable
                                    rows={history.data.commands}
                                    columns={[
                                        {
                                            label: "Lệnh",
                                            render: (h) => commands[h.command as Command] ?? h.command,
                                        },
                                        { label: "Trạng thái", render: (h) => <Status value={h.status} /> },
                                        { label: "Thời gian gửi", render: (h) => dateTime(h.createdAt) },
                                        { label: "Hoàn tất", render: (h) => dateTime(h.completedAt) },
                                    ]}
                                />
                                <Typography variant="subtitle2">Nhật ký sự kiện phần cứng & Cảm biến (MQTT)</Typography>
                                <DataTable
                                    rows={history.data.events}
                                    columns={[
                                        {
                                            label: "Loại sự kiện",
                                            render: (e) =>
                                                e.eventType === "TELEMETRY"
                                                    ? "Đồng bộ cảm biến (Telemetry)"
                                                    : e.eventType === "RFID_READ" || e.eventType === "rfid.read"
                                                      ? "Quẹt thẻ RFID RC522"
                                                      : `Sự kiện (${e.eventType})`,
                                        },
                                        { label: "Thời gian", render: (e) => dateTime(e.recordedAt) },
                                        {
                                            label: "Dữ liệu gói tin (Payload)",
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
        </Page>
    );
}
