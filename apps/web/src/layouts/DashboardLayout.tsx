import React, { useState, useMemo, useCallback } from "react";
import { NavLink, useLocation, useNavigate } from "react-router-dom";
import { styled } from "@mui/material/styles";
import Box from "@mui/material/Box";
import Stack from "@mui/material/Stack";
import AppBar from "@mui/material/AppBar";
import Toolbar from "@mui/material/Toolbar";
import Drawer, { drawerClasses } from "@mui/material/Drawer";
import List from "@mui/material/List";
import ListItem from "@mui/material/ListItem";
import ListItemButton from "@mui/material/ListItemButton";
import ListItemIcon from "@mui/material/ListItemIcon";
import ListItemText from "@mui/material/ListItemText";
import Divider from "@mui/material/Divider";
import Avatar from "@mui/material/Avatar";
import Typography from "@mui/material/Typography";
import IconButton from "@mui/material/IconButton";
import Tooltip from "@mui/material/Tooltip";
import Breadcrumbs from "@mui/material/Breadcrumbs";
import FormControl from "@mui/material/FormControl";
import OutlinedInput from "@mui/material/OutlinedInput";
import InputAdornment from "@mui/material/InputAdornment";
import Button from "@mui/material/Button";
import Paper from "@mui/material/Paper";
import Menu from "@mui/material/Menu";
import MenuItem from "@mui/material/MenuItem";

import HomeRoundedIcon from "@mui/icons-material/HomeRounded";
import LocalParkingRoundedIcon from "@mui/icons-material/LocalParkingRounded";
import DirectionsCarRoundedIcon from "@mui/icons-material/DirectionsCarRounded";
import MeetingRoomRoundedIcon from "@mui/icons-material/MeetingRoomRounded";
import PeopleRoundedIcon from "@mui/icons-material/PeopleRounded";
import HistoryRoundedIcon from "@mui/icons-material/HistoryRounded";
import AnalyticsRoundedIcon from "@mui/icons-material/AnalyticsRounded";
import DevicesRoundedIcon from "@mui/icons-material/DevicesRounded";
import SettingsRoundedIcon from "@mui/icons-material/SettingsRounded";
import AdminPanelSettingsRoundedIcon from "@mui/icons-material/AdminPanelSettingsRounded";
import SearchRoundedIcon from "@mui/icons-material/SearchRounded";
import NavigateNextRoundedIcon from "@mui/icons-material/NavigateNextRounded";
import MenuRoundedIcon from "@mui/icons-material/MenuRounded";
import LightModeRoundedIcon from "@mui/icons-material/LightModeRounded";
import DarkModeRoundedIcon from "@mui/icons-material/DarkModeRounded";
import LogoutRoundedIcon from "@mui/icons-material/LogoutRounded";
import MoreVertRoundedIcon from "@mui/icons-material/MoreVertRounded";

type UserRole = string;

interface NavItem {
    path: string;
    label: string;
    icon: React.ReactElement;
    roles?: UserRole[];
}

export interface DashboardLayoutProps {
    children: React.ReactNode;
    user: { name: string; role: string; email?: string };
    onLogout: () => void;
    mode: "light" | "dark";
    onToggleMode: () => void;
}

const DRAWER_WIDTH = 240;

const NAV_ITEMS: NavItem[] = [
    { path: "/", label: "Trang chủ", icon: <HomeRoundedIcon /> },
    { path: "/parking", label: "Bãi đỗ xe", icon: <LocalParkingRoundedIcon /> },
    { path: "/vehicles", label: "Quản lý xe", icon: <DirectionsCarRoundedIcon /> },
    { path: "/gates", label: "Giám sát cổng", icon: <MeetingRoomRoundedIcon /> },
    { path: "/parked", label: "Xe đang đỗ", icon: <LocalParkingRoundedIcon /> },
    { path: "/visitors", label: "Khách vãng lai", icon: <PeopleRoundedIcon /> },
    { path: "/history", label: "Lịch sử xe", icon: <HistoryRoundedIcon /> },
    { path: "/analytics", label: "Thống kê", icon: <AnalyticsRoundedIcon />, roles: ["ADMIN", "OPERATOR", "VIEWER"] },
    { path: "/devices", label: "Quản lý thiết bị", icon: <DevicesRoundedIcon /> },
    { path: "/settings", label: "Cấu hình hệ thống", icon: <SettingsRoundedIcon />, roles: ["ADMIN"] },
    { path: "/admin", label: "Quản trị", icon: <AdminPanelSettingsRoundedIcon />, roles: ["ADMIN"] },
];

const ROUTE_LABELS: Record<string, string> = Object.fromEntries(NAV_ITEMS.map((n) => [n.path, n.label]));

function isVisible(item: NavItem, role: string): boolean {
    if (!item.roles) return true;
    return item.roles.includes(role);
}

const PermanentDrawer = styled(Drawer)(({ theme }) => ({
    width: DRAWER_WIDTH,
    flexShrink: 0,
    boxSizing: "border-box",
    [`& .${drawerClasses.paper}`]: {
        width: DRAWER_WIDTH,
        boxSizing: "border-box",
        backgroundColor: theme.palette.background.paper,
        borderRight: `1px solid ${theme.palette.divider}`,
    },
}));

function SiteIdentity() {
    return (
        <Paper variant="outlined" sx={{ width: 215, display: "flex", alignItems: "center", gap: 1.5, p: 1 }}>
            <Avatar
                variant="rounded"
                sx={{
                    width: 28,
                    height: 28,
                    bgcolor: "background.paper",
                    color: "text.secondary",
                    border: "1px solid",
                    borderColor: "divider",
                }}
            >
                <LocalParkingRoundedIcon sx={{ fontSize: "1rem" }} />
            </Avatar>
            <Box>
                <Typography variant="body2" sx={{ fontWeight: 500 }}>
                    Quản lý bãi đỗ xe
                </Typography>
            </Box>
        </Paper>
    );
}

function NavMenu({ role, onNavigate }: { role: string; onNavigate?: () => void }) {
    const location = useLocation();

    const visible = useMemo(() => NAV_ITEMS.filter((item) => isVisible(item, role)), [role]);

    return (
        <List aria-label="Điều hướng chính" dense sx={{ p: 1, flexGrow: 1 }}>
            {visible.map((item) => {
                const active = item.path === "/" ? location.pathname === "/" : location.pathname.startsWith(item.path);

                return (
                    <ListItem key={item.path} disablePadding sx={{ display: "block" }}>
                        <ListItemButton
                            component={NavLink}
                            to={item.path}
                            selected={active}
                            onClick={onNavigate}
                            sx={{ minHeight: { xs: 48, md: 40 } }}
                        >
                            <ListItemIcon>{item.icon}</ListItemIcon>
                            <ListItemText
                                primary={item.label}
                                slotProps={{ primary: { variant: "body2", sx: { fontWeight: active ? 600 : 400 } } }}
                            />
                        </ListItemButton>
                    </ListItem>
                );
            })}
        </List>
    );
}

function UserFooter({
    user,
    onLogout,
    compact = false,
}: {
    user: DashboardLayoutProps["user"];
    onLogout: () => void;
    compact?: boolean;
}) {
    const [anchor, setAnchor] = useState<null | HTMLElement>(null);

    return (
        <Stack
            direction="row"
            sx={{ p: 2, gap: 1, alignItems: "center", borderTop: "1px solid", borderColor: "divider" }}
        >
            <Avatar sx={{ width: 36, height: 36, fontSize: 14 }}>{user.name.charAt(0).toUpperCase()}</Avatar>
            {!compact && (
                <Box sx={{ flexGrow: 1, overflow: "hidden" }}>
                    <Typography variant="body2" noWrap sx={{ fontWeight: 500, lineHeight: "18px" }}>
                        {user.name}
                    </Typography>
                    {user.email && (
                        <Typography variant="caption" noWrap sx={{ color: "text.secondary", display: "block" }}>
                            {user.email}
                        </Typography>
                    )}
                </Box>
            )}
            <Tooltip title="Tùy chọn">
                <IconButton
                    size="small"
                    aria-label="Tùy chọn tài khoản"
                    aria-haspopup="menu"
                    aria-expanded={Boolean(anchor)}
                    onClick={(e) => setAnchor(e.currentTarget)}
                    sx={{ ml: compact ? "auto" : 0, width: { xs: 48, md: 32 }, height: { xs: 48, md: 32 } }}
                >
                    <MoreVertRoundedIcon fontSize="small" />
                </IconButton>
            </Tooltip>
            <Menu
                anchorEl={anchor}
                open={Boolean(anchor)}
                onClose={() => setAnchor(null)}
                transformOrigin={{ horizontal: "right", vertical: "bottom" }}
                anchorOrigin={{ horizontal: "right", vertical: "top" }}
                slotProps={{ paper: { sx: { minWidth: 160 } } }}
            >
                {compact && (
                    <MenuItem disabled>
                        <Typography variant="body2" sx={{ fontWeight: 500 }}>
                            {user.name}
                        </Typography>
                    </MenuItem>
                )}
                <Divider />
                <MenuItem
                    onClick={() => {
                        setAnchor(null);
                        onLogout();
                    }}
                    sx={{ color: "error.main", gap: 1 }}
                >
                    <LogoutRoundedIcon fontSize="small" />
                    Đăng xuất
                </MenuItem>
            </Menu>
        </Stack>
    );
}

function NavBreadcrumbs() {
    const location = useLocation();
    const segments = location.pathname.split("/").filter(Boolean);

    return (
        <Breadcrumbs
            separator={<NavigateNextRoundedIcon fontSize="small" sx={{ color: "action.disabled" }} />}
            aria-label="Điều hướng trang"
        >
            <Typography variant="body1" color="text.secondary">
                Hệ thống
            </Typography>
            <Typography variant="body1" color="text.primary" sx={{ fontWeight: 600 }}>
                {ROUTE_LABELS[`/${segments[0] ?? ""}`] ?? ROUTE_LABELS["/"] ?? "Trang chủ"}
            </Typography>
        </Breadcrumbs>
    );
}

function SearchBar() {
    const navigate = useNavigate();
    const [value, setValue] = useState("");

    const handleSearch = useCallback(
        (e: React.FormEvent) => {
            e.preventDefault();
            const q = value.trim();
            if (q) {
                navigate(`/vehicles?q=${encodeURIComponent(q)}`);
            }
        },
        [value, navigate],
    );

    return (
        <Box component="form" onSubmit={handleSearch}>
            <FormControl sx={{ width: { xs: "100%", sm: "22ch" } }} variant="outlined">
                <OutlinedInput
                    size="small"
                    value={value}
                    onChange={(e) => setValue(e.target.value)}
                    placeholder="Tìm phương tiện…"
                    startAdornment={
                        <InputAdornment position="start" sx={{ color: "text.secondary" }}>
                            <SearchRoundedIcon fontSize="small" />
                        </InputAdornment>
                    }
                    slotProps={{ input: { "aria-label": "Tìm kiếm phương tiện" } }}
                />
            </FormControl>
        </Box>
    );
}

export default function DashboardLayout({
    children,
    user,
    onLogout,
    mode,
    onToggleMode: toggleMode,
}: DashboardLayoutProps) {
    const [mobileOpen, setMobileOpen] = useState(false);

    const drawerContent = (onNavigate?: () => void) => (
        <Stack sx={{ height: "100%" }}>
            <Box sx={{ display: "flex", mt: "calc(var(--template-frame-height, 0px) + 4px)", p: 1.5 }}>
                <SiteIdentity />
            </Box>
            <Divider />
            <Box sx={{ flexGrow: 1, overflow: "auto" }}>
                <NavMenu role={user.role} onNavigate={onNavigate} />
            </Box>
            <UserFooter user={user} onLogout={onLogout} />
        </Stack>
    );

    return (
        <Box sx={{ display: "flex", minHeight: "100vh" }}>
            <PermanentDrawer variant="permanent" sx={{ display: { xs: "none", md: "block" } }}>
                {drawerContent()}
            </PermanentDrawer>

            <Drawer
                variant="temporary"
                open={mobileOpen}
                onClose={() => setMobileOpen(false)}
                ModalProps={{ keepMounted: true }}
                sx={{
                    display: { xs: "block", md: "none" },
                    [`& .${drawerClasses.paper}`]: {
                        width: DRAWER_WIDTH,
                    },
                }}
            >
                {drawerContent(() => setMobileOpen(false))}
            </Drawer>

            <AppBar
                position="fixed"
                elevation={0}
                sx={{
                    display: { xs: "flex", md: "none" },
                    bgcolor: "background.paper",
                    backgroundImage: "none",
                    color: "text.primary",
                    borderBottom: "1px solid",
                    borderColor: "divider",
                }}
            >
                <Toolbar disableGutters sx={{ width: "100%", px: 2, gap: 0.5, minHeight: { xs: 56, sm: 64 } }}>
                    <Typography variant="h6" component="div" sx={{ flexGrow: 1, minWidth: 0 }} noWrap>
                        Quản lý bãi đỗ xe
                    </Typography>
                    <IconButton
                        onClick={toggleMode}
                        aria-label={mode === "light" ? "Chuyển sang chế độ tối" : "Chuyển sang chế độ sáng"}
                        sx={{ width: 48, height: 48 }}
                    >
                        {mode === "light" ? <DarkModeRoundedIcon /> : <LightModeRoundedIcon />}
                    </IconButton>
                    <IconButton
                        aria-label="Mở menu điều hướng"
                        aria-expanded={mobileOpen}
                        onClick={() => setMobileOpen(true)}
                        sx={{ width: 48, height: 48 }}
                    >
                        <MenuRoundedIcon />
                    </IconButton>
                </Toolbar>
            </AppBar>

            <Box
                component="main"
                sx={{
                    flexGrow: 1,
                    minWidth: 0,
                    overflow: "auto",
                    bgcolor: "background.default",
                    minHeight: "100vh",
                }}
            >
                <Stack
                    spacing={2}
                    sx={{
                        alignItems: "center",
                        mx: { xs: 2, sm: 3 },
                        pb: 5,
                        mt: { xs: 9, sm: 10, md: 0 },
                        "& > *": { width: "100%", maxWidth: 1700, minWidth: 0 },
                    }}
                >
                    <Stack
                        direction="row"
                        sx={{
                            alignItems: "center",
                            justifyContent: "space-between",
                            display: { xs: "none", md: "flex" },
                            pt: 1.5,
                            width: "100%",
                            maxWidth: 1700,
                        }}
                        spacing={2}
                    >
                        <NavBreadcrumbs />
                        <Stack direction="row" sx={{ alignItems: "center", gap: 1 }}>
                            <SearchBar />
                            <Tooltip title={mode === "light" ? "Chế độ tối" : "Chế độ sáng"}>
                                <IconButton size="small" onClick={toggleMode} aria-label="chuyển chế độ màu">
                                    {mode === "light" ? <DarkModeRoundedIcon /> : <LightModeRoundedIcon />}
                                </IconButton>
                            </Tooltip>
                            <Button
                                variant="outlined"
                                size="small"
                                startIcon={<LogoutRoundedIcon />}
                                onClick={onLogout}
                                color="inherit"
                            >
                                Đăng xuất
                            </Button>
                        </Stack>
                    </Stack>
                    {children}
                </Stack>
            </Box>
        </Box>
    );
}
