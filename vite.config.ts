import { defineConfig } from "vite";

export default defineConfig({
  clearScreen: false,
  build: { target: "es2022", chunkSizeWarningLimit: 4000 },
});
