import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { createAppTheme } from "../src/app/theme";

for (const mode of ["light", "dark"] as const) {
    const theme = createAppTheme(mode);
    assert.equal(theme.palette.mode, mode);
    assert.ok(theme.typography.fontFamily?.includes("Google Sans"));
}
const app = readFileSync(new URL("../src/app/App.tsx", import.meta.url), "utf8");
const layout = readFileSync(new URL("../src/layouts/DashboardLayout.tsx", import.meta.url), "utf8");
assert.equal((app.match(/<ThemeProvider\b/g) ?? []).length, 1);
assert.ok(!app.includes('createAppTheme("light")'));
assert.ok(!layout.includes("ThemeProvider"));
assert.ok(app.includes('localStorage.getItem("colorMode")'));
console.log("Shared light/dark theme checks passed.");
