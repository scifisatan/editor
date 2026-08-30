import { Profiler, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./app/globals.css";
import Editor from "./components/editor/Editor";
import { installPerformanceMonitor, recordPerformance } from "./lib/performance/devTrace";
import { initTelemetry } from "./lib/telemetry";

if (import.meta.env.DEV) installPerformanceMonitor();
initTelemetry();


function onRender(
  _id: string,
  _phase: "mount" | "update" | "nested-update",
  actualDuration: number,
): void {
  if (import.meta.env.DEV) recordPerformance("react-commit", actualDuration);
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Profiler id="Editor" onRender={onRender}>
      <Editor />
    </Profiler>
  </StrictMode>,
);
