import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Alert, Button, Checkbox, FormControlLabel, MenuItem, Stack, TextField } from "@mui/material";
import { api, refresh } from "../../services/api";
import { DataTable, Page, Panel, QueryState } from "../../shared/ui";
import { labels, money } from "../../shared/format";

type VehicleType = "CAR" | "MOTORBIKE" | "TRUCK" | "BUS" | "OTHER";
type GateStatus = "OPEN" | "CLOSED" | "MAINTENANCE";
export function SettingsPage({ canWrite }: { canWrite: boolean }) {
    const [lotNameDraft, setLotName] = useState<string>(),
        [lotAddressDraft, setLotAddress] = useState<string>(),
        [lotActiveDraft, setLotActive] = useState<boolean>();
    const [gateId, setGateId] = useState(""),
        [gateName, setGateName] = useState(""),
        [gateActive, setGateActive] = useState(true),
        [gateStatus, setGateStatus] = useState<GateStatus>("OPEN");
    const [vehicleType, setVehicleType] = useState<VehicleType>("MOTORBIKE"),
        [name, setName] = useState("Giá tiêu chuẩn"),
        [baseFee, setBaseFee] = useState(5000),
        [baseMinutes, setBaseMinutes] = useState(60),
        [additionalFee, setAdditionalFee] = useState(3000),
        [additionalMinutes, setAdditionalMinutes] = useState(60);
    const [siteNameDraft, setSiteName] = useState<string>(),
        [contactPhoneDraft, setContactPhone] = useState<string>();
    const [entryAutoCloseDraft, setEntryAutoClose] = useState<number>();
    const [exitAutoCloseDraft, setExitAutoClose] = useState<number>();
    const parking = useQuery({ queryKey: ["settings-parking"], queryFn: () => api.parking.get.query() });
    const lotName = lotNameDraft ?? parking.data?.name ?? "";
    const lotAddress = lotAddressDraft ?? parking.data?.address ?? "";
    const lotActive = lotActiveDraft ?? parking.data?.isActive ?? true;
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
            api.gates.save.mutate({ id: gateId, name: gateName.trim(), isActive: gateActive, status: gateStatus }),
        onSuccess: refresh,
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
    const result = (mutation: { error: Error | null; isSuccess: boolean }, success: string) => (
        <>
            {mutation.error && <Alert severity="error">{mutation.error.message}</Alert>}
            {mutation.isSuccess && <Alert severity="success">{success}</Alert>}
        </>
    );
    return (
        <Page title="Cấu hình vận hành" description="Bãi xe, cổng, biểu phí và tùy chọn hệ thống.">
            <Panel title="Bãi xe">
                <QueryState pending={parking.isPending} error={parking.error} retry={parking.refetch} />
                <Stack spacing={2}>
                    {canWrite && (
                        <Stack
                            direction={{ xs: "column", md: "row" }}
                            sx={{
                                gap: 2,
                                flexWrap: "wrap",
                                alignItems: { md: "center" },
                                "& > .MuiTextField-root": { flex: { md: "1 1 180px" }, minWidth: 0 },
                            }}
                        >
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
                                disabled={!parking.isSuccess || !lotName.trim() || saveLot.isPending}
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
                <QueryState pending={gates.isPending} error={gates.error} retry={gates.refetch} />
                <Stack spacing={2}>
                    {gates.data && (
                        <DataTable
                            label="Danh sách cổng"
                            rows={gates.data.items}
                            columns={[
                                {
                                    label: "Tên",
                                    render: (v) => (
                                        <Button
                                            onClick={() => {
                                                setGateId(v.id);
                                                setGateName(v.name);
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
                            ]}
                        />
                    )}
                    {canWrite && (
                        <Stack
                            direction={{ xs: "column", md: "row" }}
                            sx={{
                                gap: 2,
                                flexWrap: "wrap",
                                alignItems: { md: "center" },
                                "& > .MuiTextField-root": { flex: { md: "1 1 180px" }, minWidth: 0 },
                            }}
                        >
                            <TextField
                                label="Tên cổng"
                                required
                                value={gateName}
                                onChange={(e) => setGateName(e.target.value)}
                            />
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
                                disabled={!gateId || !gateName.trim() || saveGate.isPending}
                                onClick={() => saveGate.mutate()}
                            >
                                Lưu cổng
                            </Button>
                        </Stack>
                    )}
                    {result(saveGate, "Đã lưu cổng.")}
                </Stack>
            </Panel>
            <Panel title="Biểu phí">
                <QueryState pending={pricing.isPending} error={pricing.error} retry={pricing.refetch} />
                <Stack spacing={2}>
                    {pricing.data && (
                        <DataTable
                            label="Biểu phí đỗ xe"
                            rows={pricing.data}
                            columns={[
                                { label: "Tên", render: (v) => v.name },
                                { label: "Loại xe", render: (v) => labels[v.vehicleType] },
                                {
                                    label: "Mức đầu",
                                    align: "right",
                                    render: (v) => `${money(v.baseFeeVnd)} / ${v.baseMinutes} phút`,
                                },
                                {
                                    label: "Mức tiếp",
                                    align: "right",
                                    render: (v) => `${money(v.additionalFeeVnd)} / ${v.additionalMinutes} phút`,
                                },
                            ]}
                        />
                    )}
                    {canWrite && (
                        <Stack
                            direction={{ xs: "column", md: "row" }}
                            sx={{
                                gap: 2,
                                flexWrap: "wrap",
                                alignItems: { md: "center" },
                                "& > .MuiTextField-root": { flex: { md: "1 1 180px" }, minWidth: 0 },
                            }}
                        >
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
                </Stack>
            </Panel>
            <Panel title="Tùy chọn hệ thống">
                <QueryState pending={system.isPending} error={system.error} retry={system.refetch} />
                <Stack spacing={2}>
                    <TextField
                        label="Tên địa điểm"
                        required
                        value={siteName}
                        onChange={(e) => setSiteName(e.target.value)}
                        disabled={!canWrite || !system.isSuccess || savePreferences.isPending}
                    />
                    <TextField
                        label="Số điện thoại liên hệ"
                        value={contactPhone}
                        onChange={(e) => setContactPhone(e.target.value)}
                        disabled={!canWrite || !system.isSuccess || savePreferences.isPending}
                    />
                    <TextField
                        label="Tự đóng cổng vào sau (giây)"
                        type="number"
                        value={entryAutoClose}
                        onChange={(e) => setEntryAutoClose(Number(e.target.value))}
                        disabled={!canWrite || !system.isSuccess || savePreferences.isPending}
                        helperText="0 = giữ mở thủ công"
                    />
                    <TextField
                        label="Tự đóng cổng ra sau (giây)"
                        type="number"
                        value={exitAutoClose}
                        onChange={(e) => setExitAutoClose(Number(e.target.value))}
                        disabled={!canWrite || !system.isSuccess || savePreferences.isPending}
                        helperText="0 = giữ mở thủ công"
                    />
                    {canWrite && (
                        <Button
                            variant="contained"
                            disabled={!system.isSuccess || savePreferences.isPending || !siteName.trim()}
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
