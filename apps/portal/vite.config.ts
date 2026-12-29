import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { demoEmbedSharePlugin } from "./demoEmbedSharePlugin";

export default defineConfig({
  base: process.env.VITE_BASE_PATH || "/",
  plugins: [react(), demoEmbedSharePlugin()],
  resolve: {
    alias: {
      "@lumin/templates": fileURLToPath(new URL("./src/demo-onboarding/lumin-templates.ts", import.meta.url)),
    },
  },
  // The reader of PDF files is only loaded for one, also inside its worker.
  worker: { format: "es" },
  server: {
    port: 5174,
    allowedHosts: true,
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test-setup.ts"],
  },
});
