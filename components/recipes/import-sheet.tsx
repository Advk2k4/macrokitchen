"use client";

import { useRef, useState } from "react";
import { AlertTriangle, Check, ClipboardPaste, Image as ImageIcon, Link2, Loader2, RotateCw, X } from "lucide-react";
import { Sheet } from "@/components/sheet";
import { api } from "@/lib/api";
import { aiImage } from "@/lib/photos/compress";
import { importQueue, useImportQueue, type QueueItem } from "@/lib/import/queue";
import type { ImportResult, SplitChunk } from "@/lib/import/types";
import { cn } from "@/lib/utils";

type Tab = "link" | "paste" | "photos";

/**
 * Import from a link (recipe site or YouTube), pasted notes (one or many recipes) or screenshots. A single
 * recipe opens straight in the editor; several go to a review queue you work through one at a time.
 */
export function ImportSheet({ open, onClose, onReview }: { open: boolean; onClose: () => void; onReview: (result: ImportResult, queueId?: string) => void }) {
  return (
    <Sheet open={open} onClose={onClose} title="Import recipes" size="lg">
      {open && <Body onReview={onReview} />}
    </Sheet>
  );
}

function Body({ onReview }: { onReview: (result: ImportResult, queueId?: string) => void }) {
  const queue = useImportQueue();
  const [tab, setTab] = useState<Tab>("link");
  const [url, setUrl] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const photos = useRef<HTMLInputElement>(null);

  async function importLink() {
    setBusy(true);
    setError(null);
    try {
      onReview(await api<ImportResult>("/api/import/recipe", { method: "POST", body: JSON.stringify({ kind: "url", url: url.trim() }) }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't import that link");
    } finally {
      setBusy(false);
    }
  }

  async function importPaste() {
    setBusy(true);
    setError(null);
    try {
      const { chunks } = await api<{ chunks: SplitChunk[] }>("/api/import/split", { method: "POST", body: JSON.stringify({ text }) });
      if (chunks.length <= 1) {
        onReview(await api<ImportResult>("/api/import/recipe", { method: "POST", body: JSON.stringify({ kind: "text", text: chunks[0]?.text ?? text }) }));
      } else {
        importQueue.addTexts(chunks);
        setText("");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't read that");
    } finally {
      setBusy(false);
    }
  }

  async function addPhotos(files: File[]) {
    setBusy(true);
    setError(null);
    try {
      const shots = await Promise.all(files.slice(0, 12).map(async (f) => ({ name: f.name.replace(/\.\w+$/, "") || "Screenshot", image: await aiImage(f, 1600) })));
      importQueue.addImages(shots);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't open those photos");
    } finally {
      setBusy(false);
    }
  }

  const pending = queue.filter((i) => i.status !== "saved" && i.status !== "skipped");
  const done = queue.length - pending.length;

  return (
    <div className="space-y-4 pb-2">
      <div role="tablist" className="grid grid-cols-3 gap-1 rounded-2xl bg-foreground/5 p-1 text-sm font-semibold">
        {(
          [
            ["link", "Link", Link2],
            ["paste", "Paste", ClipboardPaste],
            ["photos", "Photos", ImageIcon],
          ] as const
        ).map(([id, label, Icon]) => (
          <button key={id} role="tab" aria-selected={tab === id} onClick={() => (setTab(id), setError(null))} className={cn("flex min-h-11 items-center justify-center gap-1.5 rounded-xl", tab === id ? "bg-surface text-brand shadow-sm" : "text-muted")}>
            <Icon className="size-4" /> {label}
          </button>
        ))}
      </div>

      {tab === "link" && (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (url.trim()) void importLink();
          }}
        >
          <input className="input" type="url" inputMode="url" placeholder="https://… recipe page or YouTube video" value={url} onChange={(e) => setUrl(e.target.value)} aria-label="Recipe link" autoFocus />
          <p className="text-xs text-muted">Most recipe sites work without AI. YouTube is read from the description (or the video itself with Gemini). Amounts are converted to grams from your foods.</p>
          <button className="btn-primary w-full" disabled={busy || !url.trim()}>
            {busy && <Loader2 className="size-4 animate-spin" />} {busy ? "Reading the page…" : "Import"}
          </button>
        </form>
      )}

      {tab === "paste" && (
        <div className="space-y-3">
          <textarea className="input min-h-48 py-3 text-sm" placeholder={"Paste a recipe, or a whole note with several.\n\nEgg bhurji\n4 eggs\n1 onion, chopped\n…"} value={text} onChange={(e) => setText(e.target.value)} aria-label="Recipe text" />
          <p className="text-xs text-muted">Several recipes in one paste (say, from Apple Notes) are split up and queued for you to review one by one.</p>
          <button className="btn-primary w-full" disabled={busy || text.trim().length < 10} onClick={importPaste}>
            {busy && <Loader2 className="size-4 animate-spin" />} {busy ? "Reading…" : "Read recipes"}
          </button>
        </div>
      )}

      {tab === "photos" && (
        <div className="space-y-3">
          <p className="text-sm text-muted">Screenshots or photos of recipes (up to 12 at once). Each one is read by the AI and queued for review.</p>
          <button className="btn-primary w-full" disabled={busy} onClick={() => photos.current?.click()}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : <ImageIcon className="size-5" />} Choose photos
          </button>
          <input
            ref={photos}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(e) => {
              const files = [...(e.target.files ?? [])];
              e.target.value = "";
              if (files.length) void addPhotos(files);
            }}
          />
        </div>
      )}

      {error && (
        <p role="alert" className="flex items-start gap-2 rounded-xl bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-300">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {error}
        </p>
      )}

      {queue.length > 0 && (
        <section className="space-y-2">
          <div className="flex items-baseline justify-between">
            <h3 className="text-sm font-semibold">To review ({pending.length})</h3>
            {done > 0 && (
              <button className="text-xs font-medium text-muted" onClick={() => importQueue.clearDone()}>
                Clear {done} done
              </button>
            )}
          </div>
          <ul className="divide-y divide-border rounded-2xl border border-border">
            {queue.map((i) => (
              <QueueRow key={i.id} item={i} onReview={onReview} />
            ))}
          </ul>
          {pending.length > 0 && (
            <button className="text-xs font-medium text-muted" onClick={() => confirm("Remove everything from the review queue?") && importQueue.clearAll()}>
              Clear the queue
            </button>
          )}
        </section>
      )}
    </div>
  );
}

function QueueRow({ item, onReview }: { item: QueueItem; onReview: (result: ImportResult, queueId?: string) => void }) {
  const muted = item.status === "saved" || item.status === "skipped";
  return (
    <li className={cn("flex items-center gap-3 p-3", muted && "opacity-60")}>
      <span className="flex size-6 shrink-0 items-center justify-center">
        {item.status === "reading" ? <Loader2 className="size-4 animate-spin text-muted" /> : item.status === "saved" ? <Check className="size-4 text-brand" /> : item.status === "failed" ? <AlertTriangle className="size-4 text-amber-600" /> : item.kind === "image" ? <ImageIcon className="size-4 text-muted" /> : <ClipboardPaste className="size-4 text-muted" />}
      </span>
      <div className="min-w-0 flex-1">
        <p className={cn("truncate text-sm font-medium", item.status === "skipped" && "line-through")}>{item.title}</p>
        <p className="truncate text-xs text-muted">
          {item.status === "waiting" && "Waiting"}
          {item.status === "reading" && "Reading…"}
          {item.status === "ready" && `${item.result?.draft.ingredients.length ?? 0} ingredients${item.result?.flags.length ? ` · ${item.result.flags.length} to check` : ""}`}
          {item.status === "failed" && item.error}
          {item.status === "saved" && "Saved"}
          {item.status === "skipped" && "Skipped"}
        </p>
      </div>
      {item.status === "ready" && (
        <>
          <button className="text-xs font-medium text-muted" onClick={() => importQueue.mark(item.id, "skipped")} aria-label={`Skip ${item.title}`}>
            <X className="size-4" />
          </button>
          <button className="btn-secondary px-3 py-1.5 text-sm" onClick={() => item.result && onReview(item.result, item.id)}>
            Review
          </button>
        </>
      )}
      {item.status === "failed" && (
        <button className="btn-secondary px-3 py-1.5 text-sm" onClick={() => importQueue.retry(item.id)} aria-label={`Retry ${item.title}`}>
          <RotateCw className="size-4" />
        </button>
      )}
    </li>
  );
}
