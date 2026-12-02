"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useLiveQuery } from "dexie-react-hooks";
import { Bell, Camera, Check, ChefHat, ChevronDown, ChevronLeft, ChevronRight, ListChecks, Loader2, MessageCircle, Pause, Play, Plus, Sun, Timer, X } from "lucide-react";
import { Sheet } from "@/components/sheet";
import { CookSheet } from "@/components/recipes/cook-sheet";
import { useToast } from "@/components/toast";
import { useSession } from "@/lib/auth/session-provider";
import { fmtClock, fmtDuration, isRinging, stepTimers, timeLeft, type RunningTimer } from "@/lib/cooking/engine";
import { beep, unlockAudio, useNow, useWakeLock } from "@/lib/cooking/device";
import { cooking, useCooking, type CookingState } from "@/lib/cooking/store";
import { addToGrocery, deleteGroceryItems, listOpenGrocery } from "@/lib/grocery/client";
import { listPantry, updatePantryItem, type PantryItem } from "@/lib/pantry/client";
import { uploadPhoto } from "@/lib/photos/client";
import { getRecipe, setCoverPhoto } from "@/lib/recipes/client";
import { fmtFactor, scaleIngredient } from "@/lib/recipes/engine";
import type { RecipeIngredient, RecipeWithIngredients } from "@/lib/recipes/types";
import { cn } from "@/lib/utils";

const RING_FOR_MS = 90_000;

/**
 * Cooking mode, mounted once in the app shell so timers keep running (and ringing) while you hop to the
 * sous-chef or another screen. Full screen while cooking; a small pill when minimized; then the batch log
 * and a plated photo when you're done.
 */
export function CookingHost() {
  const s = useCooking();
  const recipe = useLiveQuery(() => (s ? getRecipe(s.recipeId) : null), [s?.recipeId]);
  const now = useNow(!!s?.timers.some((t) => !t.done && t.endsAt != null));
  const wake = useWakeLock(!!s && !s.finishing);
  const [photoFor, setPhotoFor] = useState<RecipeWithIngredients | null>(null);
  const { flash, node: toast } = useToast();
  const saved = useRef<string | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  // batch logged: cooking's over, offer the plated photo
  function finish() {
    if (!recipe) return;
    setSavedMsg(saved.current);
    saved.current = null;
    cooking.stop();
    setPhotoFor(recipe);
  }

  // Ring: beep every 1.5 s while any timer is due, until you stop it (or 90 s pass).
  const ringing = s?.timers.filter((t) => isRinging(t, now)) ?? [];
  const ringKey = ringing.map((t) => t.id).join();
  useEffect(() => {
    if (!ringKey) return;
    beep();
    const id = setInterval(beep, 1500);
    return () => clearInterval(id);
  }, [ringKey]);
  useEffect(() => {
    const stale = s?.timers.filter((t) => isRinging(t, now) && now - (t.endsAt ?? now) > RING_FOR_MS);
    if (stale?.length)
      cooking.patch((c) => ({
        timers: c.timers.map((t) => (stale.some((x) => x.id === t.id) ? { ...t, done: true } : t)),
      }));
  }, [now, s?.timers]);

  if (!s && !photoFor) return toast;
  if (s && recipe === null) {
    // recipe deleted (or another household): nothing to cook
    return (
      <div className="fixed inset-x-4 bottom-24 z-[55] flex items-center gap-3 rounded-2xl border border-border bg-surface p-3 shadow-xl md:bottom-6 md:left-auto md:right-6 md:w-80">
        <p className="flex-1 text-sm">Couldn&apos;t find the recipe you were cooking.</p>
        <button className="btn-secondary px-3 py-1.5 text-sm" onClick={() => cooking.stop()}>
          Close
        </button>
      </div>
    );
  }

  return (
    <>
      {s && recipe && !s.minimized && !s.finishing && <CookingScreen s={s} recipe={recipe} now={now} wake={wake} flash={flash} />}
      {s && recipe && s.minimized && <Pill s={s} now={now} />}
      {s && recipe && (
        <CookSheet
          recipe={s.finishing ? recipe : null}
          factor={s.factor}
          onSaved={(_, kcal) => (saved.current = kcal != null ? `Batch saved · logged ${Math.round(kcal)} kcal` : "Batch saved")}
          onClose={() => (saved.current ? finish() : cooking.patch({ finishing: false }))}
          onDone={finish}
        />
      )}
      <PlatedPhoto recipe={photoFor} done={savedMsg} onClose={() => setPhotoFor(null)} onSaved={() => flash("Photo added to the recipe")} />
      {toast}
    </>
  );
}

// ── Full screen ──────────────────────────────────────────────

function CookingScreen({
  s,
  recipe,
  now,
  wake,
  flash,
}: {
  s: CookingState;
  recipe: RecipeWithIngredients;
  now: number;
  wake: ReturnType<typeof useWakeLock>;
  flash: (msg: string, undo?: () => void | Promise<void>) => void;
}) {
  const router = useRouter();
  const steps = recipe.steps ?? [];
  const view = steps.length ? s.view : "ingredients";
  const step = Math.min(s.step, Math.max(0, steps.length - 1));
  const active = s.timers.filter((t) => !t.done);

  // Arrow keys on the Mac; Escape minimizes
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === "Escape") cooking.patch({ minimized: true });
      if (view !== "steps") return;
      if (e.key === "ArrowRight")
        cooking.patch((c) => ({
          step: Math.min(steps.length - 1, c.step + 1),
        }));
      if (e.key === "ArrowLeft") cooking.patch((c) => ({ step: Math.max(0, c.step - 1) }));
    };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [view, steps.length]);

  function stop() {
    if (active.length && !confirm("Stop cooking? Running timers will be cleared.")) return;
    cooking.stop();
  }

  return (
    <div role="dialog" aria-modal="true" aria-label={`Cooking ${recipe.title}`} className="fixed inset-0 z-50 flex flex-col bg-background pt-safe">
      <header className="flex items-center gap-1 border-b border-border px-2 py-2 md:px-4">
        <button
          className="flex size-11 items-center justify-center rounded-full text-muted hover:bg-foreground/5"
          aria-label="Minimize cooking mode"
          title="Minimize (timers keep running)"
          onClick={() => cooking.patch({ minimized: true })}
        >
          <ChevronDown className="size-6" />
        </button>
        <div className="min-w-0 flex-1 text-center">
          <p className="truncate font-semibold leading-tight">{recipe.title}</p>
          <p className="flex items-center justify-center gap-1 text-[11px] text-muted">
            {s.factor !== 1 && <span>{fmtFactor(s.factor)} · </span>}
            {wake === "on" ? (
              <>
                <Sun className="size-3" /> Screen stays on
              </>
            ) : wake === "unsupported" ? (
              "Screen may dim (keep-awake not supported here)"
            ) : (
              "Screen may dim"
            )}
          </p>
        </div>
        <button
          className="flex size-11 items-center justify-center rounded-full text-muted hover:bg-foreground/5"
          aria-label="Ask the sous-chef about this recipe"
          title="Ask the sous-chef"
          onClick={() => {
            cooking.patch({ minimized: true });
            router.push("/chat");
          }}
        >
          <MessageCircle className="size-5" />
        </button>
        <button className="flex size-11 items-center justify-center rounded-full text-muted hover:bg-foreground/5" aria-label="Stop cooking" onClick={stop}>
          <X className="size-5" />
        </button>
      </header>

      {active.length > 0 && <TimerStrip timers={active} now={now} />}

      {steps.length > 0 && (
        <div role="tablist" className="mx-auto mt-3 grid w-full max-w-md grid-cols-2 gap-1 rounded-2xl bg-foreground/5 p-1 text-sm font-semibold">
          {(
            [
              ["ingredients", `Ingredients ${s.checked.length}/${recipe.recipe_ingredients.length}`],
              ["steps", `Steps ${step + 1}/${steps.length}`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              role="tab"
              aria-selected={view === id}
              onClick={() => cooking.patch({ view: id })}
              className={cn("min-h-10 rounded-xl tabular-nums", view === id ? "bg-surface text-brand shadow-sm" : "text-muted")}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      <div className="mx-auto w-full max-w-2xl flex-1 overflow-y-auto px-4 pb-4 pt-4">
        {view === "ingredients" ? <Ingredients s={s} recipe={recipe} flash={flash} /> : <StepView s={s} recipe={recipe} step={step} now={now} />}
      </div>

      <footer className="border-t border-border bg-surface/90 px-4 pb-safe pt-3 backdrop-blur">
        <div className="mx-auto flex max-w-2xl gap-2 pb-3">
          {view === "ingredients" ? (
            steps.length ? (
              <button className="btn-primary min-h-14 flex-1 text-base" onClick={() => cooking.patch({ view: "steps" })}>
                {s.step > 0 ? `Back to step ${step + 1}` : "Start the steps"} <ChevronRight className="size-5" />
              </button>
            ) : (
              <DoneButton />
            )
          ) : (
            <>
              <button className="btn-secondary min-h-14 px-5" aria-label="Previous step" disabled={step === 0} onClick={() => cooking.patch({ step: step - 1 })}>
                <ChevronLeft className="size-6" />
              </button>
              {step < steps.length - 1 ? (
                <button className="btn-primary min-h-14 flex-1 text-base" onClick={() => cooking.patch({ step: step + 1 })}>
                  Next step <ChevronRight className="size-5" />
                </button>
              ) : (
                <DoneButton />
              )}
            </>
          )}
        </div>
      </footer>
    </div>
  );
}

function DoneButton() {
  return (
    <button className="btn-primary min-h-14 flex-1 text-base" onClick={() => cooking.patch({ finishing: true })}>
      <ChefHat className="size-5" /> Done cooking: log it
    </button>
  );
}

// ── Ingredients checklist ────────────────────────────────────

function Ingredients({ s, recipe, flash }: { s: CookingState; recipe: RecipeWithIngredients; flash: (msg: string, undo?: () => void | Promise<void>) => void }) {
  const { household } = useSession();
  const pantry = useLiveQuery(listPantry, []);
  const [busy, setBusy] = useState<number | null>(null);
  const ings = recipe.recipe_ingredients;

  const groups = new Map<string, { ing: RecipeIngredient; i: number }[]>();
  ings.forEach((ing, i) => {
    const g = ing.ingredient_group ?? "";
    groups.set(g, [...(groups.get(g) ?? []), { ing, i }]);
  });

  const toggle = (i: number) =>
    cooking.patch((c) => ({
      checked: c.checked.includes(i) ? c.checked.filter((x) => x !== i) : [...c.checked, i],
    }));

  async function markShort(ing: RecipeIngredient, i: number, kind: "out" | "low") {
    if (!household) return;
    setBusy(i);
    try {
      const name = (ing.food?.name ?? ing.name).split(",")[0];
      const same = (p: { food_id: string | null; name: string }) => (ing.food_id ? p.food_id === ing.food_id : p.name.toLowerCase() === ing.name.toLowerCase());
      const items = (pantry ?? []).filter(same);
      const before = items.map((p) => ({
        item: p,
        qty_g: p.qty_g,
        status: p.status,
      }));
      for (const p of items) await updatePantryItem(p, kind === "out" ? (p.qty_g != null ? { qty_g: 0 } : { status: "out" }) : { status: "low" });
      const had = (await listOpenGrocery()).some(same);
      await addToGrocery(household.id, [{ name: ing.food?.name ?? ing.name, food_id: ing.food_id }], "out_of_stock");
      const addedId = had ? null : ((await listOpenGrocery()).find(same)?.id ?? null);
      cooking.patch((c) => ({ short: { ...c.short, [i]: kind } }));
      flash(`${name}: ${kind === "out" ? "out" : "running low"}${had ? " (already on the list)" : ", added to the list"}`, async () => {
        for (const b of before)
          await updatePantryItem({ ...b.item } as PantryItem, {
            qty_g: b.qty_g,
            status: b.status,
          });
        if (addedId) await deleteGroceryItems([addedId]);
        cooking.patch((c) => {
          const short = { ...c.short };
          delete short[i];
          return { short };
        });
      });
    } catch (e) {
      flash(e instanceof Error ? e.message : "Couldn't update the pantry");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">Tick things off as you get them out. Missing something? Mark it out or low: the pantry updates and it goes on the grocery list.</p>
      {[...groups.entries()].map(([g, list]) => (
        <section key={g}>
          {g && <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted">{g}</p>}
          <ul className="divide-y divide-border rounded-2xl border border-border bg-surface">
            {list.map(({ ing, i }) => {
              const on = s.checked.includes(i);
              const sc = scaleIngredient(ing, s.factor);
              const toTaste = !(Number(ing.raw_grams) > 0);
              const short = s.short[i];
              return (
                <li key={ing.id ?? i} className={cn("flex items-center gap-3 px-3 py-2.5", on && "bg-foreground/[0.03]")}>
                  <button role="checkbox" aria-checked={on} onClick={() => toggle(i)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                    <span className={cn("flex size-7 shrink-0 items-center justify-center rounded-lg border-2", on ? "border-brand bg-brand text-white" : "border-border")}>
                      {on && <Check className="size-4" strokeWidth={3} />}
                    </span>
                    <span className="min-w-0">
                      <span className={cn("block text-base leading-snug", on && "text-muted line-through")}>{ing.name}</span>
                      <span className="block text-sm tabular-nums text-muted">
                        {toTaste ? "to taste" : sc.displayQty != null && sc.displayUnit ? `${sc.displayQty} ${sc.displayUnit} · ${sc.grams} g` : `${sc.grams} g`}
                        {ing.optional && " · optional"}
                        {ing.note && ` · ${ing.note}`}
                      </span>
                    </span>
                  </button>
                  {short ? (
                    <span
                      className={cn(
                        "shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold",
                        short === "out" ? "bg-red-500/10 text-red-700 dark:text-red-300" : "bg-amber-500/10 text-amber-800 dark:text-amber-300",
                      )}
                    >
                      {short === "out" ? "Out · listed" : "Low · listed"}
                    </span>
                  ) : busy === i ? (
                    <Loader2 className="size-4 shrink-0 animate-spin text-muted" />
                  ) : (
                    <span className="flex shrink-0 gap-1">
                      <button
                        className="min-h-9 rounded-lg border border-border px-2.5 text-xs font-semibold text-muted"
                        aria-label={`I'm out of ${ing.name}`}
                        onClick={() => void markShort(ing, i, "out")}
                      >
                        Out
                      </button>
                      <button
                        className="min-h-9 rounded-lg border border-border px-2.5 text-xs font-semibold text-muted"
                        aria-label={`Running low on ${ing.name}`}
                        onClick={() => void markShort(ing, i, "low")}
                      >
                        Low
                      </button>
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

// ── One step at a time ───────────────────────────────────────

function StepView({ s, recipe, step, now }: { s: CookingState; recipe: RecipeWithIngredients; step: number; now: number }) {
  const st = recipe.steps[step];
  const timers = stepTimers(st);
  const running = (sec: number) => s.timers.find((t) => !t.done && t.step === step && t.total === sec);

  function start(sec: number, label: string) {
    unlockAudio();
    cooking.addTimer(step, `Step ${step + 1} · ${label}`, sec);
  }

  return (
    <article className="flex min-h-full flex-col">
      <p className="mb-3 text-sm font-semibold uppercase tracking-wide text-brand">
        Step {step + 1} of {recipe.steps.length}
      </p>
      <p className="whitespace-pre-line text-2xl leading-snug md:text-3xl">{st.text}</p>
      {timers.length > 0 && (
        <div className="mt-6 flex flex-wrap gap-2">
          {timers.map((t) => {
            const r = running(t.sec);
            return r ? (
              <span key={t.sec} className="inline-flex min-h-12 items-center gap-2 rounded-2xl bg-brand/10 px-4 text-base font-semibold tabular-nums text-brand">
                <Timer className="size-5" /> {fmtClock(timeLeft(r, now))}
              </span>
            ) : (
              <button key={t.sec} className="inline-flex min-h-12 items-center gap-2 rounded-2xl border-2 border-brand px-4 text-base font-semibold text-brand" onClick={() => start(t.sec, t.label)}>
                <Play className="size-5" /> {t.label}
              </button>
            );
          })}
        </div>
      )}
      <CustomTimer onStart={(sec) => start(sec, fmtDuration(sec))} />
    </article>
  );
}

function CustomTimer({ onStart }: { onStart: (sec: number) => void }) {
  const [open, setOpen] = useState(false);
  const [min, setMin] = useState("");
  if (!open)
    return (
      <button className="mt-4 inline-flex items-center gap-1.5 self-start text-sm font-medium text-muted" onClick={() => setOpen(true)}>
        <Plus className="size-4" /> Add a timer
      </button>
    );
  return (
    <form
      className="mt-4 flex items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        const m = parseFloat(min);
        if (m > 0) onStart(Math.round(m * 60));
        setOpen(false);
        setMin("");
      }}
    >
      <input className="input h-11 w-24" inputMode="decimal" autoFocus placeholder="min" aria-label="Timer minutes" value={min} onChange={(e) => setMin(e.target.value.replace(/[^\d.]/g, ""))} />
      <button className="btn-primary h-11">Start</button>
      <button type="button" className="text-sm text-muted" onClick={() => setOpen(false)}>
        Cancel
      </button>
    </form>
  );
}

// ── Timers ───────────────────────────────────────────────────

function TimerStrip({ timers, now }: { timers: RunningTimer[]; now: number }) {
  const set = (id: string, p: Partial<RunningTimer> | null) =>
    cooking.patch((c) => ({
      timers: p ? c.timers.map((t) => (t.id === id ? { ...t, ...p } : t)) : c.timers.filter((t) => t.id !== id),
    }));
  return (
    <div className="flex gap-2 overflow-x-auto border-b border-border px-3 py-2" aria-label="Running timers">
      {timers.map((t) => {
        const ring = isRinging(t, now);
        const left = timeLeft(t, now);
        return (
          <div key={t.id} className={cn("flex shrink-0 items-center gap-2 rounded-2xl px-3 py-1.5", ring ? "animate-pulse bg-red-600 text-white" : "bg-foreground/[0.06]")}>
            {ring ? <Bell className="size-4" /> : <Timer className="size-4 text-muted" />}
            <span className="leading-tight">
              <span className="block text-lg font-bold tabular-nums">{ring ? "Done!" : fmtClock(left)}</span>
              <span className={cn("block max-w-36 truncate text-[11px]", ring ? "text-white/80" : "text-muted")}>{t.label}</span>
            </span>
            {ring ? (
              <button className="ml-1 rounded-xl bg-white px-3 py-2 text-sm font-bold text-red-700" onClick={() => set(t.id, { done: true })}>
                Stop
              </button>
            ) : (
              <>
                <button
                  className="flex size-9 items-center justify-center rounded-full hover:bg-foreground/10"
                  aria-label={t.endsAt ? `Pause ${t.label}` : `Resume ${t.label}`}
                  onClick={() =>
                    set(
                      t.id,
                      t.endsAt
                        ? { endsAt: null, pausedLeft: left }
                        : {
                            endsAt: Date.now() + (t.pausedLeft ?? 0) * 1000,
                            pausedLeft: null,
                          },
                    )
                  }
                >
                  {t.endsAt ? <Pause className="size-4" /> : <Play className="size-4" />}
                </button>
                <button
                  className="flex h-9 items-center justify-center rounded-full px-1.5 text-xs font-semibold hover:bg-foreground/10"
                  aria-label={`Add a minute to ${t.label}`}
                  onClick={() =>
                    set(
                      t.id,
                      t.endsAt
                        ? { endsAt: t.endsAt + 60_000, total: t.total + 60 }
                        : {
                            pausedLeft: (t.pausedLeft ?? 0) + 60,
                            total: t.total + 60,
                          },
                    )
                  }
                >
                  +1m
                </button>
                <button className="flex size-9 items-center justify-center rounded-full text-muted hover:bg-foreground/10" aria-label={`Cancel ${t.label}`} onClick={() => set(t.id, null)}>
                  <X className="size-4" />
                </button>
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}

// ── Minimized ────────────────────────────────────────────────

function Pill({ s, now }: { s: CookingState; now: number }) {
  const active = s.timers.filter((t) => !t.done);
  const ring = active.find((t) => isRinging(t, now));
  const soonest = [...active].filter((t) => t.endsAt != null).sort((a, b) => (a.endsAt ?? 0) - (b.endsAt ?? 0))[0];
  return (
    <button
      onClick={() => cooking.patch({ minimized: false })}
      className={cn(
        "fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom))] right-3 z-[45] flex max-w-[calc(100%-1.5rem)] items-center gap-2 rounded-full py-2 pl-3 pr-4 text-sm font-semibold shadow-xl md:bottom-6 md:right-6",
        ring ? "animate-pulse bg-red-600 text-white" : "bg-brand text-white",
      )}
      aria-label={`Back to cooking ${s.title}`}
    >
      {ring ? <Bell className="size-4 shrink-0" /> : <ChefHat className="size-4 shrink-0" />}
      <span className="truncate">{ring ? `${ring.label}: done` : s.title}</span>
      {!ring && soonest && <span className="shrink-0 tabular-nums opacity-90">· {fmtClock(timeLeft(soonest, now))}</span>}
      {!ring && !soonest && <ListChecks className="size-4 shrink-0 opacity-80" />}
    </button>
  );
}

// ── Plated photo ─────────────────────────────────────────────

function PlatedPhoto({ recipe, done, onClose, onSaved }: { recipe: RecipeWithIngredients | null; done: string | null; onClose: () => void; onSaved: () => void }) {
  const { session, household } = useSession();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function upload(file: File) {
    if (!recipe || !session || !household) return;
    setBusy(true);
    setError(null);
    try {
      const p = await uploadPhoto({
        file,
        householdId: household.id,
        userId: session.user.id,
        entityType: "recipe",
        entityId: recipe.id,
        kind: "plated",
      });
      if (!recipe.cover_photo_id) await setCoverPhoto(recipe.id, p.id);
      onSaved();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't upload (photos need a connection)");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open={!!recipe} onClose={onClose} title="Snap the plate?">
      <div className="space-y-4 pb-2">
        {done && (
          <p className="flex items-center gap-2 rounded-xl bg-emerald-500/10 px-4 py-3 text-sm font-medium text-emerald-700 dark:text-emerald-400">
            <Check className="size-4" /> {done}
          </p>
        )}
        <p className="text-sm text-muted">
          A plated photo goes on {recipe?.title ?? "the recipe"}
          {recipe && !recipe.cover_photo_id ? " as its cover" : ""}, so you know what you&apos;re aiming for next time.
        </p>
        {error && <p className="rounded-xl bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-300">{error}</p>}
        <div className="grid grid-cols-[auto_1fr] gap-2">
          <button className="btn-secondary" disabled={busy} onClick={onClose}>
            Skip
          </button>
          <button className="btn-primary" disabled={busy} onClick={() => input.current?.click()}>
            {busy ? <Loader2 className="size-5 animate-spin" /> : <Camera className="size-5" />} {busy ? "Uploading…" : "Take a photo"}
          </button>
        </div>
        <input
          ref={input}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) void upload(f);
          }}
        />
      </div>
    </Sheet>
  );
}
