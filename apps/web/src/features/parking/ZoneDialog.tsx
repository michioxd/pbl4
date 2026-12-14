import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField } from "@mui/material";
import { api, refresh } from "../../services/api";

type Zone = { id: string; name: string; floor: number };
export function ZoneDialog({ zone, onClose }: { zone: Zone | null; onClose: () => void }) {
    const [name, setName] = useState(zone?.name ?? "");
    const [floor, setFloor] = useState(String(zone?.floor ?? 1));
    const save = useMutation({
        mutationFn: () => api.parking.saveZone.mutate({ id: zone?.id, name, floor: Number(floor) }),
        onSuccess: async () => {
            await refresh();
            onClose();
        },
    });
    const validFloor =
        floor.trim() !== "" && Number.isInteger(Number(floor)) && Number(floor) >= -20 && Number(floor) <= 200;
    return (
        <Dialog open onClose={save.isPending ? undefined : onClose} fullWidth maxWidth="sm">
            <Stack
                component="form"
                onSubmit={(event) => {
                    event.preventDefault();
                    if (validFloor && name.trim()) save.mutate();
                }}
            >
                <DialogTitle>{zone ? "Chỉnh sửa khu vực" : "Thêm khu vực"}</DialogTitle>
                <DialogContent>
                    <Stack spacing={2} sx={{ pt: 1 }}>
                        <TextField
                            required
                            autoFocus
                            label="Tên khu vực"
                            value={name}
                            onChange={(event) => setName(event.target.value)}
                            slotProps={{ htmlInput: { maxLength: 64 } }}
                        />
                        <TextField
                            required
                            type="number"
                            label="Tầng"
                            value={floor}
                            onChange={(event) => setFloor(event.target.value)}
                            error={!validFloor}
                            helperText="Tầng hầm dùng số âm, tầng trệt là 0."
                            slotProps={{ htmlInput: { min: -20, max: 200, step: 1 } }}
                        />
                        {save.error && <Alert severity="error">{save.error.message}</Alert>}
                    </Stack>
                </DialogContent>
                <DialogActions>
                    <Button disabled={save.isPending} onClick={onClose}>
                        Hủy
                    </Button>
                    <Button type="submit" variant="contained" disabled={save.isPending || !name.trim() || !validFloor}>
                        {save.isPending ? "Đang lưu…" : "Lưu khu vực"}
                    </Button>
                </DialogActions>
            </Stack>
        </Dialog>
    );
}
