import { readFileSync } from "node:fs";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const pkg = JSON.parse(
  readFileSync(new URL("./package.json", import.meta.url), "utf8"),
) as { version: string };

export default defineConfig({
  plugins: [react()],
  // App version is stamped into telemetry events at build time.
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  // Dev mirror of the production /ingest reverse proxy (see vercel.json):
  // PostHog traffic rides the app's own origin, which bypasses ad blockers.
  server: {
    // The single definition of the dev port. README, .claude/launch.json and
    // the e2e harness previously named three different ports (5173 / 3000 /
    // 3001), so anything that trusted the wrong one loaded a dead address and
    // concluded the app was broken. → PLAN-P0-1
    port: 5173,
    strictPort: true,
    proxy: {
      "/ingest": {
        target: "https://us.i.posthog.com",
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/ingest/, ""),
      },
    },
  },
  resolve: {
    alias: {
      "@": new URL("./src", import.meta.url).pathname,
    },
  },
  worker: {
    format: "es",
  },
  build: {
    target: "es2020",
  },
});

