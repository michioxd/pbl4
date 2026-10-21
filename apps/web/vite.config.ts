import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import babel from "@rolldown/plugin-babel";
import { defineConfig } from "vite";

// https://vite.dev/config/
export default defineConfig({
    server: {
        proxy: {
            "/trpc": "http://localhost:3000",
            "/health": "http://localhost:3000",
        },
        host: true,
    },
    plugins: [react(), babel({ presets: [reactCompilerPreset()] })],
});
