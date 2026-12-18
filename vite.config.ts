import { defineConfig } from "vite";

// Tauri expects a fixed dev port and no screen clearing.
export default defineConfig({
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    // Same isolation headers as the app (tauri.conf.json), so the models can use several CPU threads.
    headers: { "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "require-corp" },
  },
  preview: { headers: { "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "require-corp" } },
  worker: { format: "es" },
  build: {
    target: "es2022",
    outDir: "dist",
    // Two windows: the overlay bar (index.html) and the drawing board (board.html).
    rollupOptions: { input: { main: "index.html", board: "board.html", overlay: "overlay.html" } },
  },
});
