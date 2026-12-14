import { useState } from "react";
import BlockIcon from "@mui/icons-material/Block";
import CheckIcon from "@mui/icons-material/Check";
import FactCheckIcon from "@mui/icons-material/FactCheck";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
    Alert,
    Grid,
    Button,
    Dialog,
    DialogActions,
    DialogContent,
    DialogTitle,
    TextField,
    Typography,
} from "@mui/material";
import { api, refresh } from "../../services/api";
import { DataTable, Page, QueryState, Status } from "../../shared/ui";
import { dateTime } from "../../shared/format";

import { GateCameraPanel } from "./GateCameraPanel";

export function GatesPage({ canWrite }: { canWrite: boolean }) {
    const [page, setPage] = useState(1),
        [detectionId, setDetectionId] = useState<string>(),
        [reason, setReason] = useState("");
    const gates = useQuery({
        queryKey: ["monitoring-gates"],
        queryFn: () => api.gates.list.query({ page: 1 }),
    });
    const detections = useQuery({
        queryKey: ["detections", page],
        queryFn: () => api.gates.detections.query({ page }),
    });
    const verify = useMutation({
        mutationFn: (verified: boolean) =>
            api.gates.verify.mutate({ detectionId: detectionId!, verified, reason: reason.trim() }),
        onSuccess: async () => {
            setDetectionId(undefined);
            setReason("");
            await refresh();
        },
    });
    return (
        <Page title="Giám sát cổng" description="Video cổng vào và cổng ra với khung nhận diện biển số.">
            <QueryState pending={gates.isPending} error={gates.error} retry={gates.refetch} />
            <Grid container spacing={2}>
                <Grid size={{ xs: 12, md: 6 }}>
                    <GateCameraPanel direction="ENTRY" gates={gates.data?.items ?? []} canWrite={canWrite} />
                </Grid>
                <Grid size={{ xs: 12, md: 6 }}>
                    <GateCameraPanel direction="EXIT" gates={gates.data?.items ?? []} canWrite={canWrite} />
                </Grid>
            </Grid>
            <Typography variant="h6" component="h2">
                Lịch sử nhận diện
            </Typography>
            <QueryState pending={detections.isPending} error={detections.error} retry={detections.refetch} />
            {detections.data && (
                <DataTable
                    label="Lịch sử nhận diện biển số"
                    rows={detections.data.items}
                    page={page}
                    total={detections.data.total}
                    onPage={setPage}
                    columns={[
                        {
                            label: "Cổng",
                            render: (d) => gates.data?.items.find((g) => g.id === d.gateId)?.name ?? "Chưa xác định",
                        },
                        { label: "Biển số", render: (d) => d.plateNumber ?? "Không nhận diện" },
                        {
                            label: "Độ tin cậy",
                            render: (d) =>
                                d.confidence ? `${(Number(d.confidence) * 100).toLocaleString("vi-VN")}%` : "—",
                        },
                        { label: "Thời gian", render: (d) => dateTime(d.capturedAt) },
                        {
                            label: "Trạng thái",
                            render: (d) => (
                                <Status
                                    value={
                                        d.verified === true ? "COMPLETED" : d.verified === false ? "FAILED" : "PENDING"
                                    }
                                />
                            ),
                        },
                        {
                            label: "Xác minh",
                            render: (d) =>
                                canWrite ? (
                                    <Button
                                        startIcon={<FactCheckIcon />}
                                        onClick={() => {
                                            setDetectionId(d.id);
                                            setReason("");
                                            verify.reset();
                                        }}
                                    >
                                        Xử lý
                                    </Button>
                                ) : (
                                    "Chỉ xem"
                                ),
                        },
                    ]}
                />
            )}
            <Dialog open={!!detectionId} onClose={() => setDetectionId(undefined)} fullWidth maxWidth="sm">
                <DialogTitle>Xác minh thủ công</DialogTitle>
                <DialogContent>
                    <TextField
                        required
                        multiline
                        minRows={3}
                        fullWidth
                        label="Lý do xác minh"
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                        sx={{ mt: 1 }}
                    />
                    {verify.error && (
                        <Alert severity="error" sx={{ mt: 2 }}>
                            {verify.error.message}
                        </Alert>
                    )}
                </DialogContent>
                <DialogActions>
                    <Button onClick={() => setDetectionId(undefined)}>Hủy</Button>
                    <Button
                        color="error"
                        startIcon={<BlockIcon />}
                        disabled={!reason.trim() || verify.isPending}
                        onClick={() => verify.mutate(false)}
                    >
                        Từ chối
                    </Button>
                    <Button
                        variant="contained"
                        startIcon={<CheckIcon />}
                        disabled={!reason.trim() || verify.isPending}
                        onClick={() => verify.mutate(true)}
                    >
                        Xác nhận
                    </Button>
                </DialogActions>
            </Dialog>
        </Page>
    );
}
