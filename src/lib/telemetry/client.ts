/**
 * TelemetryClient — PostHog + Sentry bootstrap with a strict no-op fallback.
 *
 * - No `VITE_POSTHOG_KEY` / `VITE_SENTRY_DSN` (or a non-browser environment):
 *   the corresponding sink is fully disabled. Events are still recorded into
 *   a small local ring buffer so dev tooling and unit tests can inspect what
 *   WOULD have been sent.
 * - With keys: posthog-js and @sentry/react are loaded via dynamic import so
 *   neither blocks the editor's first paint. Captures made before PostHog
 *   finishes loading are queued and flushed on init.
 * - Sink split: PostHog = product analytics + replay; Sentry = exceptions,
 *   stack traces, performance tracing. `captureException` delivers to both.
 * - Autocapture is deliberately OFF: this editor has a purpose-built event
 *   model (see telemetry notes) — raw click/mouse noise is worse than none.
 * - Telemetry must NEVER throw into the editor: every sink call is guarded.
 */
import type { PostHog } from "posthog-js";

type TelemetryProps = Record<string, unknown>;
type SentryClient = typeof import("@sentry/react");

export interface TelemetryEventRecord {
  name: string;
  props: TelemetryProps;
  at: number;
}

const POSTHOG_KEY = import.meta.env.VITE_POSTHOG_KEY;
const configuredPostHogHost = import.meta.env.VITE_POSTHOG_HOST;
// Keep old Vercel environment values from sending traffic to the removed proxy.
const POSTHOG_HOST =
  configuredPostHogHost === "/ingest"
    ? "https://us.i.posthog.com"
    : (configuredPostHogHost ?? "https://us.i.posthog.com");
/** Session replay is opt-in via env — it is powerful but not free. */
const REPLAY_ENABLED = import.meta.env.VITE_POSTHOG_REPLAY === "true";

const SENTRY_DSN = import.meta.env.VITE_SENTRY_DSN;
const SENTRY_TRACES_SAMPLE_RATE = import.meta.env.VITE_SENTRY_TRACES_SAMPLE_RATE
  ? Number(import.meta.env.VITE_SENTRY_TRACES_SAMPLE_RATE)
  : 1.0;

const RECENT_LIMIT = 50;

let client: PostHog | null = null;
let sentry: SentryClient | null = null;
/** True when PostHog is disabled (no key) — the queue then never fills. */
let disabled = false;
let initStarted = false;
const queue: TelemetryEventRecord[] = [];
const recent: TelemetryEventRecord[] = [];
let globalContext: TelemetryProps = {};

/** Whether events will actually leave the device. */
export function isTelemetryEnabled(): boolean {
  return client !== null || sentry !== null;
}

export function initTelemetry(): void {
  if (initStarted) return;
  initStarted = true;
  if (typeof window === "undefined") {
    installDevGlobal();
    return;
  }
  installGlobalErrorCapture();
  installDevGlobal();
  if (POSTHOG_KEY) {
    initPostHog(POSTHOG_KEY);
  } else {
    disabled = true;
  }
  void initSentry();
}

function initPostHog(posthogKey: string): void {
  import("posthog-js")
    .then(({ default: posthog }) => {
      posthog.init(posthogKey, {
        api_host: POSTHOG_HOST,
        // Recommended 2026-05 defaults (config schema, autocapture overrides…).
        defaults: "2026-05-30",
        autocapture: false,
        capture_pageview: false,
        capture_pageleave: false,
        disable_session_recording: !REPLAY_ENABLED,
        persistence: "localStorage+cookie",
      });
      client = posthog;
      for (const { name, props } of queue.splice(0)) {
        capture(name, props);
      }
    })
    .catch(() => {
      // Never let telemetry break the editor.
    });
}

async function initSentry(): Promise<void> {
  if (!SENTRY_DSN) return;
  try {
    const Sentry = await import("@sentry/react");
    Sentry.init({
      dsn: SENTRY_DSN,
      release:
        typeof __APP_VERSION__ === "string" ? `reelcut@${__APP_VERSION__}` : undefined,
      environment: import.meta.env.MODE,
      integrations: [Sentry.browserTracingIntegration()],
      tracesSampleRate: SENTRY_TRACES_SAMPLE_RATE,
      // The editor is fully client-side; only propagate trace headers in dev.
      tracePropagationTargets: ["localhost"],
      // Enables the Sentry Logs pipeline (Sentry.logger.*).
      enableLogs: true,
    });
    sentry = Sentry;
    applySentryTags(globalContext);
  } catch {
    // Never let telemetry break the editor.
  }
}

/** Mirrors identity context onto Sentry tags for cross-sink correlation. */
function applySentryTags(props: TelemetryProps): void {
  if (!sentry) return;
  for (const key of ["editor_session_id", "project_id"] as const) {
    const value = props[key];
    if (typeof value === "string") {
      try {
        sentry.setTag(key, value);
      } catch {
        // Telemetry failures are silently swallowed by design.
      }
    }
  }
}

export function setGlobalContext(props: TelemetryProps): void {
  globalContext = { ...globalContext, ...props };
  applySentryTags(props);
}

export function capture(name: string, props: TelemetryProps = {}): void {
  const record: TelemetryEventRecord = {
    name,
    props: { ...globalContext, ...props },
    at: Date.now(),
  };
  recent.push(record);
  if (recent.length > RECENT_LIMIT) recent.shift();
  if (!client) {
    // Disabled (no key): keep only the local ring buffer. Enabled but still
    // loading: queue for the flush in initTelemetry().
    if (!disabled) queue.push(record);
    return;
  }
  try {
    client.capture(name, record.props);
  } catch {
    // Telemetry failures are silently swallowed by design.
  }
}

/**
 * Engineering-grade error capture — delivers to Sentry (stack traces,
 * aggregation) AND PostHog (exception counts next to usage/replay), then
 * records the local `error_captured` analytics event.
 */
export function captureException(err: unknown, props: TelemetryProps = {}): void {
  const message = err instanceof Error ? err.message : String(err);
  const stack = err instanceof Error ? err.stack?.slice(0, 2048) : undefined;
  const name = err instanceof Error ? err.name : undefined;

  if (sentry) {
    try {
      sentry.captureException(err);
    } catch {
      // Telemetry failures are silently swallowed by design.
    }
  }
  if (client?.captureException) {
    try {
      client.captureException(err, { additionalProperties: { ...props } });
    } catch {
      // Telemetry failures are silently swallowed by design.
    }
  }
  capture("error_captured", { ...props, message, stack, error_name: name });
}

/** Local ring buffer — dev debugging (`window.reelcutTelemetry`) and tests. */
export function getRecentTelemetryEvents(): readonly TelemetryEventRecord[] {
  return recent;
}

/** Sentry issue severities accepted by captureMessage. */
export type SentryLevel = "debug" | "info" | "warning" | "error" | "fatal";

/**
 * Sends a message "issue" to Sentry (shows up under Issues, not Logs) and
 * mirrors it into the analytics stream as `message_captured`.
 */
export function captureMessage(
  message: string,
  level: SentryLevel = "info",
  props: TelemetryProps = {},
): void {
  if (sentry) {
    try {
      sentry.captureMessage(message, level);
    } catch {
      // Telemetry failures are silently swallowed by design.
    }
  }
  capture("message_captured", { ...props, message, level });
}

/**
 * Sends a structured log through the Sentry Logs pipeline
 * (`Sentry.logger.*`) — queryable under Sentry → Logs.
 */
export function sentryLog(
  level: "trace" | "debug" | "info" | "warn" | "error",
  message: string,
  attributes: Record<string, string | number | boolean> = {},
): void {
  if (!sentry) return;
  try {
    const log = sentry.logger[level];
    log(message, attributes);
  } catch {
    // Telemetry failures are silently swallowed by design.
  }
}

/** Dev console handle — mirrors the `reelcutPerf` pattern in devTrace. */
function installDevGlobal(): void {
  if (typeof window === "undefined") return;
  (window as unknown as { reelcutTelemetry?: object }).reelcutTelemetry = {
    enabled: isTelemetryEnabled,
    recent: getRecentTelemetryEvents,
    /** Fires one signal of each kind — verify in Sentry/PostHog dashboards. */
    test: () => {
      captureMessage("Telemetry test message", "info", { source: "dev-console" });
      sentryLog("info", "Telemetry test log", { source: "dev-console" });
      captureException(new Error("Telemetry test exception"), { source: "dev-console" });
      return "sent: 1 message issue, 1 log entry, 1 exception";
    },
  };
}

function installGlobalErrorCapture(): void {
  window.addEventListener("error", (event) => {
    capture("error_captured", {
      source: "window.onerror",
      message: event.message,
      stack: event.error instanceof Error ? event.error.stack?.slice(0, 2048) : undefined,
    });
  });
  window.addEventListener("unhandledrejection", (event) => {
    const reason = event.reason;
    capture("error_captured", {
      source: "unhandledrejection",
      message: reason instanceof Error ? reason.message : String(reason),
      stack: reason instanceof Error ? reason.stack?.slice(0, 2048) : undefined,
    });
  });
}
