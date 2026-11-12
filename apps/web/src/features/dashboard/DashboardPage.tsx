import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Box, Button, Grid, Stack, TextField, Typography, useMediaQuery } from "@mui/material";
import { LineChart } from "@mui/x-charts/LineChart";
import { BarChart } from "@mui/x-charts/BarChart";
import { api } from "../../services/api";
import { DataTable, Page, Panel, QueryState, Status } from "../../shared/ui";
import { dateTime, money } from "../../shared/format";

const chartLocaleText = { loading: "Đang tải biểu đồ…", noData: "Không có dữ liệu trong khoảng thời gian này." };
const TIME_ZONE = "Asia/Ho_Chi_Minh";
const localDay = (date = new Date()) => {
    const parts = new Intl.DateTimeFormat("vi-VN", {
        timeZone: TIME_ZONE,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
    }).formatToParts(date);
    const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value;
    return `${part("year")}-${part("month")}-${part("day")}`;
};
const monthAgo = () => {
    const [year, month, day] = localDay().split("-").map(Number);
    return localDay(new Date(Date.UTC(year, month - 1, day - 30, 12)));
};
const shortDate = (date: string) =>
    new Intl.DateTimeFormat("vi-VN", {
        timeZone: TIME_ZONE,
        day: "2-digit",
        month: "2-digit",
    }).format(new Date(`${date.slice(0, 10)}T00:00:00+07:00`));
const chartMessage = (pending: boolean, error: unknown, empty: boolean) =>
    pending
        ? "Đang tải biểu đồ…"
        : error
          ? "Không thể tải dữ liệu biểu đồ."
          : empty
            ? "Không có dữ liệu trong khoảng thời gian này."
            : null;
function ReportData({
    report,
    includePeakHours = false,
}: {
    report: Awaited<ReturnType<typeof api.analytics.report.query>>;
    includePeakHours?: boolean;
}) {
    return (
        <Box
            component="details"
            sx={{ minWidth: 0, "& > summary": { cursor: "pointer", py: 1.5, typography: "body2" } }}
        >
            <summary>Xem dữ liệu biểu đồ dạng bảng</summary>
            <Stack spacing={2}>
                <DataTable
                    label="Dữ liệu vận hành theo ngày"
                    rows={report.daily.map((row) => ({ ...row, id: row.date }))}
                    columns={[
                        {
                            label: "Ngày",
                            render: (row) =>
                                new Intl.DateTimeFormat("vi-VN", { timeZone: TIME_ZONE }).format(
                                    new Date(`${row.date.slice(0, 10)}T00:00:00+07:00`),
                                ),
                        },
                        { label: "Lượt vào", align: "right", render: (row) => row.sessions.toLocaleString("vi-VN") },
                        { label: "Lượt ra", align: "right", render: (row) => row.exits.toLocaleString("vi-VN") },
                        { label: "Doanh thu", align: "right", render: (row) => money(row.revenueVnd) },
                        {
                            label: "Công suất",
                            align: "right",
                            render: (row) => `${row.occupancy.toLocaleString("vi-VN")}%`,
                        },
                    ]}
                />
                {includePeakHours && (
                    <DataTable
                        label="Số lượt xe theo khung giờ"
                        rows={report.peakHours.map((row) => ({ ...row, id: String(row.hour) }))}
                        columns={[
                            { label: "Khung giờ", render: (row) => `${String(row.hour).padStart(2, "0")}:00` },
                            { label: "Lượt xe", align: "right", render: (row) => row.count.toLocaleString("vi-VN") },
                        ]}
                    />
                )}
            </Stack>
        </Box>
    );
}

export function DashboardPage() {
    const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
    const summary = useQuery({
        queryKey: ["dashboard"],
        queryFn: () => api.dashboard.summary.query(),
    });
    const sessions = useQuery({
        queryKey: ["recent-sessions"],
        queryFn: () => api.sessions.list.query({ page: 1 }),
    });
    const report = useQuery({
        queryKey: ["dashboard-report"],
        queryFn: () =>
            api.analytics.report.query({
                from: `${monthAgo()}T00:00:00+07:00`,
                to: `${localDay()}T23:59:59+07:00`,
            }),
    });
    const data = summary.data;
    const metrics = data
        ? [
              ["Tổng số chỗ đỗ", Number(data.spaces.total).toLocaleString("vi-VN")],
              ["Chỗ đang trống", Number(data.spaces.available).toLocaleString("vi-VN")],
              ["Xe đang trong bãi", data.activeSessions.toLocaleString("vi-VN")],
              ["Lượt xe vào hôm nay", data.todaySessions.toLocaleString("vi-VN")],
              ...("todayExits" in data
                  ? [["Lượt xe ra hôm nay", Number(data.todayExits).toLocaleString("vi-VN")]]
                  : []),
              ["Doanh thu hôm nay", money(data.todayRevenueVnd)],
          ]
        : [];
    return (
        <Page title="Trang chủ">
            <QueryState pending={summary.isPending} error={summary.error} retry={summary.refetch} />
            <Grid container spacing={2} columns={12}>
                {metrics.map(([title, value]) => (
                    <Grid key={title} size={{ xs: 12, sm: 6, lg: title === "Doanh thu hôm nay" ? 12 : 3 }}>
                        <Panel>
                            <Typography variant="subtitle2">{title}</Typography>
                            <Typography
                                variant="h4"
                                component="p"
                                sx={{ my: 1, fontVariantNumeric: "tabular-nums", overflowWrap: "anywhere" }}
                            >
                                {value}
                            </Typography>
                            <Typography variant="caption" color="text.secondary">
                                {title.includes("hôm nay")
                                    ? "Ngày hiện tại - Giờ Việt Nam"
                                    : "Dữ liệu vận hành hiện tại"}
                            </Typography>
                        </Panel>
                    </Grid>
                ))}
                <Grid size={{ xs: 12, md: 8 }}>
                    <Grid container spacing={2}>
                        {[
                            {
                                title: "Lượt xe vào / ra theo ngày",
                                series: [
                                    { data: report.data?.daily.map((d) => d.sessions) ?? [], label: "Lượt vào" },
                                    { data: report.data?.daily.map((d) => d.exits) ?? [], label: "Lượt ra" },
                                ],
                            },
                            {
                                title: "Doanh thu theo ngày",
                                series: [
                                    {
                                        data: report.data?.daily.map((d) => d.revenueVnd) ?? [],
                                        label: "Doanh thu (₫)",
                                        color: "#2e7d32",
                                    },
                                ],
                            },
                        ].map((chart) => (
                            <Grid key={chart.title} size={{ xs: 12, lg: 6 }}>
                                <Panel title={chart.title}>
                                    {chartMessage(report.isPending, report.error, !report.data?.daily.length) ? (
                                        <Typography
                                            role="status"
                                            color={report.error ? "error" : "text.secondary"}
                                            sx={{
                                                minHeight: 240,
                                                display: "grid",
                                                alignContent: "center",
                                                textAlign: "center",
                                            }}
                                        >
                                            {chartMessage(report.isPending, report.error, !report.data?.daily.length)}
                                        </Typography>
                                    ) : (
                                        <LineChart
                                            localeText={chartLocaleText}
                                            skipAnimation={reducedMotion}
                                            height={240}
                                            xAxis={[
                                                {
                                                    scaleType: "point",
                                                    data: report.data!.daily.map((d) => shortDate(d.date)),
                                                },
                                            ]}
                                            series={chart.series.map((series) => ({ ...series, showMark: false }))}
                                        />
                                    )}
                                </Panel>
                            </Grid>
                        ))}
                    </Grid>
                </Grid>
                <Grid size={{ xs: 12, md: 4 }}>
                    <Panel title="Trạng thái hệ thống">
                        <Stack spacing={2}>
                            <Typography>
                                Cổng hoạt động: {data?.gates.active ?? "—"} / {data?.gates.total ?? "—"}
                            </Typography>
                            <Typography>
                                Thiết bị trực tuyến: {data?.devices.online ?? "—"} / {data?.devices.total ?? "—"}
                            </Typography>
                            <Alert severity="info">
                                Camera, nhận diện AI và điều khiển cổng sử dụng bộ tích hợp mô phỏng. Chưa có luồng
                                camera thật.
                            </Alert>
                            {data && Number(data.devices.total) > Number(data.devices.online) && (
                                <Alert severity="warning">Có thiết bị ngoại tuyến cần kiểm tra.</Alert>
                            )}
                        </Stack>
                    </Panel>
                </Grid>
                <Grid size={12}>
                    <Typography variant="h6" component="h2" sx={{ mb: 2 }}>
                        Hoạt động gần đây
                    </Typography>
                    <QueryState pending={sessions.isPending} error={sessions.error} retry={sessions.refetch} />
                    {sessions.data && (
                        <DataTable
                            label="Hoạt động xe gần đây"
                            rows={sessions.data.items.slice(0, 8)}
                            columns={[
                                { label: "Biển số xe", render: (s) => s.licensePlate },
                                {
                                    label: "Thời gian vào",
                                    render: (s) => dateTime(s.entryTime),
                                },
                                { label: "Thời gian ra", render: (s) => dateTime(s.exitTime) },
                                {
                                    label: "Trạng thái",
                                    render: (s) => <Status value={s.status} />,
                                },
                            ]}
                        />
                    )}
                </Grid>
            </Grid>
            {report.data && <ReportData report={report.data} />}
        </Page>
    );
}

export function AnalyticsPage() {
    const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
    const [from, setFrom] = useState(monthAgo);
    const [to, setTo] = useState(localDay);
    const query = useQuery({
        queryKey: ["report", from, to],
        queryFn: () =>
            api.analytics.report.query({
                from: `${from}T00:00:00+07:00`,
                to: `${to}T23:59:59+07:00`,
            }),
        enabled: !!from && !!to && from <= to,
    });
    const report = query.data;
    const validRange = !!from && !!to && from <= to;
    function exportCsv() {
        if (!report) return;
        const csv =
            "\uFEFFNgày,Lượt xe vào,Lượt xe ra,Doanh thu (VND),Công suất (%)\r\n" +
            report.daily
                .map((row) => [row.date.slice(0, 10), row.sessions, row.exits, row.revenueVnd, row.occupancy].join(","))
                .join("\r\n");
        const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8;" }));
        const a = document.createElement("a");
        a.href = url;
        a.download = `thong-ke-${from}-${to}.csv`;
        a.click();
        URL.revokeObjectURL(url);
    }
    return (
        <Page
            title="Thống kê"
            description="Số liệu tổng hợp trên máy chủ, không phụ thuộc phân trang."
            action={
                <Button variant="outlined" disabled={!report} onClick={exportCsv}>
                    Xuất CSV
                </Button>
            }
        >
            <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
                <TextField
                    size="small"
                    type="date"
                    label="Từ ngày"
                    value={from}
                    onChange={(e) => setFrom(e.target.value)}
                    slotProps={{ inputLabel: { shrink: true } }}
                />
                <TextField
                    size="small"
                    type="date"
                    label="Đến ngày"
                    value={to}
                    onChange={(e) => setTo(e.target.value)}
                    slotProps={{ inputLabel: { shrink: true } }}
                />
            </Stack>
            {!validRange ? (
                <Alert severity="error">
                    {!from || !to
                        ? "Vui lòng chọn đầy đủ ngày bắt đầu và ngày kết thúc."
                        : "Ngày bắt đầu phải trước hoặc bằng ngày kết thúc."}
                </Alert>
            ) : (
                <QueryState pending={query.isPending} error={query.error} retry={query.refetch} />
            )}
            {report && (
                <>
                    <Grid container spacing={2}>
                        {[
                            ["Doanh thu", money(report.revenueVnd)],
                            ["Lượt xe", report.sessions?.total ?? 0],
                            ["Khách vãng lai", report.sessions?.visitors ?? 0],
                            ["Xe đăng ký", report.sessions?.registered ?? 0],
                            ["Lượt hoàn tất", report.sessions?.completed ?? 0],
                        ].map(([title, value]) => (
                            <Grid key={title} size={{ xs: 12, sm: 6, lg: 3 }}>
                                <Panel title={String(title)}>
                                    <Typography
                                        variant="h4"
                                        component="p"
                                        sx={{ fontVariantNumeric: "tabular-nums", overflowWrap: "anywhere" }}
                                    >
                                        {typeof value === "number" ? value.toLocaleString("vi-VN") : value}
                                    </Typography>
                                </Panel>
                            </Grid>
                        ))}
                    </Grid>
                    <Grid container spacing={2}>
                        <Grid size={{ xs: 12, lg: 6 }}>
                            <Panel title="Doanh thu theo ngày">
                                <LineChart
                                    localeText={chartLocaleText}
                                    skipAnimation={reducedMotion}
                                    height={280}
                                    xAxis={[{ scaleType: "point", data: report.daily.map((r) => shortDate(r.date)) }]}
                                    series={[
                                        {
                                            data: report.daily.map((r) => r.revenueVnd),
                                            label: "Doanh thu (₫)",
                                            showMark: false,
                                            color: "#2e7d32",
                                        },
                                    ]}
                                />
                            </Panel>
                        </Grid>
                        <Grid size={{ xs: 12, lg: 6 }}>
                            <Panel title="Công suất theo ngày">
                                <LineChart
                                    localeText={chartLocaleText}
                                    skipAnimation={reducedMotion}
                                    height={280}
                                    xAxis={[{ scaleType: "point", data: report.daily.map((r) => shortDate(r.date)) }]}
                                    yAxis={[{ min: 0, max: 100 }]}
                                    series={[
                                        {
                                            data: report.daily.map((r) => r.occupancy),
                                            label: "Công suất (%)",
                                            showMark: false,
                                        },
                                    ]}
                                />
                            </Panel>
                        </Grid>
                        <Grid size={{ xs: 12, lg: 6 }}>
                            <Panel title="Lượt xe vào / ra theo ngày">
                                <BarChart
                                    localeText={chartLocaleText}
                                    skipAnimation={reducedMotion}
                                    height={280}
                                    xAxis={[{ scaleType: "band", data: report.daily.map((r) => shortDate(r.date)) }]}
                                    series={[
                                        { data: report.daily.map((r) => r.sessions), label: "Lượt vào" },
                                        { data: report.daily.map((r) => r.exits), label: "Lượt ra" },
                                    ]}
                                />
                            </Panel>
                        </Grid>
                        <Grid size={{ xs: 12, lg: 6 }}>
                            <Panel title="Khung giờ cao điểm">
                                {report.peakHours.length ? (
                                    <BarChart
                                        localeText={chartLocaleText}
                                        skipAnimation={reducedMotion}
                                        height={280}
                                        xAxis={[
                                            {
                                                scaleType: "band",
                                                data: report.peakHours.map(
                                                    (r) => `${String(r.hour).padStart(2, "0")}:00`,
                                                ),
                                            },
                                        ]}
                                        series={[{ data: report.peakHours.map((r) => r.count), label: "Lượt xe" }]}
                                    />
                                ) : (
                                    <Typography
                                        role="status"
                                        color="text.secondary"
                                        sx={{
                                            minHeight: 280,
                                            display: "grid",
                                            alignContent: "center",
                                            textAlign: "center",
                                        }}
                                    >
                                        Không có dữ liệu trong khoảng thời gian này.
                                    </Typography>
                                )}
                            </Panel>
                        </Grid>
                    </Grid>
                    <ReportData report={report} includePeakHours />
                </>
            )}
        </Page>
    );
}
