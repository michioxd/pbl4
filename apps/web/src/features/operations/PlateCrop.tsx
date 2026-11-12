import { useMemo } from "react";
import { Box, Paper, Typography } from "@mui/material";
import { readBoundingBox } from "./cameraOverlay";

/**
 * Renders a plate snapshot cropped to its detected bounding box.
 * Only mounts when a snapshot is present; falls back to a labelled placeholder otherwise.
 */
export function PlateCrop({
    snapshotUrl,
    boundingBox,
    label,
}: {
    snapshotUrl?: string | null;
    boundingBox?: unknown;
    label: string;
}) {
    const crop = useMemo(() => {
        if (!snapshotUrl) return null;
        const box = readBoundingBox(boundingBox);
        if (!box) return { background: `url(${snapshotUrl}) center / contain no-repeat` };
        // background-position/background-size crop of a normalized bounding box:
        // scale the image so the box fills the element, then offset so the box's
        // top-left aligns to the element's top-left.
        const left = ((box.x / (1 - box.width)) * 100).toFixed(4);
        const top = ((box.y / (1 - box.height)) * 100).toFixed(4);
        return {
            backgroundImage: `url(${snapshotUrl})`,
            backgroundRepeat: "no-repeat",
            backgroundPosition: `${left}% ${top}%`,
            backgroundSize: `${(100 / box.width).toFixed(4)}% ${(100 / box.height).toFixed(4)}%`,
        };
    }, [snapshotUrl, boundingBox]);

    return (
        <Paper variant="outlined" sx={{ overflow: "hidden" }}>
            <Typography variant="caption" color="text.secondary" sx={{ px: 1, pt: 0.5, display: "block" }}>
                {label}
                {!snapshotUrl && " — Chưa có ảnh"}
            </Typography>
            <Box
                role="img"
                aria-label={snapshotUrl ? label : `${label}: chưa có ảnh`}
                sx={{
                    width: "100%",
                    aspectRatio: "3 / 1",
                    bgcolor: "grey.200",
                    ...crop,
                }}
            />
        </Paper>
    );
}
