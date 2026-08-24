"use client";

import dynamic from "next/dynamic";
import { LogoMark } from "@/components/brand/Logo";

const Editor = dynamic(() => import("@/components/editor/Editor"), {
  ssr: false,
  loading: () => (
    <div className="h-screen w-screen flex flex-col items-center justify-center gap-4 bg-bg">
      <span className="animate-breathe">
        <LogoMark size={40} />
      </span>
      <span className="text-2xs font-medium uppercase tracking-[0.14em] text-ink-faint">
        Loading editor
      </span>
    </div>
  ),
});

export default function EditorPage() {
  return <Editor />;
}
