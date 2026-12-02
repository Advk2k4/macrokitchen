"use client";

import { useRef, useState } from "react";
import { Camera, Loader2 } from "lucide-react";
import { api } from "@/lib/api";
import { aiImage } from "@/lib/photos/compress";
import type { LabelReading } from "@/lib/import/types";
import { cn } from "@/lib/utils";

/** Takes (or picks) a photo of a nutrition label and hands back the values the AI read. Nothing is saved. */
export function LabelPhotoButton({ onRead, onError, className, label = "Read label photo", compact }: { onRead: (r: LabelReading) => void; onError?: (msg: string) => void; className?: string; label?: string; compact?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  async function read(file: File) {
    setBusy(true);
    try {
      const image = await aiImage(file);
      onRead(await api<LabelReading>("/api/ai/vision", { method: "POST", body: JSON.stringify({ kind: "label", image }) }));
    } catch (e) {
      onError?.(e instanceof Error ? e.message : "Couldn't read that photo");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" className={cn(className)} disabled={busy} onClick={() => input.current?.click()} aria-label={compact ? label : undefined} title={label}>
        {busy ? <Loader2 className="size-5 animate-spin" /> : <Camera className="size-5" />}
        {!compact && <span>{busy ? "Reading…" : label}</span>}
      </button>
      <input
        ref={input}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void read(f);
        }}
      />
    </>
  );
}
