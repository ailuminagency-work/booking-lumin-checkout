import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { build, type Plugin, type ResolvedConfig } from "vite";

function stagingJourneyEmbed(): Plugin {
  let config: ResolvedConfig;
  return {
    name: "staging-journey-embed",
    apply: "build",
    configResolved(resolved) { config = resolved; },
    async writeBundle(output) {
      if (config.env.VITE_WEBSITE_ADAPTATION_STAGING !== "true") return;
      // One independently importable ES module. Embedding sites need no
      // Checkout assets, global React, API keys or project configuration.
      if (!output.dir) throw new Error("Missing Checkout build directory");
      await build({
        configFile: false, mode: config.mode, root: config.root, envDir: config.envDir,
        plugins: [react()],
        define: {"process.env.NODE_ENV": JSON.stringify("production")},
        build: {
          outDir: output.dir, emptyOutDir: false, copyPublicDir: false,
          lib: {entry: "src/journey-embed.tsx", formats: ["es"], fileName: () => "journey-embed.js"},
          rollupOptions: {output: {inlineDynamicImports: true}},
        },
      });
    },
  };
}

export default defineConfig({
  base: process.env.VITE_BASE_PATH || "/",
  plugins: [react(), stagingJourneyEmbed()],
  server: {
    port: 5173,
    strictPort: true,
    allowedHosts: true,
  },
  test: {
    environment: "jsdom",
    css: { include: [/adapted-journey\.css/] },
    setupFiles: ["./src/test-setup.ts"],
  },
});
