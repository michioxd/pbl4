export interface NormalizedBox {
    x: number;
    y: number;
    width: number;
    height: number;
    coordinateSpace: "normalized";
}

export function readBoundingBox(value: unknown): NormalizedBox | null {
    if (!value || typeof value !== "object") return null;
    const box = value as Record<string, unknown>;
    const { x, y, width, height } = box;
    if (
        box.coordinateSpace !== "normalized" ||
        typeof x !== "number" ||
        typeof y !== "number" ||
        typeof width !== "number" ||
        typeof height !== "number" ||
        ![x, y, width, height].every(Number.isFinite)
    )
        return null;
    if (x < 0 || y < 0 || width <= 0 || height <= 0 || x + width > 1 || y + height > 1) return null;
    return { x, y, width, height, coordinateSpace: "normalized" };
}

export function projectBoundingBox(
    box: NormalizedBox,
    frameWidth: number,
    frameHeight: number,
    width: number,
    height: number,
) {
    if (![frameWidth, frameHeight, width, height].every((v) => Number.isFinite(v) && v > 0)) return null;
    const scale = Math.min(width / frameWidth, height / frameHeight);
    const videoWidth = frameWidth * scale;
    const videoHeight = frameHeight * scale;
    return {
        x: (width - videoWidth) / 2 + box.x * videoWidth,
        y: (height - videoHeight) / 2 + box.y * videoHeight,
        width: box.width * videoWidth,
        height: box.height * videoHeight,
    };
}
