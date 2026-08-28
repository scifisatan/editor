"use client";

import { useEditorStore } from "@/lib/stores/editorStore";
import type {
  TimelineClip,
  TimelineTrack,
  TimelineTransition,
  TransitionType,
} from "@/lib/editor/model/types";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { Slider, cx } from "@/components/ui";

/**
 * ClipTransitionControl — the object that sits BETWEEN two adjacent clips on
 * a video lane. Rendered at the junction point: a "+" affordance when the
 * junction is bare, a labelled badge when a transition exists. Clicking
 * opens a picker (type + length + remove).
 *
 * A transition blends the END of the outgoing clip (which keeps playing
 * through the window) with the START of the incoming clip.
 */

const TYPES: Array<{ id: TransitionType; label: string; short: string }> = [
  { id: "crossfade", label: "Crossfade", short: "XF" },
  { id: "fade-black", label: "Fade", short: "Fade" },
  { id: "slide-left", label: "Slide", short: "Slide" },
  { id: "wipe", label: "Wipe", short: "Wipe" },
];

export default function ClipTransitionControl({
  track,
  outgoing,
  incoming,
  transition,
  pxPerUs,
}: {
  track: TimelineTrack;
  outgoing: TimelineClip;
  incoming: TimelineClip;
  transition: TimelineTransition | undefined;
  pxPerUs: number;
}) {
  const upsertTransition = useEditorStore((s) => s.upsertTransition);
  const removeTransition = useEditorStore((s) => s.removeTransition);

  // The junction sits where the incoming clip starts (adjacent clips share
  // this x; a gap centers the control on the incoming clip's edge, which is
  // where the blend window lives).
  const x = incoming.startUs * pxPerUs;
  const type = transition?.type;
  const meta = TYPES.find((t) => t.id === type);

  const set = (patch: Partial<Pick<TimelineTransition, "type" | "durationUs">>) =>
    upsertTransition(track.id, outgoing.id, patch);

  return (
    <div
      className="absolute top-1/2 z-10 -translate-x-1/2 -translate-y-1/2"
      style={{ left: x }}
      data-testid="clip-transition-control"
    >
      <Popover>
        <PopoverTrigger
          render={
            <button
              aria-label={
                transition
                  ? `Transition: ${meta?.label ?? type}`
                  : "Add transition between clips"
              }
              className={cx(
                "flex h-[18px] cursor-pointer items-center justify-center gap-1 rounded-full",
                "border px-1.5 text-[9px] font-semibold uppercase tracking-wide",
                "shadow-e1 backdrop-blur-sm transition-colors duration-(--dur-1)",
                transition
                  ? "border-primary/70 bg-primary/25 text-ink"
                  : "border-line-subtle bg-surface-2/90 text-ink-faint",
                !transition &&
                  "opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100",
              )}
              onPointerDown={(e) => e.stopPropagation()}
            />
          }
        >
          {transition ? (
            <span>{meta?.short ?? type}</span>
          ) : (
            // Two opposing arrows — the "blend both sides" glyph.
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M4 8h13M14 4.6 17.4 8 14 11.4" />
              <path d="M20 16H7M10 12.6 6.6 16l3.4 3.4" />
            </svg>
          )}
        </PopoverTrigger>
        <PopoverPopup side="top" align="center" sideOffset={6} className="w-56 p-3">
          <PopoverTitle className="mb-2 text-2xs font-semibold uppercase tracking-[0.09em] text-ink-faint">
            Transition
          </PopoverTitle>
          <div className="grid grid-cols-2 gap-1">
            {TYPES.map((t) => (
              <button
                key={t.id}
                aria-pressed={type === t.id}
                onClick={() => set({ type: t.id })}
                className={cx(
                  "cursor-pointer rounded-md border px-2 py-1.5 text-[11px] font-medium",
                  "transition-colors duration-(--dur-1)",
                  type === t.id
                    ? "border-primary/60 bg-primary/15 text-ink"
                    : "border-line-subtle text-ink-muted hover:bg-surface-3 hover:text-ink",
                )}
              >
                {t.label}
              </button>
            ))}
          </div>
          {transition && (
            <>
              <div className="mt-3 flex items-center gap-2">
                <span className="w-12 shrink-0 text-2xs text-ink-faint">Length</span>
                <Slider
                  aria-label="Transition length"
                  min={0.1}
                  max={2}
                  step={0.1}
                  value={[(transition.durationUs ?? 500_000) / 1e6]}
                  onValueChange={(v) =>
                    set({
                      durationUs: Math.round((Array.isArray(v) ? v[0] : v) * 1e6),
                    })
                  }
                  className="flex-1"
                />
                <span className="w-9 shrink-0 text-right font-mono text-2xs tabular-nums text-ink-muted">
                  {(transition.durationUs / 1e6).toFixed(1)}s
                </span>
              </div>
              <button
                onClick={() => removeTransition(track.id, transition.id)}
                className="mt-2.5 w-full cursor-pointer rounded-md border border-line-subtle py-1.5 text-[11px] font-medium text-danger transition-colors hover:bg-danger/10"
              >
                Remove transition
              </button>
            </>
          )}
        </PopoverPopup>
      </Popover>
    </div>
  );
}