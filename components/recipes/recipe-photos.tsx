"use client";

import { useRef, useState } from "react";
import { Camera, ImageIcon, Loader2, Star, Trash2 } from "lucide-react";
import { Sheet } from "@/components/sheet";
import type { Photo, PhotoKind } from "@/lib/recipes/types";
import { cn } from "@/lib/utils";

const KINDS: { id: PhotoKind; label: string }[] = [
  { id: "plated", label: "Plated" },
  { id: "prep", label: "Prep" },
  { id: "packaging", label: "Packaging" },
];

export function RecipePhotos({
  photos,
  urls,
  coverId,
  onUpload,
  onDelete,
  onSetCover,
}: {
  photos: Photo[];
  urls: Record<string, string>;
  coverId: string | null;
  onUpload: (file: File, kind: PhotoKind) => Promise<void>;
  onDelete: (p: Photo) => Promise<void>;
  onSetCover: (p: Photo) => Promise<void>;
}) {
  const [kind, setKind] = useState<PhotoKind>("plated");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [viewing, setViewing] = useState<Photo | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const shown = photos.filter((p) => p.kind === kind);

  async function handleFiles(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true);
    setError(null);
    try {
      for (const f of Array.from(files).slice(0, 6)) await onUpload(f, kind);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Upload failed");
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  return (
    <section>
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="font-semibold">Photos</h3>
        <div className="flex gap-1 rounded-xl bg-foreground/[0.04] p-1 text-xs">
          {KINDS.map((k) => (
            <button key={k.id} onClick={() => setKind(k.id)} className={cn("rounded-lg px-2.5 py-1.5 font-medium", kind === k.id ? "bg-surface shadow-sm" : "text-muted")}>
              {k.label}
              {photos.some((p) => p.kind === k.id) && <span className="ml-1 text-muted">{photos.filter((p) => p.kind === k.id).length}</span>}
            </button>
          ))}
        </div>
      </div>
      <div className="flex gap-2 overflow-x-auto pb-1">
        {shown.map((p) => {
          const src = urls[p.thumb_path ?? p.storage_path];
          return (
            <button key={p.id} onClick={() => setViewing(p)} className="relative size-24 shrink-0 overflow-hidden rounded-2xl bg-foreground/5">
              {src ? (
                // eslint-disable-next-line @next/next/no-img-element -- signed Supabase URLs, already compressed client-side
                <img src={src} alt={`${p.kind} photo`} className="size-full object-cover" loading="lazy" />
              ) : (
                <ImageIcon className="m-auto size-6 text-muted" />
              )}
              {coverId === p.id && <Star className="absolute right-1.5 top-1.5 size-4 fill-white text-white drop-shadow" aria-label="Cover photo" />}
            </button>
          );
        })}
        <button
          onClick={() => input.current?.click()}
          disabled={busy}
          className="flex size-24 shrink-0 flex-col items-center justify-center gap-1 rounded-2xl border border-dashed border-border text-xs text-muted active:bg-foreground/5"
        >
          {busy ? <Loader2 className="size-5 animate-spin" /> : <Camera className="size-5" />}
          {busy ? "Uploading" : `Add ${KINDS.find((k) => k.id === kind)!.label.toLowerCase()}`}
        </button>
        <input ref={input} type="file" accept="image/*" multiple hidden onChange={(e) => handleFiles(e.target.files)} />
      </div>
      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}

      <Sheet open={!!viewing} onClose={() => setViewing(null)} title={viewing ? `${KINDS.find((k) => k.id === viewing.kind)?.label ?? "Photo"} photo` : "Photo"} size="lg">
        {viewing && (
          <div className="space-y-3">
            {urls[viewing.storage_path] ? (
              // eslint-disable-next-line @next/next/no-img-element -- signed Supabase URL
              <img src={urls[viewing.storage_path]} alt="" className="max-h-[60dvh] w-full rounded-2xl object-contain" />
            ) : (
              <div className="flex h-60 items-center justify-center"><Loader2 className="size-6 animate-spin text-muted" /></div>
            )}
            <div className="grid grid-cols-2 gap-2">
              <button
                className="btn-secondary"
                disabled={coverId === viewing.id}
                onClick={async () => {
                  await onSetCover(viewing);
                  setViewing(null);
                }}
              >
                <Star className="size-4" /> {coverId === viewing.id ? "Cover photo" : "Make cover"}
              </button>
              <button
                className="btn-secondary text-red-600"
                onClick={async () => {
                  if (!confirm("Delete this photo?")) return;
                  try {
                    await onDelete(viewing);
                    setViewing(null);
                  } catch (e) {
                    alert(e instanceof Error ? e.message : "Couldn't delete");
                  }
                }}
              >
                <Trash2 className="size-4" /> Delete
              </button>
            </div>
          </div>
        )}
      </Sheet>
    </section>
  );
}
