// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - tanstackStart, viteReact, tailwindcss, tsConfigPaths, cloudflare (build-only),
//     componentTagger (dev-only), VITE_* env injection, @ path alias, React/TanStack dedupe,
//     error logger plugins, and sandbox detection (port/host/strictPort).
// You can pass additional config via defineConfig({ vite: { ... } }) if needed.
import { promises as fs } from "node:fs";
import { join } from "node:path";
import { defineConfig } from "@lovable.dev/vite-tanstack-config";

// Detect Lovable sandbox builds — those force Cloudflare/nitro and conflict
// with TanStack Start's SPA prerender. Outside the sandbox (your local
// `bun run build`), nitro is skipped, so we can safely emit a fully static
// SPA with a real dist/client/index.html that any web host can serve.
const isSandbox =
  process.env.LOVABLE_SANDBOX === "1" || !!process.env.SANDBOX;

// After the SPA build, TanStack Start writes the prerendered shell as
// dist/client/_shell.html. Most static hosts (ZimaOS file server, Apache,
// Nginx, Home Assistant) only serve index.html by default — rename it so a
// plain `dist/client/` upload Just Works.
function renameSpaShellPlugin() {
  return {
    name: "lovable:rename-spa-shell-to-index",
    apply: "build" as const,
    async closeBundle() {
      const candidates = [
        join(process.cwd(), "dist/client/_shell.html"),
        join(process.cwd(), "dist/_shell.html"),
      ];
      for (const src of candidates) {
        try {
          const dest = src.replace("_shell.html", "index.html");
          await fs.copyFile(src, dest);
        } catch {
          // file not present in this build flavour — ignore
        }
      }
    },
  };
}

export default defineConfig({
  tanstackStart: isSandbox
    ? { server: { entry: "server" } }
    : {
        spa: { enabled: true, prerender: { enabled: false } },
        prerender: { enabled: false, crawlLinks: false, pages: [] },
        pages: [],
      },
  vite: {
    plugins: [renameSpaShellPlugin()],
  },
});
