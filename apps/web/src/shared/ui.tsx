import type { ReactNode } from "react";
import {
    Alert,
    Box,
    Button,
    Card,
    CardContent,
    Chip,
    CircularProgress,
    Stack,
    Table,
    TableBody,
    TableCell,
    TableContainer,
    TableHead,
    TablePagination,
    TableRow,
    Typography,
} from "@mui/material";

import { errorMessage, labels } from "./format";
export function Status({ value }: { value: string }) {
    return (
        <Chip
            size="small"
            variant="outlined"
            label={labels[value] ?? "Chưa xác định"}
            color={
                ["PAID", "COMPLETED", "AVAILABLE", "ACTIVE", "ONLINE", "online", "SUCCEEDED"].includes(value)
                    ? "success"
                    : ["FAILED", "OFFLINE", "offline", "DISPUTED", "BLACKLISTED"].includes(value)
                      ? "error"
                      : "default"
            }
        />
    );
}
export function Page({
    title,
    description,
    action,
    children,
}: {
    title: string;
    description?: string;
    action?: ReactNode;
    children: ReactNode;
}) {
    return (
        <Stack spacing={2} sx={{ width: "100%", maxWidth: 1700 }}>
            <Stack direction="row" sx={{ alignItems: "center", justifyContent: "space-between", gap: 2 }}>
                <Box>
                    <Typography variant="h6" component="h1">
                        {title}
                    </Typography>
                    {description && (
                        <Typography variant="body2" color="text.secondary">
                            {description}
                        </Typography>
                    )}
                </Box>
                {action}
            </Stack>
            {children}
        </Stack>
    );
}
export function Panel({ title, children }: { title?: string; children: ReactNode }) {
    return (
        <Card variant="outlined">
            <CardContent>
                {title && (
                    <Typography variant="subtitle2" sx={{ mb: 2 }}>
                        {title}
                    </Typography>
                )}
                {children}
            </CardContent>
        </Card>
    );
}
export function QueryState({ pending, error, retry }: { pending: boolean; error: Error | null; retry: () => unknown }) {
    if (pending)
        return (
            <Box role="status" aria-label="Đang tải dữ liệu" sx={{ p: 4, textAlign: "center" }}>
                <CircularProgress size={28} />
                <Typography sx={{ mt: 1 }}>Đang tải dữ liệu…</Typography>
            </Box>
        );
    if (error && (error as { data?: { code?: string } | null }).data?.code === "FORBIDDEN")
        return <Alert severity="warning">Bạn không có quyền truy cập chức năng này.</Alert>;
    return error ? (
        <Alert
            severity="error"
            action={
                <Button color="inherit" onClick={() => retry()}>
                    Thử lại
                </Button>
            }
        >
            {errorMessage(error) || "Không thể tải dữ liệu."}
        </Alert>
    ) : null;
}
export function DataTable<T extends { id: string }>({
    rows,
    columns,
    page,
    total,
    onPage,
}: {
    rows: T[];
    columns: { label: string; render: (row: T) => ReactNode }[];
    page?: number;
    total?: number;
    onPage?: (page: number) => void;
}) {
    return (
        <Card variant="outlined">
            <TableContainer>
                <Table size="small">
                    <TableHead>
                        <TableRow>
                            {columns.map((c) => (
                                <TableCell key={c.label} sx={{ whiteSpace: "nowrap", bgcolor: "action.hover" }}>
                                    {c.label}
                                </TableCell>
                            ))}
                        </TableRow>
                    </TableHead>
                    <TableBody>
                        {rows.length === 0 ? (
                            <TableRow>
                                <TableCell colSpan={columns.length} align="center" sx={{ py: 5 }}>
                                    Không có dữ liệu phù hợp.
                                </TableCell>
                            </TableRow>
                        ) : (
                            rows.map((row) => (
                                <TableRow key={row.id} hover>
                                    {columns.map((c) => (
                                        <TableCell key={c.label}>{c.render(row)}</TableCell>
                                    ))}
                                </TableRow>
                            ))
                        )}
                    </TableBody>
                </Table>
            </TableContainer>
            {onPage && (
                <TablePagination
                    component="div"
                    count={total ?? rows.length}
                    page={(page ?? 1) - 1}
                    onPageChange={(_, p) => onPage(p + 1)}
                    rowsPerPage={20}
                    rowsPerPageOptions={[20]}
                    labelRowsPerPage="Số dòng mỗi trang:"
                    labelDisplayedRows={({ from, to, count }) => `${from}–${to} / ${count}`}
                    getItemAriaLabel={(type) =>
                        type === "next"
                            ? "Trang sau"
                            : type === "previous"
                              ? "Trang trước"
                              : type === "first"
                                ? "Trang đầu"
                                : "Trang cuối"
                    }
                />
            )}
        </Card>
    );
}
