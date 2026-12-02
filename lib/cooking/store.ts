"use client";

import { useSyncExternalStore } from "react";
import type { RunningTimer } from "./engine";

// The cook in progress: which recipe, where you are, what's ticked, running timers (as end times, so they
// survive the phone sleeping or the app reloading). One at a time; kept in localStorage on this device.

export interface CookingState {
  recipeId: string;
  title: string;
  factor: number;
  step: number;
  view: "ingredients" | "steps";
  checked: number[];
  /** ingredient index → marked out / low while cooking */
  short: Record<number, "out" | "low">;
  timers: RunningTimer[];
  /** hidden behind the app (e.g. while you ask the sous-chef); timers keep running */
  minimized: boolean;
  /** cooking done: logging the batch */
  finishing: boolean;
  startedAt: number;
}

const KEY = "mk-cooking";
let state: CookingState | null = null;
let loaded = false;
const listeners = new Set<() => void>();

function load() {
  if (loaded || typeof window === "undefined") return;
  loaded = true;
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? "null") as CookingState | null;
    // a cook left open for over a day is stale
    state = s && Date.now() - s.startedAt < 24 * 3600 * 1000 ? s : null;
  } catch {
    state = null;
  }
}

function emit(next: CookingState | null) {
  state = next;
  try {
    if (next) localStorage.setItem(KEY, JSON.stringify(next));
    else localStorage.removeItem(KEY);
  } catch {
    /* private mode: still works for this session */
  }
  listeners.forEach((l) => l());
}

export const cooking = {
  start(recipe: { id: string; title: string }, factor: number) {
    load();
    if (state?.recipeId === recipe.id && state.factor === factor) return emit({ ...state, minimized: false, finishing: false });
    emit({
      recipeId: recipe.id,
      title: recipe.title,
      factor,
      step: 0,
      view: "ingredients",
      checked: [],
      short: {},
      timers: [],
      minimized: false,
      finishing: false,
      startedAt: Date.now(),
    });
  },
  patch(p: Partial<CookingState> | ((s: CookingState) => Partial<CookingState>)) {
    load();
    if (state) emit({ ...state, ...(typeof p === "function" ? p(state) : p) });
  },
  /** start a countdown (finished ones are cleared out) */
  addTimer(step: number, label: string, sec: number) {
    const t: RunningTimer = { id: Math.random().toString(36).slice(2, 9), label, step, endsAt: Date.now() + sec * 1000, pausedLeft: null, total: sec };
    cooking.patch((c) => ({ timers: [...c.timers.filter((x) => !x.done), t] }));
  },
  stop() {
    emit(null);
  },
  get(): CookingState | null {
    load();
    return state;
  },
};

function subscribe(l: () => void) {
  load();
  listeners.add(l);
  // another tab/window (Mac) cooking the same thing
  const onStorage = (e: StorageEvent) => {
    if (e.key !== KEY) return;
    loaded = false;
    load();
    l();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(l);
    window.removeEventListener("storage", onStorage);
  };
}

export function useCooking(): CookingState | null {
  return useSyncExternalStore(
    subscribe,
    () => (load(), state),
    () => null,
  );
}

/** What the sous-chef should know you're cooking right now (null when you aren't). */
export function cookingRecipe(): { id: string; title: string } | null {
  const s = cooking.get();
  return s ? { id: s.recipeId, title: s.title } : null;
}
