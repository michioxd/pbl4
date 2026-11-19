import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Box, CssBaseline, ThemeProvider } from "@mui/material";
import { Navigate, Route, Routes } from "react-router-dom";
import { api, queryClient } from "../services/api";
import { createAppTheme } from "./theme";
import DashboardLayout from "../layouts/DashboardLayout";
import CustomerLayout from "../layouts/CustomerLayout";
import { LoginPage } from "../features/auth/LoginPage";
import { DashboardPage, AnalyticsPage } from "../features/dashboard/DashboardPage";
import { VehiclesPage } from "../features/vehicles/VehiclesPage";
import { ParkingPage } from "../features/parking/ParkingPage";
import { SessionsPage } from "../features/sessions/SessionsPage";
import { ParkedVehiclesPage } from "../features/sessions/ParkedVehiclesPage";
import { AdminPage, DevicesPage, GatesPage, SettingsPage } from "../features/operations/OperationsPages";
import { QueryState } from "../shared/ui";
import {
    CustomerHistoryPage,
    CustomerOverviewPage,
    CustomerVehiclesPage,
    CustomerWalletPage,
} from "../features/customer/CustomerPages";

export default function App() {
    const [mode, setMode] = useState<"light" | "dark">(() => {
        try {
            const saved = localStorage.getItem("colorMode");
            if (saved === "light" || saved === "dark") return saved;
        } catch {
            /* Storage can be unavailable. */
        }
        return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    });
    const theme = useMemo(() => createAppTheme(mode), [mode]);
    function toggleMode() {
        const next = mode === "light" ? "dark" : "light";
        setMode(next);
        try {
            localStorage.setItem("colorMode", next);
        } catch {
            /* Keep the in-memory preference. */
        }
    }
    return (
        <ThemeProvider theme={theme}>
            <CssBaseline enableColorScheme />
            <AppContent mode={mode} onToggleMode={toggleMode} />
        </ThemeProvider>
    );
}

function AppContent({ mode, onToggleMode }: { mode: "light" | "dark"; onToggleMode: () => void }) {
    const [logoutError, setLogoutError] = useState("");
    const user = useQuery({
        queryKey: ["me"],
        queryFn: () => api.auth.me.query(),
        refetchInterval: false,
    });
    const unauthorized =
        user.error && "data" in user.error && (user.error.data as { code?: string } | null)?.code === "UNAUTHORIZED";
    if (user.isPending)
        return (
            <Box sx={{ minHeight: "100dvh", display: "grid", placeItems: "center", bgcolor: "background.default" }}>
                <QueryState pending error={null} retry={user.refetch} />
            </Box>
        );
    if (unauthorized) return <LoginPage />;
    if (!user.data)
        return (
            <Box sx={{ p: 4 }}>
                <QueryState pending={false} error={user.error} retry={user.refetch} />
            </Box>
        );
    const logout = () => {
        void api.auth.logout
            .mutate()
            .then(() => {
                queryClient.clear();
                return user.refetch();
            })
            .catch(() => setLogoutError("Không thể đăng xuất. Vui lòng thử lại."));
    };
    if (user.data.role === "CUSTOMER")
        return (
            <CustomerLayout name={user.data.fullName} mode={mode} onToggleMode={onToggleMode} onLogout={logout}>
                {logoutError && (
                    <Alert severity="error" onClose={() => setLogoutError("")}>
                        {logoutError}
                    </Alert>
                )}
                <Routes>
                    <Route path="/me" element={<CustomerOverviewPage />} />
                    <Route path="/me/vehicles" element={<CustomerVehiclesPage />} />
                    <Route path="/me/wallet" element={<CustomerWalletPage />} />
                    <Route path="/me/history" element={<CustomerHistoryPage />} />
                    <Route path="*" element={<Navigate to="/me" replace />} />
                </Routes>
            </CustomerLayout>
        );
    const canWrite = user.data.role !== "VIEWER";
    return (
        <DashboardLayout
            mode={mode}
            onToggleMode={onToggleMode}
            user={{ name: user.data.fullName, role: user.data.role }}
            onLogout={logout}
        >
            {logoutError && (
                <Alert severity="error" onClose={() => setLogoutError("")}>
                    {logoutError}
                </Alert>
            )}
            <Routes>
                <Route path="/" element={<DashboardPage />} />
                <Route path="/parking" element={<ParkingPage canEdit={user.data.role === "ADMIN"} />} />
                <Route path="/vehicles" element={<VehiclesPage canWrite={canWrite} />} />
                <Route path="/gates" element={<GatesPage canWrite={canWrite} />} />
                <Route path="/parked" element={<ParkedVehiclesPage canWrite={canWrite} />} />
                <Route path="/visitors" element={<SessionsPage canWrite={canWrite} />} />
                <Route path="/history" element={<SessionsPage history canWrite={false} />} />
                <Route path="/analytics" element={<AnalyticsPage />} />
                <Route path="/devices" element={<DevicesPage canWrite={canWrite} />} />
                <Route
                    path="/settings"
                    element={
                        user.data.role === "ADMIN" ? (
                            <SettingsPage canWrite />
                        ) : (
                            <Alert severity="warning">Bạn không có quyền truy cập trang này.</Alert>
                        )
                    }
                />
                <Route
                    path="/admin"
                    element={
                        user.data.role === "ADMIN" ? (
                            <AdminPage canWrite />
                        ) : (
                            <Alert severity="warning">Bạn không có quyền truy cập trang này.</Alert>
                        )
                    }
                />
                <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
        </DashboardLayout>
    );
}
