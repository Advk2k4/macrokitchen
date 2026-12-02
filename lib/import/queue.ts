"use client";

import { useSyncExternalStore } from "react";
import { api } from "@/lib/api";
import type { ImportResult } from "./types";

// Bulk import review queue: pasted notes split into recipes, or several screenshots. Items are read one at a time
// with a pause in between (free-tier rate limits, short serverless calls), then wait for you to review and save.
// Kept in localStorage so closing the sheet or the app doesn't lose them (photos themselves aren't kept).

export type QueueStatus = "waiting" | "reading" | "ready" | "failed" | "saved" | "skipped";

export interface QueueItem {
  id: string;
  title: string;
  kind: "text" | "image";
  text?: string;
  status: QueueStatus;
  result?: ImportResult;
  error?: string;
}

const KEY = "mk-import-queue";
const GAP_MS = 1500;
const images = new Map<string, string>(); // id → data URL, memory only
let items: QueueItem[] = [];
let loaded = false;
let running = false;
const listeners = new Set<() => void>();

function load() {
  if (loaded || typeof window === "undefined") return;
  loaded = true;
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "[]") as QueueItem[];
    items = saved.map((i) => (i.status === "reading" || (i.kind === "image" && i.status === "waiting") ? { ...i, status: i.kind === "image" ? "failed" : "waiting", error: i.kind === "image" ? "The photo wasn't kept after the app closed. Add it again." : undefined } : i));
  } catch {
    items = [];
  }
}

function emit(next: QueueItem[]) {
  items = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(items.filter((i) => i.status !== "saved" && i.status !== "skipped")));
  } catch {
    /* storage full: the queue still works for this session */
  }
  listeners.forEach((l) => l());
}

const patch = (id: string, p: Partial<QueueItem>) => emit(items.map((i) => (i.id === id ? { ...i, ...p } : i)));

async function run() {
  if (running) return;
  running = true;
  try {
    for (;;) {
      const next = items.find((i) => i.status === "waiting");
      if (!next) break;
      patch(next.id, { status: "reading", error: undefined });
      try {
        const body = next.kind === "text" ? { kind: "text", text: next.text } : { kind: "image", image: images.get(next.id) };
        if (next.kind === "image" && !images.get(next.id)) throw new Error("The photo wasn't kept. Add it again.");
        const result = await api<ImportResult>("/api/import/recipe", { method: "POST", body: JSON.stringify(body) });
        images.delete(next.id);
        patch(next.id, { status: "ready", result, title: result.draft.title || next.title });
      } catch (e) {
        const msg = e instanceof Error ? e.message : "Couldn't read it";
        patch(next.id, { status: "failed", error: msg });
        // every provider is resting: stop here rather than burn through the rest
        if (/resting/i.test(msg)) {
          emit(items.map((i) => (i.status === "waiting" ? { ...i, status: "failed", error: msg } : i)));
          break;
        }
      }
      await new Promise((r) => setTimeout(r, GAP_MS));
    }
  } finally {
    running = false;
  }
}

const newId = () => Math.random().toString(36).slice(2, 10);

export const importQueue = {
  addTexts(chunks: { title: string; text: string }[]) {
    load();
    emit([...items, ...chunks.map((c) => ({ id: newId(), title: c.title || "Recipe", kind: "text" as const, text: c.text, status: "waiting" as const }))]);
    void run();
  },
  addImages(dataUrls: { name: string; image: string }[]) {
    load();
    const added = dataUrls.map((d) => {
      const id = newId();
      images.set(id, d.image);
      return { id, title: d.name, kind: "image" as const, status: "waiting" as const };
    });
    emit([...items, ...added]);
    void run();
  },
  retry(id: string) {
    patch(id, { status: "waiting", error: undefined });
    void run();
  },
  mark(id: string, status: "saved" | "skipped") {
    patch(id, { status });
  },
  clearDone() {
    emit(items.filter((i) => i.status !== "saved" && i.status !== "skipped"));
  },
  clearAll() {
    images.clear();
    emit([]);
  },
};

function subscribe(l: () => void) {
  load();
  listeners.add(l);
  return () => listeners.delete(l);
}
const snapshot = () => (load(), items);
const empty: QueueItem[] = [];

export function useImportQueue(): QueueItem[] {
  return useSyncExternalStore(subscribe, snapshot, () => empty);
}
