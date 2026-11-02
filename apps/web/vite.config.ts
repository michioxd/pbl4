import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import babel from "@rolldown/plugin-babel";
import { defineConfig } from "vite";

// https://vite.dev/config/
export default defineConfig({
    server: {
        proxy: {
            "/trpc": { target: "http://127.0.0.1:3000", ws: true },
            "/health": "http://127.0.0.1:3000",
            "/detector": {
                target: "http://127.0.0.1:8000",
                changeOrigin: true,
                rewrite: (path) => path.replace(/^\/detector/, ""),
            },
        },
        host: true,
    },
    plugins: [react(), babel({ presets: [reactCompilerPreset()] })],
});
