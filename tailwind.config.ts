import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        bg: "var(--bg)",
        sunken: "var(--bg-sunken)",
        surface: {
          1: "var(--surface-1)",
          2: "var(--surface-2)",
          3: "var(--surface-3)",
          4: "var(--surface-4)",
        },
        line: {
          subtle: "var(--line-subtle)",
          DEFAULT: "var(--line)",
          strong: "var(--line-strong)",
        },
        ink: {
          DEFAULT: "var(--text)",
          muted: "var(--text-muted)",
          faint: "var(--text-faint)",
        },
        accent: {
          DEFAULT: "var(--accent)",
          hover: "var(--accent-hover)",
          press: "var(--accent-press)",
          fg: "var(--accent-fg)",
          soft: "var(--accent-soft)",
          line: "var(--accent-line)",
        },
        danger: {
          DEFAULT: "var(--danger)",
          soft: "var(--danger-soft)",
          line: "var(--danger-line)",
        },
        warn: {
          DEFAULT: "var(--warn)",
          soft: "var(--warn-soft)",
          line: "var(--warn-line)",
        },
        success: {
          DEFAULT: "var(--success)",
          soft: "var(--success-soft)",
        },
        track: {
          video: "var(--track-video)",
          audio: "var(--track-audio)",
          caption: "var(--track-caption)",
          hook: "var(--track-hook)",
          cta: "var(--track-cta)",
          text: "var(--track-text)",
        },
      },
      borderColor: {
        DEFAULT: "var(--line)",
      },
      borderRadius: {
        xs: "var(--r-xs)",
        sm: "var(--r-sm)",
        md: "var(--r-md)",
        lg: "var(--r-lg)",
        xl: "var(--r-xl)",
      },
      boxShadow: {
        e1: "var(--shadow-1)",
        e2: "var(--shadow-2)",
        e3: "var(--shadow-3)",
        glow: "0 0 0 1px var(--accent-line), 0 8px 28px -10px var(--accent-glow)",
      },
      fontFamily: {
        sans: ["var(--font-geist-sans)", "ui-sans-serif", "system-ui", "sans-serif"],
        mono: ["var(--font-geist-mono)", "ui-monospace", "SFMono-Regular", "monospace"],
      },
      fontSize: {
        "2xs": ["10px", { lineHeight: "13px", letterSpacing: "0.01em" }],
        xs2: ["11px", { lineHeight: "15px" }],
      },
      transitionTimingFunction: {
        ease: "var(--ease)",
        "ease-out": "var(--ease-out)",
      },
      animation: {
        "fade-in": "rc-fade-in 160ms var(--ease) both",
        "pop-in": "rc-pop-in 180ms var(--ease-out) both",
        rise: "rc-rise 220ms var(--ease-out) both",
        spin: "rc-spin 700ms linear infinite",
        breathe: "rc-breathe 1.6s var(--ease) infinite",
      },
    },
  },
  plugins: [],
};
export default config;
