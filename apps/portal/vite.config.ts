import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  base: process.env.VITE_BASE_PATH || "/",
  plugins: [react()],
  resolve: {
    alias: {
      "@lumin/templates": fileURLToPath(new URL("./src/demo-onboarding/lumin-templates.ts", import.meta.url)),
    },
  },
  server: {
    port: 5174,
    allowedHosts: true,
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test-setup.ts"],
  },
});
