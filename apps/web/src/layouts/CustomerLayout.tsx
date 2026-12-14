import type { ReactNode } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { AppBar, Box, Button, IconButton, Stack, Tab, Tabs, Toolbar, Tooltip, Typography } from "@mui/material";
import DarkModeRoundedIcon from "@mui/icons-material/DarkModeRounded";
import LightModeRoundedIcon from "@mui/icons-material/LightModeRounded";
import LogoutRoundedIcon from "@mui/icons-material/LogoutRounded";

const NAV_ITEMS = [
    { path: "/me", label: "Tổng quan" },
    { path: "/me/vehicles", label: "Xe của tôi" },
    { path: "/me/wallet", label: "Ví" },
    { path: "/me/history", label: "Lịch sử gửi xe" },
];

export default function CustomerLayout({
    children,
    name,
    mode,
    onToggleMode,
    onLogout,
}: {
    children: ReactNode;
    name: string;
    mode: "light" | "dark";
    onToggleMode: () => void;
    onLogout: () => void;
}) {
    const { pathname } = useLocation();
    const current = NAV_ITEMS.some((item) => item.path === pathname) ? pathname : false;
    return (
        <Box sx={{ minHeight: "100dvh", bgcolor: "background.default" }}>
            <AppBar
                position="sticky"
                elevation={0}
                sx={{
                    bgcolor: "background.paper",
                    backgroundImage: "none",
                    color: "text.primary",
                    borderBottom: "1px solid",
                    borderColor: "divider",
                }}
            >
                <Toolbar sx={{ gap: 1 }}>
                    <Typography variant="h6" component="div" noWrap sx={{ flexGrow: 1 }}>
                        Bãi đỗ xe của tôi
                    </Typography>
                    <Typography
                        variant="body2"
                        color="text.secondary"
                        noWrap
                        sx={{ display: { xs: "none", sm: "block" } }}
                    >
                        {name}
                    </Typography>
                    <Tooltip title={mode === "light" ? "Chế độ tối" : "Chế độ sáng"}>
                        <IconButton size="small" onClick={onToggleMode} aria-label="chuyển chế độ màu">
                            {mode === "light" ? <DarkModeRoundedIcon /> : <LightModeRoundedIcon />}
                        </IconButton>
                    </Tooltip>
                    <Button
                        variant="outlined"
                        size="small"
                        color="inherit"
                        startIcon={<LogoutRoundedIcon />}
                        onClick={onLogout}
                    >
                        Đăng xuất
                    </Button>
                </Toolbar>
                <Tabs value={current} variant="scrollable" scrollButtons="auto" aria-label="Điều hướng khách hàng">
                    {NAV_ITEMS.map((item) => (
                        <Tab
                            key={item.path}
                            value={item.path}
                            label={item.label}
                            component={NavLink}
                            to={item.path}
                            end
                        />
                    ))}
                </Tabs>
            </AppBar>
            <Stack component="main" spacing={2} sx={{ maxWidth: 1100, mx: "auto", p: { xs: 2, md: 3 } }}>
                {children}
            </Stack>
        </Box>
    );
}
