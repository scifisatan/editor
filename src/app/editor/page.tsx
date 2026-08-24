"use client";

import dynamic from "next/dynamic";

const Editor = dynamic(() => import("@/components/editor/Editor"), {
  ssr: false,
  loading: () => (
    <div className="h-screen w-screen flex items-center justify-center bg-[#0B0B0D] text-[#9B9BA1]">
      Loading editor…
    </div>
  ),
});

export default function EditorPage() {
  return <Editor />;
}
