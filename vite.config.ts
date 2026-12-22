import { readFileSync } from "node:fs";
import { defaultClientConditions, defineConfig } from "vite";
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
  server: {
    // The single definition of the dev port. README, .claude/launch.json and
    // the e2e harness previously named three different ports (5173 / 3000 /
    // 3001), so anything that trusted the wrong one loaded a dead address and
    // concluded the app was broken. → PLAN-P0-1
    port: 5173,
    strictPort: true,
  },
  // Only the transcription worker imports this, so Vite would otherwise first
  // meet it mid-session and reload the page to pre-bundle it: in dev, clicking
  // "Generate captions" threw away whatever was open.
  optimizeDeps: {
    include: ["@huggingface/transformers"],
  },
  resolve: {
    // The ONNX runtime's wasm is an explicit asset of transcribe.worker.ts.
    // Without this condition its bundle drags in a second, 27 MB copy.
    conditions: ["onnxruntime-web-use-extern-wasm", ...defaultClientConditions],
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