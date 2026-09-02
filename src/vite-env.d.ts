/// <reference types="vite/client" />

// This file is NOT a module (no top-level imports/exports), so top-level
// ambient declarations are already global — `declare global` is invalid here.
interface ImportMetaEnv {
  /** PostHog project API key. Absent → telemetry is a full no-op. */
  readonly VITE_POSTHOG_KEY?: string;
  /** PostHog ingestion host; defaults to the US cloud endpoint. */
  readonly VITE_POSTHOG_HOST?: string;
  /** Set to "true" to enable PostHog session replay. */
  readonly VITE_POSTHOG_REPLAY?: string;
  /** Sentry DSN. Absent → Sentry is a full no-op. */
  readonly VITE_SENTRY_DSN?: string;
  /** Sentry transaction sample rate (0..1); defaults to 1.0. */
  readonly VITE_SENTRY_TRACES_SAMPLE_RATE?: string;
}

/** Injected by vite.config define() from package.json. */
declare const __APP_VERSION__: string;

