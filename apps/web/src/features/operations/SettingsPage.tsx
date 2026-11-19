import { useEffect, useState } from "react";
import DeleteIcon from "@mui/icons-material/Delete";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Alert, Button, Checkbox, FormControlLabel, MenuItem, Stack, TextField } from "@mui/material";
import { api, refresh } from "../../services/api";
import { DataTable, Page, Panel, QueryState } from "../../shared/ui";
import { labels, money } from "../../shared/format";

type VehicleType = "CAR" | "MOTORBIKE" | "TRUCK" | "BUS" | "OTHER";
type GateStatus = "OPEN" | "CLOSED" | "MAINTENANCE";
type GateType = "ENTRY" | "EXIT" | "BOTH";

export function SettingsPage({ canWrite }: { canWrite: boolean }) {
    const [lotName, setLotName] = useState(""),
        [lotAddress, setLotAddress] = useState(""),
        [lotActive, setLotActive] = useState(true);
    const [gateId, setGateId] = useState(""),
        [gateName, setGateName] = useState(""),
        [gateType, setGateType] = useState<GateType>("ENTRY"),
        [gateActive, setGateActive] = useState(true),
        [gateStatus, setGateStatus] = useState<GateStatus>("CLOSED");
    const [vehicleType, setVehicleType] = useState<VehicleType>("MOTORBIKE"),
        [name, setName] = useState("Giá tiêu chuẩn"),
        [baseFee, setBaseFee] = useState(5000),
        [baseMinutes, setBaseMinutes] = useState(60),
        [additionalFee, setAdditionalFee] = useState(3000),
        [additionalMinutes, setAdditionalMinutes] = useState(60);
    const [siteNameDraft, setSiteName] = useState<string>(),
        [contactPhoneDraft, setContactPhone] = useState<string>(),
        [entryAutoCloseDraft, setEntryAutoClose] = useState<number>(),
        [exitAutoCloseDraft, setExitAutoClose] = useState<number>();
    const parking = useQuery({ queryKey: ["settings-parking"], queryFn: () => api.parking.get.query() });
    const gates = useQuery({ queryKey: ["settings-gates"], queryFn: () => api.gates.list.query({ page: 1 }) });
    const pricing = useQuery({
        queryKey: ["pricing"],
        queryFn: () => api.parking.pricingRules.query(),
    });
    const system = useQuery({
        queryKey: ["settings", "preferences"],
        queryFn: () => api.settings.get.query({ key: "preferences" }),
    });
    const preferenceValue = system.data && !Array.isArray(system.data) ? system.data.value : undefined;
    const siteName =
        siteNameDraft ??
        (typeof preferenceValue === "object" &&
        preferenceValue !== null &&
        "siteName" in preferenceValue &&
        typeof preferenceValue.siteName === "string"
            ? preferenceValue.siteName
            : "");
    const contactPhone =
        contactPhoneDraft ??
        (typeof preferenceValue === "object" &&
        preferenceValue !== null &&
        "contactPhone" in preferenceValue &&
        typeof preferenceValue.contactPhone === "string"
            ? preferenceValue.contactPhone
            : "");
    const entryAutoClose =
        entryAutoCloseDraft ??
        (typeof preferenceValue === "object" &&
        preferenceValue !== null &&
        "entryBarrierAutoCloseSeconds" in preferenceValue &&
        typeof preferenceValue.entryBarrierAutoCloseSeconds === "number"
            ? preferenceValue.entryBarrierAutoCloseSeconds
            : 5);
    const exitAutoClose =
        exitAutoCloseDraft ??
        (typeof preferenceValue === "object" &&
        preferenceValue !== null &&
        "exitBarrierAutoCloseSeconds" in preferenceValue &&
        typeof preferenceValue.exitBarrierAutoCloseSeconds === "number"
            ? preferenceValue.exitBarrierAutoCloseSeconds
            : 5);
    const saveLot = useMutation({
        mutationFn: () =>
            api.parking.save.mutate({
                name: lotName.trim(),
                address: lotAddress.trim() || undefined,
                isActive: lotActive,
            }),
        onSuccess: refresh,
    });
    const saveGate = useMutation({
        mutationFn: () =>
            api.gates.save.mutate({
                id: gateId || undefined,
                name: gateName.trim(),
                type: gateType,
                isActive: gateActive,
                status: gateStatus,
            }),
        onSuccess: async () => {
            setGateId("");
            setGateName("");
            await refresh();
        },
    });
    const removeGate = useMutation({
        mutationFn: (id: string) => api.gates.remove.mutate({ id }),
        onSuccess: async (_, deletedId) => {
            if (gateId === deletedId) {
                setGateId("");
                setGateName("");
            }
            await refresh();
        },
    });
    const pricingValid =
        !!name.trim() &&
        [baseFee, baseMinutes, additionalFee, additionalMinutes].every(Number.isInteger) &&
        baseFee >= 0 &&
        additionalFee >= 0 &&
        baseMinutes > 0 &&
        additionalMinutes > 0;
    const savePricing = useMutation({
        mutationFn: () =>
            api.parking.savePricingRule.mutate({
                name: name.trim(),
                vehicleType,
                baseFeeVnd: baseFee,
                baseMinutes,
                additionalFeeVnd: additionalFee,
                additionalMinutes,
                maxDailyFeeVnd: null,
                isActive: true,
            }),
        onSuccess: refresh,
    });
    const removePricing = useMutation({
        mutationFn: (id: string) => api.parking.removePricingRule.mutate({ id }),
        onSuccess: refresh,
    });
    const savePreferences = useMutation({
        mutationFn: () =>
            api.settings.save.mutate({
                key: "preferences",
                value: {
                    siteName: siteName.trim(),
                    contactPhone: contactPhone.trim() || undefined,
                    entryBarrierAutoCloseSeconds: entryAutoClose,
                    exitBarrierAutoCloseSeconds: exitAutoClose,
                },
            }),
        onSuccess: refresh,
    });
    useEffect(() => {
        if (!parking.data) return;
        setLotName(parking.data.name);
        setLotAddress(parking.data.address ?? "");
        setLotActive(parking.data.isActive);
    }, [parking.data]);
    const result = (mutation: { error: Error | null; isSuccess: boolean }, success: string) => (
        <>
            {mutation.error && <Alert severity="error">{mutation.error.message}</Alert>}
            {mutation.isSuccess && <Alert severity="success">{success}</Alert>}
        </>
    );
    return (
        <Page title="Cấu hình vận hành" description="Bãi xe, cổng, biểu phí và tùy chọn hệ thống.">
            <QueryState
                pending={parking.isPending || gates.isPending}
                error={parking.error ?? gates.error}
                retry={() => {
                    void parking.refetch();
                    void gates.refetch();
                }}
            />
            <Panel title="Bãi xe">
                <Stack spacing={2}>
                    {canWrite && (
                        <Stack direction={{ xs: "column", md: "row" }} sx={{ gap: 1 }}>
                            <TextField
                                label="Tên bãi"
                                required
                                value={lotName}
                                onChange={(e) => setLotName(e.target.value)}
                            />
                            <TextField
                                label="Địa chỉ"
                                value={lotAddress}
                                onChange={(e) => setLotAddress(e.target.value)}
                            />
                            <FormControlLabel
                                control={
                                    <Checkbox checked={lotActive} onChange={(e) => setLotActive(e.target.checked)} />
                                }
                                label="Hoạt động"
                            />
                            <Button
                                variant="contained"
                                disabled={!lotName.trim() || saveLot.isPending}
                                onClick={() => saveLot.mutate()}
                            >
                                Lưu bãi xe
                            </Button>
                        </Stack>
                    )}{" "}
                    {result(saveLot, "Đã lưu bãi xe.")}
                </Stack>
            </Panel>
            <Panel title="Cổng">
                <Stack spacing={2}>
                    {gates.data && (
                        <DataTable
                            rows={gates.data.items}
                            columns={[
                                {
                                    label: "Tên",
                                    render: (v) => (
                                        <Button
                                            onClick={() => {
                                                setGateId(v.id);
                                                setGateName(v.name);
                                                setGateType(v.type as GateType);
                                                setGateActive(v.isActive);
                                                setGateStatus(v.status);
                                            }}
                                        >
                                            {v.name}
                                        </Button>
                                    ),
                                },
                                { label: "Loại", render: (v) => labels[v.type] },
                                { label: "Trạng thái", render: (v) => labels[v.status] },
                                ...(canWrite
                                    ? [
                                          {
                                              label: "Thao tác",
                                              render: (v: NonNullable<typeof gates.data>["items"][number]) => (
                                                  <Button
                                                      size="small"
                                                      color="error"
                                                      startIcon={<DeleteIcon />}
                                                      disabled={removeGate.isPending}
                                                      onClick={() => removeGate.mutate(v.id)}
                                                  >
                                                      Xóa
                                                  </Button>
                                              ),
                                          },
                                      ]
                                    : []),
                            ]}
                        />
                    )}
                    {canWrite && (
                        <Stack direction={{ xs: "column", md: "row" }} sx={{ gap: 1 }}>
                            <TextField
                                label="Tên cổng"
                                required
                                value={gateName}
                                onChange={(e) => setGateName(e.target.value)}
                            />
                            <TextField
                                select
                                label="Loại cổng"
                                value={gateType}
                                onChange={(e) => setGateType(e.target.value as GateType)}
                            >
                                {(["ENTRY", "EXIT", "BOTH"] as const).map((v) => (
                                    <MenuItem key={v} value={v}>
                                        {labels[v]}
                                    </MenuItem>
                                ))}
                            </TextField>
                            <TextField
                                select
                                label="Trạng thái"
                                value={gateStatus}
                                onChange={(e) => setGateStatus(e.target.value as GateStatus)}
                            >
                                {(["OPEN", "CLOSED", "MAINTENANCE"] as const).map((v) => (
                                    <MenuItem key={v} value={v}>
                                        {labels[v]}
                                    </MenuItem>
                                ))}
                            </TextField>
                            <FormControlLabel
                                control={
                                    <Checkbox checked={gateActive} onChange={(e) => setGateActive(e.target.checked)} />
                                }
                                label="Hoạt động"
                            />
                            <Button
                                variant="contained"
                                disabled={!gateName.trim() || saveGate.isPending}
                                onClick={() => saveGate.mutate()}
                            >
                                {gateId ? "Lưu cổng" : "Thêm cổng"}
                            </Button>
                            {gateId && (
                                <Button
                                    variant="outlined"
                                    onClick={() => {
                                        setGateId("");
                                        setGateName("");
                                    }}
                                >
                                    Hủy chọn
                                </Button>
                            )}
                        </Stack>
                    )}
                    {result(saveGate, "Đã lưu cổng.")}
                    {result(removeGate, "Đã xóa cổng.")}
                </Stack>
            </Panel>
            <Panel title="Biểu phí">
                <Stack spacing={2}>
                    {pricing.data && (
                        <DataTable
                            rows={pricing.data}
                            columns={[
                                { label: "Tên", render: (v) => v.name },
                                { label: "Loại xe", render: (v) => labels[v.vehicleType] },
                                { label: "Mức đầu", render: (v) => `${money(v.baseFeeVnd)} / ${v.baseMinutes} phút` },
                                {
                                    label: "Mức tiếp",
                                    render: (v) => `${money(v.additionalFeeVnd)} / ${v.additionalMinutes} phút`,
                                },
                                ...(canWrite
                                    ? [
                                          {
                                              label: "Thao tác",
                                              render: (v: NonNullable<typeof pricing.data>[number]) => (
                                                  <Button
                                                      size="small"
                                                      color="error"
                                                      startIcon={<DeleteIcon />}
                                                      disabled={removePricing.isPending}
                                                      onClick={() => removePricing.mutate(v.id)}
                                                  >
                                                      Xóa
                                                  </Button>
                                              ),
                                          },
                                      ]
                                    : []),
                            ]}
                        />
                    )}
                    {canWrite && (
                        <Stack direction={{ xs: "column", md: "row" }} sx={{ gap: 1 }}>
                            <TextField label="Tên biểu phí" value={name} onChange={(e) => setName(e.target.value)} />
                            <TextField
                                select
                                label="Loại xe"
                                value={vehicleType}
                                onChange={(e) => setVehicleType(e.target.value as VehicleType)}
                            >
                                {(["CAR", "MOTORBIKE", "TRUCK", "BUS", "OTHER"] as const).map((v) => (
                                    <MenuItem key={v} value={v}>
                                        {labels[v]}
                                    </MenuItem>
                                ))}
                            </TextField>
                            {[
                                ["Phí đầu (VND)", baseFee, setBaseFee],
                                ["Số phút đầu", baseMinutes, setBaseMinutes],
                                ["Phí tiếp (VND)", additionalFee, setAdditionalFee],
                                ["Chu kỳ tiếp (phút)", additionalMinutes, setAdditionalMinutes],
                            ].map(([label, value, setter]) => (
                                <TextField
                                    key={String(label)}
                                    type="number"
                                    label={String(label)}
                                    value={value as number}
                                    onChange={(e) => (setter as (value: number) => void)(Number(e.target.value))}
                                />
                            ))}
                            <Button
                                variant="contained"
                                disabled={!pricingValid || savePricing.isPending}
                                onClick={() => savePricing.mutate()}
                            >
                                Thêm
                            </Button>
                        </Stack>
                    )}
                    {!pricingValid && canWrite && (
                        <Alert severity="info">Phí phải là số nguyên không âm; số phút phải là số nguyên dương.</Alert>
                    )}
                    {result(savePricing, "Đã lưu biểu phí.")}
                    {result(removePricing, "Đã xóa biểu phí.")}
                </Stack>
            </Panel>
            <Panel title="Tùy chọn hệ thống">
                <Stack spacing={2}>
                    <TextField
                        label="Tên địa điểm"
                        required
                        value={siteName}
                        onChange={(e) => setSiteName(e.target.value)}
                        disabled={!canWrite}
                    />
                    <TextField
                        label="Số điện thoại liên hệ"
                        value={contactPhone}
                        onChange={(e) => setContactPhone(e.target.value)}
                        disabled={!canWrite}
                    />
                    <TextField
                        label="Tự đóng cổng vào sau (giây)"
                        type="number"
                        value={entryAutoClose}
                        onChange={(e) => setEntryAutoClose(Number(e.target.value))}
                        disabled={!canWrite}
                        helperText="0 = giữ mở thủ công"
                    />
                    <TextField
                        label="Tự đóng cổng ra sau (giây)"
                        type="number"
                        value={exitAutoClose}
                        onChange={(e) => setExitAutoClose(Number(e.target.value))}
                        disabled={!canWrite}
                        helperText="0 = giữ mở thủ công"
                    />
                    {canWrite && (
                        <Button
                            variant="contained"
                            disabled={savePreferences.isPending || !siteName.trim()}
                            onClick={() => savePreferences.mutate()}
                        >
                            Lưu tùy chọn
                        </Button>
                    )}
                    {result(savePreferences, "Đã lưu tùy chọn.")}
                </Stack>
            </Panel>
        </Page>
    );
}
