import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig as defineLovableConfig } from "@lovable.dev/vite-tanstack-config";
import { defineConfig } from "vite";
import tsconfigPaths from "vite-tsconfig-paths";

const isLovableSandbox =
  process.env.LOVABLE_SANDBOX === "1" ||
  process.env.SANDBOX === "1" ||
  Boolean(process.env.LOVABLE_PREVIEW_HOST);

// In Lovable, keep the normal TanStack Start server build so the preview works.
// On your Windows/ZimaOS build, use a plain static Vite build instead. This
// avoids the known TanStack/Nitro prerender bug that looks for dist/server/server.js.
export default isLovableSandbox
  ? defineLovableConfig({
      tanstackStart: { server: { entry: "server" } },
    })
  : defineConfig({
      base: "/",
      plugins: [tailwindcss(), tsconfigPaths(), react()],
      resolve: {
        alias: {
          "@": path.resolve(__dirname, "./src"),
        },
      },
      build: {
        outDir: "dist/client",
        emptyOutDir: true,
      },
    });
