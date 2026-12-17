import { defineConfig } from "vite";

// Tauri expects a fixed dev port and no screen clearing.
export default defineConfig({
  clearScreen: false,
  server: { port: 1420, strictPort: true },
  build: {
    target: "es2022",
    outDir: "dist",
    // Two windows: the overlay bar (index.html) and the drawing board (board.html).
    rollupOptions: { input: { main: "index.html", board: "board.html" } },
  },
});
