// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - tanstackStart, viteReact, tailwindcss, tsConfigPaths, cloudflare (build-only),
//     componentTagger (dev-only), VITE_* env injection, @ path alias, React/TanStack dedupe,
//     error logger plugins, and sandbox detection (port/host/strictPort).
// You can pass additional config via defineConfig({ vite: { ... } }) if needed.
import { defineConfig } from "@lovable.dev/vite-tanstack-config";

// Detect Lovable sandbox builds — those force Cloudflare/nitro and conflict
// with TanStack Start's SPA prerender. Outside the sandbox (your local
// `bun run build`), nitro is skipped, so we can safely emit a fully static
// SPA with a real dist/client/index.html that any web host can serve.
const isSandbox =
  process.env.LOVABLE_SANDBOX === "1" || !!process.env.SANDBOX;

export default defineConfig({
  tanstackStart: isSandbox
    ? { server: { entry: "server" } }
    : {
        spa: {
          enabled: true,
          prerender: { outputPath: "/index" },
        },
      },
});
