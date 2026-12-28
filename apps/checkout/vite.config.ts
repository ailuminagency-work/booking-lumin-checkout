import { resolve } from "node:path";
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { build, type Plugin, type ResolvedConfig } from "vite";
import {testWebsiteEnabled} from "./src/installation-test-gate";

function stagingJourneyEmbed(): Plugin {
  let config: ResolvedConfig;
  return {
    name: "staging-journey-embed",
    apply: "build",
    configResolved(resolved) {
      config = resolved;
      if (testWebsiteEnabled(resolved.env)) {
        resolved.build.rollupOptions.input = {
          main: resolve(resolved.root, "index.html"),
          installation: resolve(resolved.root, "installation-test.html"),
        };
      }
    },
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
  plugins: [react(), stagingJourneyEmbed(), {
    name: "workspace-preview",
    apply: "serve",
    configureServer(server) {
      // A GitHub sync can replace already transformed files outside Checkout's root.
      // Watch these trees even before the editor has imported the modules.
      server.watcher.add(["../portal/src", "../../packages"].map(dir => resolve(server.config.root, dir)));
    },
    transformIndexHtml() {
      // Keep a visible recovery path even if the main import graph fails to link.
      return [{ tag: "script", attrs: { type: "module" }, injectTo: "body-prepend" as const,
        children: `import { showEditorStartup } from "/src/editor-entry.ts"; showEditorStartup();` }];
    },
  }],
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
