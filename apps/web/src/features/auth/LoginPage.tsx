import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Alert, Box, Button, Card, CardContent, Stack, TextField, Typography } from "@mui/material";
import { api, refresh } from "../../services/api";

export function LoginPage() {
    const [username, setUsername] = useState("");
    const [password, setPassword] = useState("");
    const login = useMutation({
        mutationFn: () => api.auth.login.mutate({ username, password }),
        onSuccess: refresh,
    });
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
                    <Stack
                        component="form"
                        spacing={2}
                        onSubmit={(event) => {
                            event.preventDefault();
                            login.mutate();
                        }}
                    >
                        <Typography variant="h5" component="h1">
                            Đăng nhập
                        </Typography>
                        <Typography variant="body2" color="text.secondary">
                            Hệ thống quản lý bãi đỗ xe thông minh
                        </Typography>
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
                        {login.error && <Alert severity="error">{login.error.message}</Alert>}
                        <Button type="submit" variant="contained" disabled={login.isPending}>
                            {login.isPending ? "Đang đăng nhập…" : "Đăng nhập"}
                        </Button>
                        <Typography variant="caption" color="text.secondary">
                            Tài khoản được cấp bởi quản trị viên. Môi trường trình diễn sử dụng các bộ tích hợp mô
                            phỏng.
                        </Typography>
                    </Stack>
                </CardContent>
            </Card>
        </Box>
    );
}
