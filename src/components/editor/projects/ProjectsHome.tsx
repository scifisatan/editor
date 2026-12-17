"use client";

import { useMemo, useRef, useState } from "react";
import { useEditorStore, type ProjectSummary } from "@/lib/stores/editorStore";
import type { AspectRatioId } from "@/lib/editor/model/types";
import { formatTimecode } from "@/lib/editor/model/defaults";
import { Logo } from "@/components/brand/Logo";
import { Button, cx } from "@/components/ui";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "@/components/ui/menu";
import {
  IconCopy,
  IconEdit,
  IconFilm,
  IconMore,
  IconPlus,
  IconRatioLandscape,
  IconRatioPortrait,
  IconRatioSquare,
  IconSearch,
  IconTrash,
  IconUpload,
} from "@/components/icons";

const ASPECT_PRESETS: Array<{
  ratio: AspectRatioId;
  label: string;
  sub: string;
  icon: React.ReactNode;
}> = [
  { ratio: "9:16", label: "9:16", sub: "Reels · TikTok", icon: <IconRatioPortrait size={14} /> },
  { ratio: "1:1", label: "1:1", sub: "Square", icon: <IconRatioSquare size={14} /> },
  { ratio: "16:9", label: "16:9", sub: "YouTube", icon: <IconRatioLandscape size={14} /> },
];

function relativeTime(ts: number): string {
  const sec = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (sec < 45) return "Just now";
  const min = Math.round(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const days = Math.round(hr / 24);
  return `${days}d ago`;
}

/**
 * Dedicated Projects Home Screen (Instagram Edits style).
 *
 * Every project lives here as a visual poster card. Clicking one opens a
 * focused single-project edit session; returning from the editor lands back
 * here with zero lingering decode sessions.
 */
export default function ProjectsHome() {
  const summaries = useEditorStore((s) => s.projectSummaries);
  const createNewProject = useEditorStore((s) => s.createNewProject);
  const createProjectFromFiles = useEditorStore((s) => s.createProjectFromFiles);
  const openProject = useEditorStore((s) => s.openProject);
  const duplicateProject = useEditorStore((s) => s.duplicateProject);
  const deleteProject = useEditorStore((s) => s.deleteProject);
  const renameProjectById = useEditorStore((s) => s.renameProjectById);

  const [query, setQuery] = useState("");
  const [dragging, setDragging] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return summaries;
    return summaries.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.aspectRatio.includes(q),
    );
  }, [summaries, query]);

  const handleOpen = async (id: string) => {
    if (openingId) return;
    setOpeningId(id);
    try {
      await openProject(id);
    } finally {
      setOpeningId(null);
    }
  };

  const handleFiles = async (files: FileList | null) => {
    setDragging(false);
    if (!files?.length) return;
    await createProjectFromFiles(files);
  };

  const commitRename = async (id: string) => {
    const trimmed = renameDraft.trim();
    if (trimmed) await renameProjectById(id, trimmed);
    setRenamingId(null);
  };

  return (
    <div
      className={cx(
        "relative flex h-[100svh] w-screen flex-col overflow-hidden bg-bg text-ink",
        dragging && "ring-2 ring-inset ring-primary",
      )}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        void handleFiles(e.dataTransfer.files);
      }}
    >
      {/* Hidden file picker for instant video-to-edit creation */}
      <input
        ref={fileInputRef}
        type="file"
        accept="video/*,image/*,.mp4,.webm,.mov,.png,.jpg,.jpeg,.webp"
        multiple
        hidden
        onChange={async (e) => {
          await handleFiles(e.target.files);
          e.target.value = "";
        }}
      />

      {/* Subtle top darkroom ambient glow */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-72 bg-[radial-gradient(ellipse_60%_50%_at_50%_-10%,rgba(240,90,40,0.08),transparent_70%)]"
      />

      {/* Top header */}
      <header className="relative z-10 flex h-14 shrink-0 items-center justify-between gap-3 border-b border-line-subtle bg-bg/85 px-4 backdrop-blur-md sm:px-8">
        <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-3">
          <Logo size={26} />

          {summaries.length > 0 && (
            <div className="flex items-center gap-2">
              {summaries.length > 3 && (
                <div className="relative hidden w-56 sm:block">
                  <IconSearch
                    size={13}
                    className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-faint"
                  />
                  <input
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search projects…"
                    aria-label="Search projects"
                    className="h-8 w-full rounded-lg border border-line-subtle bg-surface-1 pl-8 pr-2.5 text-xs text-ink placeholder:text-ink-faint outline-none transition-colors focus:border-primary"
                  />
                </div>
              )}

              <Button
                variant="secondary"
                size="sm"
                icon={<IconUpload size={13} />}
                onClick={() => fileInputRef.current?.click()}
                className="hidden sm:inline-flex"
              >
                Import video
              </Button>

              <Button
                variant="primary"
                size="sm"
                icon={<IconPlus size={14} />}
                onClick={() => void createNewProject({ aspectRatio: "9:16" })}
                className="font-semibold"
              >
                New edit
              </Button>
            </div>
          )}
        </div>
      </header>

      {/* Main scrollable gallery */}
      <main className="relative z-10 min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-8 sm:py-10">
        <div className="mx-auto w-full max-w-6xl">
          {summaries.length === 0 ? (
            /* Empty first-run hero */
            <div className="mx-auto flex max-w-xl flex-col items-center py-10 text-center sm:py-16">
              <h1 className="text-2xl font-semibold tracking-[-0.03em] text-ink sm:text-3xl">
                Your edits, all in one place
              </h1>
              <p className="mt-2 max-w-md text-sm leading-relaxed text-ink-muted">
                Every frame stays in your browser. Drop a clip to start cutting immediately, or pick a canvas format below.
              </p>

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className={cx(
                  "group mt-8 flex w-full cursor-pointer flex-col items-center gap-3 rounded-2xl border border-dashed px-6 py-12 transition-all duration-(--dur-1)",
                  dragging
                    ? "border-primary bg-primary-soft/50"
                    : "border-line bg-surface-1/70 hover:border-primary-line hover:bg-surface-1",
                )}
              >
                <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-e2 transition-transform duration-(--dur-1) group-hover:scale-105">
                  <IconUpload size={20} />
                </span>
                <span className="text-sm font-semibold text-ink">
                  {dragging ? "Drop footage to create edit" : "Drop video here or click to start"}
                </span>
                <span className="text-xs text-ink-faint">
                  MP4, MOV, WebM · Opens straight into a dedicated edit session
                </span>
              </button>

              <div className="mt-6 flex w-full flex-col items-center gap-2.5">
                <span className="text-2xs font-medium uppercase tracking-[0.09em] text-ink-faint">
                  Or start with a blank canvas
                </span>
                <div className="grid w-full grid-cols-3 gap-2">
                  {ASPECT_PRESETS.map((p) => (
                    <button
                      key={p.ratio}
                      type="button"
                      onClick={() => void createNewProject({ aspectRatio: p.ratio })}
                      className="flex cursor-pointer flex-col items-center gap-1 rounded-xl border border-line-subtle bg-surface-1 px-3 py-3 transition-all duration-(--dur-1) hover:border-primary-line hover:bg-surface-2"
                    >
                      <span className="text-ink-muted">{p.icon}</span>
                      <span className="font-mono text-xs font-semibold tabular-nums text-ink">
                        {p.label}
                      </span>
                      <span className="text-[11px] text-ink-faint">{p.sub}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            /* Edits-style poster gallery */
            <div className="space-y-6">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div className="flex items-baseline gap-2.5">
                  <h1 className="text-xl font-semibold tracking-[-0.025em] text-ink sm:text-2xl">
                    Projects
                  </h1>
                  <span className="font-mono text-xs tabular-nums text-ink-faint">
                    {summaries.length}
                  </span>
                </div>

                {/* Mobile search (only when enough projects to search) */}
                {summaries.length > 3 && (
                  <div className="relative w-full sm:hidden">
                    <IconSearch
                      size={13}
                      className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-faint"
                    />
                    <input
                      type="search"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="Search projects…"
                      aria-label="Search projects"
                      className="h-9 w-full rounded-lg border border-line-subtle bg-surface-1 pl-8 pr-3 text-xs text-ink placeholder:text-ink-faint outline-none focus:border-primary"
                    />
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
                {/* Saved project cards */}
                {filtered.map((item) => (
                  <ProjectPosterCard
                    key={item.id}
                    item={item}
                    opening={openingId === item.id}
                    isRenaming={renamingId === item.id}
                    renameDraft={renameDraft}
                    isConfirmingDelete={confirmDeleteId === item.id}
                    onOpen={() => void handleOpen(item.id)}
                    onStartRename={() => {
                      setRenamingId(item.id);
                      setRenameDraft(item.name);
                      setConfirmDeleteId(null);
                    }}
                    onRenameDraftChange={setRenameDraft}
                    onCommitRename={() => void commitRename(item.id)}
                    onCancelRename={() => setRenamingId(null)}
                    onDuplicate={() => void duplicateProject(item.id, { open: false })}
                    onRequestDelete={() => setConfirmDeleteId(item.id)}
                    onCancelDelete={() => setConfirmDeleteId(null)}
                    onConfirmDelete={() => {
                      setConfirmDeleteId(null);
                      void deleteProject(item.id);
                    }}
                  />
                ))}
              </div>

              {filtered.length === 0 && (
                <div className="flex flex-col items-center gap-1.5 rounded-2xl border border-dashed border-line-subtle py-12 text-center">
                  <IconFilm size={18} className="text-ink-faint" />
                  <p className="text-xs font-medium text-ink-muted">No matching projects</p>
                  <button
                    type="button"
                    onClick={() => setQuery("")}
                    className="mt-1 cursor-pointer text-xs font-medium text-primary hover:underline"
                  >
                    Clear search
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}

function ProjectPosterCard({
  item,
  opening,
  isRenaming,
  renameDraft,
  isConfirmingDelete,
  onOpen,
  onStartRename,
  onRenameDraftChange,
  onCommitRename,
  onCancelRename,
  onDuplicate,
  onRequestDelete,
  onCancelDelete,
  onConfirmDelete,
}: {
  item: ProjectSummary;
  opening: boolean;
  isRenaming: boolean;
  renameDraft: string;
  isConfirmingDelete: boolean;
  onOpen: () => void;
  onStartRename: () => void;
  onRenameDraftChange: (v: string) => void;
  onCommitRename: () => void;
  onCancelRename: () => void;
  onDuplicate: () => void;
  onRequestDelete: () => void;
  onCancelDelete: () => void;
  onConfirmDelete: () => void;
}) {
  return (
    <article className="group flex flex-col">
      {/* Tall poster surface */}
      <div className="relative aspect-[9/14] overflow-hidden rounded-2xl border border-line-subtle bg-surface-1 transition-all duration-(--dur-1) group-hover:border-line-strong group-hover:shadow-e2">
        <button
          type="button"
          onClick={onOpen}
          disabled={opening}
          aria-label={`Open ${item.name}`}
          className="relative block h-full w-full cursor-pointer text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
        >
          {item.thumbnail ? (
            <>
              <img
                src={item.thumbnail}
                alt=""
                className="h-full w-full object-cover transition-transform duration-(--dur-3) ease-out group-hover:scale-[1.03]"
                draggable={false}
              />
              <div
                aria-hidden
                className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/75 via-black/10 to-black/30"
              />
            </>
          ) : (
            <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-b from-surface-2/60 to-bg-sunken p-5">
              {/* Minimal proportional wireframe preview when project has no video yet */}
              <div
                className={cx(
                  "flex items-center justify-center rounded-lg border border-line-subtle bg-surface-1/70 text-ink-faint/60 transition-colors group-hover:border-line group-hover:text-ink-muted",
                  item.aspectRatio === "9:16"
                    ? "h-24 w-14"
                    : item.aspectRatio === "1:1"
                      ? "h-16 w-16"
                      : "h-12 w-22",
                )}
              >
                <IconFilm size={16} />
              </div>
              <span className="mt-3 text-[11px] text-ink-faint">
                {item.clipCount === 0 ? "Empty draft" : "No video preview"}
              </span>
            </div>
          )}

          {/* Top-left aspect pill */}
          <span className="absolute left-2.5 top-2.5 rounded-md bg-black/60 px-1.5 py-0.5 font-mono text-[10px] font-medium tabular-nums text-white/90 backdrop-blur-xs">
            {item.aspectRatio}
          </span>

          {/* Bottom-right duration badge */}
          <span className="absolute bottom-2.5 right-2.5 rounded-md bg-black/65 px-1.5 py-0.5 font-mono text-[10px] font-medium tabular-nums text-white/95 backdrop-blur-xs">
            {item.durationUs > 0 ? formatTimecode(item.durationUs, false) : "0:00"}
          </span>

          {/* Opening shimmer overlay */}
          {opening && (
            <span className="absolute inset-0 flex items-center justify-center bg-black/55 backdrop-blur-[1px]">
              <span className="rounded-lg bg-surface-2 px-2.5 py-1 text-[11px] font-medium text-ink shadow-e1">
                Opening…
              </span>
            </span>
          )}
        </button>

        {/* Top-right actions menu */}
        <div className="absolute right-2 top-2 z-10">
          <Menu>
            <MenuTrigger
              aria-label={`Project options for ${item.name}`}
              className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg bg-black/55 text-white/85 backdrop-blur-xs transition-all hover:bg-black/80 hover:text-white sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 data-[popup-open]:opacity-100"
            >
              <IconMore size={15} />
            </MenuTrigger>
            <MenuPopup align="end" sideOffset={6} className="min-w-40">
              <MenuItem onClick={onStartRename}>
                <IconEdit size={13} />
                Rename
              </MenuItem>
              <MenuItem onClick={onDuplicate}>
                <IconCopy size={13} />
                Duplicate
              </MenuItem>
              <MenuSeparator />
              <MenuItem variant="destructive" onClick={onRequestDelete}>
                <IconTrash size={13} />
                Delete
              </MenuItem>
            </MenuPopup>
          </Menu>
        </div>

        {/* Inline delete confirmation overlay inside card */}
        {isConfirmingDelete && (
          <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-bg/92 p-4 text-center backdrop-blur-xs">
            <p className="text-xs font-semibold text-ink">Delete this edit?</p>
            <p className="text-[11px] text-ink-muted">This removes it from local storage.</p>
            <div className="flex items-center gap-1.5">
              <Button size="sm" variant="secondary" onClick={onCancelDelete}>
                Cancel
              </Button>
              <Button size="sm" variant="danger" onClick={onConfirmDelete}>
                Delete
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* Title & metadata below poster */}
      <div className="mt-2 px-0.5">
        {isRenaming ? (
          <input
            autoFocus
            value={renameDraft}
            onChange={(e) => onRenameDraftChange(e.target.value)}
            onBlur={onCommitRename}
            onKeyDown={(e) => {
              if (e.key === "Enter") onCommitRename();
              if (e.key === "Escape") onCancelRename();
            }}
            className="w-full rounded-md border border-primary bg-surface-2 px-2 py-0.5 text-xs font-semibold text-ink outline-none"
            aria-label="Project name"
          />
        ) : (
          <button
            type="button"
            onClick={onOpen}
            className="block w-full cursor-pointer truncate text-left text-[13px] font-semibold tracking-[-0.01em] text-ink transition-colors hover:text-primary"
            title={item.name}
          >
            {item.name || "Untitled edit"}
          </button>
        )}
        <p className="mt-0.5 truncate font-mono text-[10.5px] tabular-nums text-ink-faint">
          {relativeTime(item.updatedAt)}
          {item.clipCount > 0 && ` · ${item.clipCount} ${item.clipCount === 1 ? "clip" : "clips"}`}
        </p>
      </div>
    </article>
  );
}
