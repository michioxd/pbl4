import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import babel from "@rolldown/plugin-babel";
import { defineConfig } from "vite";

// https://vite.dev/config/
export default defineConfig({
    server: {
        proxy: {
            "/trpc": { target: "http://localhost:3000", ws: true },
            "/health": "http://localhost:3000",
            "/detector": {
                target: "http://localhost:8000",
                changeOrigin: true,
                rewrite: (path) => path.replace(/^\/detector/, ""),
            },
        },
        host: true,
    },
    plugins: [react(), babel({ presets: [reactCompilerPreset()] })],
});
