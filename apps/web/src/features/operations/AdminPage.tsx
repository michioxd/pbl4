import { useState } from "react";
import AddIcon from "@mui/icons-material/Add";
import EditIcon from "@mui/icons-material/Edit";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
    Alert,
    Button,
    Checkbox,
    Dialog,
    DialogActions,
    DialogContent,
    DialogTitle,
    FormControlLabel,
    MenuItem,
    Stack,
    TextField,
    Typography,
} from "@mui/material";
import { api, refresh } from "../../services/api";
import { DataTable, Page, QueryState } from "../../shared/ui";
import { dateTime, errorMessage, labels, money } from "../../shared/format";
import { newIdempotencyKey, parseTopUpAmount } from "../customer/wallet";

type Role = "ADMIN" | "OPERATOR" | "VIEWER" | "CUSTOMER";
export function AdminPage({ canWrite }: { canWrite: boolean }) {
    const [search, setSearch] = useState(""),
        [page, setPage] = useState(1),
        [auditPage, setAuditPage] = useState(1),
        [editing, setEditing] = useState(false),
        [id, setId] = useState<string>(),
        [username, setUsername] = useState(""),
        [fullName, setFullName] = useState(""),
        [email, setEmail] = useState(""),
        [role, setRole] = useState<Role>("OPERATOR"),
        [password, setPassword] = useState(""),
        [isActive, setActive] = useState(true);
    const [walletUser, setWalletUser] = useState<{ id: string; username: string; balanceVnd: number }>();
    const [amount, setAmount] = useState("");
    const [topUpKey, setTopUpKey] = useState("");
    const [credited, setCredited] = useState("");
    const parsed = parseTopUpAmount(amount);
    const topUp = useMutation({
        mutationFn: (input: { userId: string; amountVnd: number; idempotencyKey: string }) =>
            api.admin.topUpWallet.mutate(input),
        onSuccess: async (_, input) => {
            setCredited(`Đã nạp ${money(input.amountVnd)} vào ví @${walletUser?.username}.`);
            setWalletUser(undefined);
            await refresh();
        },
    });
    const users = useQuery({
        queryKey: ["admin-users", search, page],
        queryFn: () => api.admin.users.query({ search, page, limit: 20 }),
    });
    const audit = useQuery({
        queryKey: ["audit", search, auditPage],
        queryFn: () => api.admin.audit.query({ search, page: auditPage }),
    });
    const save = useMutation({
        mutationFn: () =>
            api.admin.saveUser.mutate({
                id,
                username,
                fullName,
                email: email || undefined,
                role,
                password: password || undefined,
                isActive,
            }),
        onSuccess: async () => {
            setEditing(false);
            await refresh();
        },
    });
    const open = (u?: NonNullable<typeof users.data>["items"][number]) => {
        setId(u?.id);
        setUsername(u?.username ?? "");
        setFullName(u?.fullName ?? "");
        setEmail(u?.email ?? "");
        setRole(u?.role ?? "OPERATOR");
        setPassword("");
        setActive(u?.isActive ?? true);
        save.reset();
        setEditing(true);
    };
    return (
        <Page
            title="Quản trị"
            description="Tài khoản người dùng và nhật ký kiểm toán."
            action={
                canWrite && (
                    <Button variant="contained" startIcon={<AddIcon />} onClick={() => open()}>
                        Thêm người dùng
                    </Button>
                )
            }
        >
            <TextField
                size="small"
                label="Tìm người dùng hoặc hành động"
                value={search}
                onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(1);
                    setAuditPage(1);
                }}
                sx={{ maxWidth: 400 }}
            />
            {credited && (
                <Alert severity="success" onClose={() => setCredited("")}>
                    {credited}
                </Alert>
            )}
            <QueryState pending={users.isPending} error={users.error} retry={users.refetch} />
            {users.data && (
                <DataTable
                    label="Tài khoản người dùng"
                    rows={users.data.items}
                    page={page}
                    total={users.data.total}
                    onPage={setPage}
                    columns={[
                        { label: "Tên đăng nhập", render: (u) => u.username },
                        { label: "Họ tên", render: (u) => u.fullName },
                        { label: "Email", render: (u) => u.email || "—" },
                        { label: "Vai trò", render: (u) => labels[u.role] },
                        { label: "Số dư ví", render: (u) => (u.role === "CUSTOMER" ? money(u.balanceVnd) : "—") },
                        { label: "Trạng thái", render: (u) => (u.isActive ? "Hoạt động" : "Đã khóa") },
                        {
                            label: "Thao tác",
                            render: (u) =>
                                canWrite ? (
                                    <Stack direction="row" spacing={1}>
                                        <Button startIcon={<EditIcon />} onClick={() => open(u)}>
                                            Sửa
                                        </Button>
                                        {u.role === "CUSTOMER" && u.isActive && (
                                            <Button
                                                onClick={() => {
                                                    topUp.reset();
                                                    setAmount("");
                                                    setTopUpKey(newIdempotencyKey());
                                                    setWalletUser(u);
                                                }}
                                            >
                                                Nạp tiền
                                            </Button>
                                        )}
                                    </Stack>
                                ) : (
                                    "Chỉ xem"
                                ),
                        },
                    ]}
                />
            )}
            <Typography variant="subtitle2" component="h2">
                Nhật ký kiểm toán
            </Typography>
            <QueryState pending={audit.isPending} error={audit.error} retry={audit.refetch} />
            {audit.data && (
                <DataTable
                    label="Nhật ký kiểm toán"
                    rows={audit.data.items}
                    page={auditPage}
                    total={audit.data.total}
                    onPage={setAuditPage}
                    columns={[
                        { label: "Thời gian", render: (a) => dateTime(a.createdAt) },
                        { label: "Người thực hiện", render: (a) => a.actorUsername || "Hệ thống" },
                        { label: "Hành động", render: (a) => labels[a.action] ?? "Thao tác hệ thống" },
                        {
                            label: "Đối tượng",
                            render: (a) =>
                                `${labels[a.resourceType] ?? "Tài nguyên"}${a.resourceId ? ` / ${a.resourceId}` : ""}`,
                        },
                        { label: "Lý do", render: (a) => a.reason || "—" },
                    ]}
                />
            )}
            <Dialog
                open={!!walletUser}
                onClose={() => !topUp.isPending && setWalletUser(undefined)}
                fullWidth
                maxWidth="xs"
            >
                <Stack
                    component="form"
                    onSubmit={(event) => {
                        event.preventDefault();
                        if (!walletUser || !parsed.amountVnd || topUp.isPending) return;
                        topUp.mutate({ userId: walletUser.id, amountVnd: parsed.amountVnd, idempotencyKey: topUpKey });
                    }}
                >
                    <DialogTitle>Nạp tiền cho @{walletUser?.username}</DialogTitle>
                    <DialogContent>
                        <Stack spacing={2} sx={{ pt: 1 }}>
                            <div>Số dư hiện tại: {money(walletUser?.balanceVnd ?? 0)}</div>
                            <TextField
                                autoFocus
                                required
                                label="Số tiền (VND)"
                                value={amount}
                                disabled={topUp.isPending}
                                error={!!amount && !!parsed.error}
                                helperText={
                                    amount && parsed.error ? parsed.error : "Chỉ xác nhận sau khi đã nhận tiền."
                                }
                                slotProps={{ htmlInput: { inputMode: "numeric", maxLength: 16 } }}
                                onChange={(event) => {
                                    if (parseTopUpAmount(event.target.value).amountVnd !== parsed.amountVnd) {
                                        setTopUpKey(newIdempotencyKey());
                                    }
                                    setAmount(event.target.value);
                                    topUp.reset();
                                }}
                            />
                            {topUp.error && <Alert severity="error">{errorMessage(topUp.error)}</Alert>}
                        </Stack>
                    </DialogContent>
                    <DialogActions>
                        <Button disabled={topUp.isPending} onClick={() => setWalletUser(undefined)}>
                            Hủy
                        </Button>
                        <Button type="submit" variant="contained" disabled={topUp.isPending || !parsed.amountVnd}>
                            Xác nhận nạp
                        </Button>
                    </DialogActions>
                </Stack>
            </Dialog>
            <Dialog open={editing} onClose={() => setEditing(false)} fullWidth maxWidth="sm">
                <Stack
                    component="form"
                    onSubmit={(e) => {
                        e.preventDefault();
                        save.mutate();
                    }}
                >
                    <DialogTitle>{id ? "Cập nhật người dùng" : "Thêm người dùng"}</DialogTitle>
                    <DialogContent>
                        <Stack spacing={2} sx={{ pt: 1 }}>
                            <TextField
                                required
                                disabled={!!id}
                                label="Tên đăng nhập"
                                value={username}
                                onChange={(e) => setUsername(e.target.value)}
                                slotProps={{ htmlInput: { minLength: 3 } }}
                            />
                            <TextField
                                required
                                label="Họ tên"
                                value={fullName}
                                onChange={(e) => setFullName(e.target.value)}
                            />
                            <TextField
                                type="email"
                                label="Email"
                                value={email}
                                onChange={(e) => setEmail(e.target.value)}
                            />
                            <TextField
                                select
                                label="Vai trò"
                                value={role}
                                onChange={(e) => setRole(e.target.value as Role)}
                            >
                                {(role === "CUSTOMER"
                                    ? (["CUSTOMER"] as const)
                                    : (["ADMIN", "OPERATOR", "VIEWER"] as const)
                                ).map((v) => (
                                    <MenuItem key={v} value={v}>
                                        {labels[v]}
                                    </MenuItem>
                                ))}
                            </TextField>
                            <TextField
                                required={!id}
                                type="password"
                                label={id ? "Mật khẩu mới (để trống nếu giữ nguyên)" : "Mật khẩu"}
                                value={password}
                                onChange={(e) => setPassword(e.target.value)}
                                slotProps={{ htmlInput: { minLength: 8 } }}
                            />
                            <FormControlLabel
                                control={<Checkbox checked={isActive} onChange={(e) => setActive(e.target.checked)} />}
                                label="Tài khoản hoạt động"
                            />
                            {save.error && <Alert severity="error">{save.error.message}</Alert>}
                        </Stack>
                    </DialogContent>
                    <DialogActions>
                        <Button onClick={() => setEditing(false)}>Hủy</Button>
                        <Button type="submit" variant="contained" disabled={save.isPending}>
                            {save.isPending ? "Đang lưu…" : "Lưu người dùng"}
                        </Button>
                    </DialogActions>
                </Stack>
            </Dialog>
        </Page>
    );
}
