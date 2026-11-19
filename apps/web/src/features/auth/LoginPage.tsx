import { useState, type FormEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import { Alert, Box, Button, Card, CardContent, Stack, Tab, Tabs, TextField, Typography } from "@mui/material";
import { api, refresh } from "../../services/api";
import { errorMessage } from "../../shared/format";
import { emptyRegisterForm, validateRegisterForm, type RegisterForm } from "./registerForm";

function LoginForm() {
    const [username, setUsername] = useState("");
    const [password, setPassword] = useState("");
    const login = useMutation({
        mutationFn: () => api.auth.login.mutate({ username, password }),
        onSuccess: refresh,
    });
    return (
        <Stack
            component="form"
            spacing={2}
            onSubmit={(event) => {
                event.preventDefault();
                login.mutate();
            }}
        >
            <TextField
                required
                autoFocus
                label="Tên đăng nhập"
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
            />
            <TextField
                required
                label="Mật khẩu"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
            />
            {login.error && <Alert severity="error">{errorMessage(login.error)}</Alert>}
            <Button type="submit" variant="contained" disabled={login.isPending}>
                {login.isPending ? "Đang đăng nhập…" : "Đăng nhập"}
            </Button>
            <Typography variant="caption" color="text.secondary">
                Tài khoản nhân viên do quản trị viên cấp. Khách hàng có thể chuyển sang tab Đăng ký để tạo tài khoản và quản lý ví.
            </Typography>
        </Stack>
    );
}

function RegisterFormView() {
    const [form, setForm] = useState<RegisterForm>(emptyRegisterForm);
    const [submitted, setSubmitted] = useState(false);
    const errors = submitted ? validateRegisterForm(form) : {};
    const register = useMutation({
        mutationFn: () =>
            api.auth.register.mutate({
                username: form.username.trim(),
                password: form.password,
                fullName: form.fullName.trim(),
                email: form.email.trim(),
                phone: form.phone.trim(),
            }),
        onSuccess: refresh,
    });
    const field = (name: keyof RegisterForm) => ({
        value: form[name],
        onChange: (e: { target: { value: string } }) => setForm((current) => ({ ...current, [name]: e.target.value })),
        error: Boolean(errors[name]),
        helperText: errors[name],
        required: true,
    });
    const submit = (event: FormEvent) => {
        event.preventDefault();
        setSubmitted(true);
        if (Object.keys(validateRegisterForm(form)).length === 0) register.mutate();
    };
    return (
        <Stack component="form" noValidate spacing={2} onSubmit={submit}>
            <TextField autoFocus label="Họ và tên" autoComplete="name" {...field("fullName")} />
            <TextField label="Tên đăng nhập" autoComplete="username" {...field("username")} />
            <TextField label="Email" type="email" autoComplete="email" {...field("email")} />
            <TextField label="Số điện thoại" type="tel" autoComplete="tel" {...field("phone")} />
            <TextField label="Mật khẩu" type="password" autoComplete="new-password" {...field("password")} />
            <TextField
                label="Nhập lại mật khẩu"
                type="password"
                autoComplete="new-password"
                {...field("confirmPassword")}
            />
            {register.error && <Alert severity="error">{errorMessage(register.error)}</Alert>}
            <Button type="submit" variant="contained" disabled={register.isPending}>
                {register.isPending ? "Đang tạo tài khoản…" : "Đăng ký"}
            </Button>
        </Stack>
    );
}

export function LoginPage() {
    const [tab, setTab] = useState<"login" | "register">("login");
    return (
        <Box
            sx={{
                minHeight: "100dvh",
                display: "grid",
                placeItems: "center",
                bgcolor: "background.default",
                p: 2,
            }}
        >
            <Card variant="outlined" sx={{ width: "100%", maxWidth: 410 }}>
                <CardContent sx={{ p: 3 }}>
                    <Stack spacing={2}>
                        <Box>
                            <Typography variant="h5" component="h1">
                                {tab === "login" ? "Đăng nhập" : "Đăng ký tài khoản"}
                            </Typography>
                            <Typography variant="body2" color="text.secondary">
                                {tab === "login"
                                    ? "Hệ thống quản lý bãi đỗ xe thông minh"
                                    : "Quản lý xe, ví và lịch sử gửi xe của bạn"}
                            </Typography>
                        </Box>
                        <Tabs value={tab} onChange={(_, value) => setTab(value)} variant="fullWidth">
                            <Tab value="login" label="Đăng nhập" />
                            <Tab value="register" label="Đăng ký" />
                        </Tabs>
                        {tab === "login" ? <LoginForm /> : <RegisterFormView />}
                    </Stack>
                </CardContent>
            </Card>
        </Box>
    );
}
