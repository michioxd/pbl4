import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import ts from "typescript";
import { createTheme } from "@mui/material/styles";
import { createAppTheme } from "./src/app/theme.ts";

for (const mode of ["light", "dark"]) {
    const theme = createAppTheme(mode);
    assert.equal(JSON.stringify(theme.palette), JSON.stringify(createTheme({ palette: { mode } }).palette));
    assert.equal(theme.shape.borderRadius, 4);
    assert.equal(theme.spacing(2), "16px");
    assert.equal(theme.motion.reducedMotion, "system");
}

// Exercise the actual Settings component through refreshes without a browser or test framework.
const require = createRequire(import.meta.url);
const state = [];
let cursor = 0;
let parking = { name: "Bãi xe ban đầu", address: "Địa chỉ ban đầu", isActive: true };
const react = {
    ...require("react"),
    useState(initial) {
        const index = cursor++;
        if (!(index in state)) state[index] = initial;
        return [
            state[index],
            (value) => {
                state[index] = value;
            },
        ];
    },
};
const module = { exports: {} };
const source = readFileSync(new URL("./src/features/operations/SettingsPage.tsx", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
new Function("require", "exports", compiled)((name) => {
    if (name === "react") return react;
    if (name === "@tanstack/react-query")
        return {
            useQuery: ({ queryKey }) => ({ data: queryKey[0] === "settings-parking" ? parking : undefined }),
            useMutation: () => ({ mutate() {} }),
        };
    if (name === "../../services/api") return { api: {}, refresh() {} };
    if (name === "../../shared/ui")
        return Object.fromEntries(["DataTable", "Page", "Panel", "QueryState"].map((key) => [key, key]));
    if (name === "../../shared/format") return { labels: {}, money: String };
    return require(name);
}, module.exports);
function field(label) {
    cursor = 0;
    const tree = module.exports.SettingsPage({ canWrite: true });
    function find(node) {
        if (!node || typeof node !== "object") return undefined;
        if (node.props?.label === label) return node;
        return []
            .concat(node.props?.children ?? [])
            .flat(Infinity)
            .map(find)
            .find(Boolean);
    }
    return find(tree);
}
assert.equal(field("Tên bãi").props.value, "Bãi xe ban đầu");
parking = { ...parking, name: "Bãi xe từ máy chủ" };
assert.equal(field("Tên bãi").props.value, "Bãi xe từ máy chủ");
field("Tên bãi").props.onChange({ target: { value: "Bản nháp chưa lưu" } });
field("Địa chỉ").props.onChange({ target: { value: "" } });
parking = { name: "Tên sau khi làm mới", address: "Địa chỉ sau khi làm mới", isActive: false };
assert.equal(field("Tên bãi").props.value, "Bản nháp chưa lưu");
assert.equal(field("Địa chỉ").props.value, "");
console.log("UI checks passed: unchanged palettes, MD2 defaults, reduced motion, and settings draft preservation.");
