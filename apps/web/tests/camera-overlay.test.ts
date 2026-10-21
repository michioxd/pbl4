import { strict as assert } from "node:assert";
import { projectBoundingBox, readBoundingBox } from "../src/features/operations/cameraOverlay";
const box = readBoundingBox({ x: 0.25, y: 0.25, width: 0.5, height: 0.5, coordinateSpace: "normalized" });
assert.ok(box);
assert.deepEqual(projectBoundingBox(box, 1920, 1080, 960, 540), { x: 240, y: 135, width: 480, height: 270 });
assert.deepEqual(projectBoundingBox(box, 1920, 1080, 400, 400), { x: 100, y: 143.75, width: 200, height: 112.5 });
assert.equal(projectBoundingBox(box, 0, 1080, 400, 400), null);
for (const invalid of [
    null,
    {},
    { ...box, x: 0.9 },
    { ...box, width: -1 },
    { ...box, x: NaN },
    { ...box, coordinateSpace: "pixels" },
])
    assert.equal(readBoundingBox(invalid), null);
console.log("Camera overlay geometry checks passed.");
