"use client";

import { useState } from "react";
import { AlertTriangle, Loader2, Minus, Plus, Sparkles, X } from "lucide-react";
import { Sheet } from "@/components/sheet";
import { api } from "@/lib/api";
import { parseIso, WEEKDAYS } from "@/lib/dates";
import type { PlanDraft, PlanDraftEntry } from "@/lib/import/types";
import { PLAN_SLOTS, type PlanEntry } from "@/lib/plan/engine";
import { cn } from "@/lib/utils";

type Per = { kcal: number; protein_g: number };
type Slot = (typeof PLAN_SLOTS)[number]["id"];

interface Props {
  open: boolean;
  onClose: () => void;
  days: string[];
  today: string;
  week: PlanEntry[];
  members: { user_id: string; display_name: string | null }[];
  myId: string;
  targets: Record<string, Per | undefined>;
  /** what's already planned for me that day */
  existing: (date: string) => Per;
  perServing: (recipeId: string) => Per | null;
  onAccept: (entries: PlanDraftEntry[], forUserIds: string[]) => Promise<void>;
}

/**
 * Ask the AI to fill the empty slots of this week from your own recipes. The draft is a preview you can trim
 * and resize; nothing is planned until you accept it.
 */
export function DraftWeekSheet(props: Props) {
  return (
    <Sheet open={props.open} onClose={props.onClose} title="Draft the week" size="lg">
      {props.open && <Body {...props} />}
    </Sheet>
  );
}

function Body({ days, today, week, members, myId, targets, existing, perServing, onAccept }: Props) {
  const multi = members.length > 1;
  const [slots, setSlots] = useState<Slot[]>(["lunch", "dinner"]);
  const takenKey = (d: string, s: string) => week.some((e) => e.date === d && e.slot === s && e.status !== "skipped");
  const [picked, setPicked] = useState<string[]>(() => days.filter((d) => d >= today && ["lunch", "dinner"].some((s) => !takenKey(d, s))));
  const [everyone, setEveryone] = useState(false);
  const [notes, setNotes] = useState("");
  const [draft, setDraft] = useState<PlanDraft | null>(null);
  const [busy, setBusy] = useState<"draft" | "save" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const eaters = everyone ? members.length : 1;
  const forUserIds = everyone ? members.map((m) => m.user_id) : [myId];
  const open = picked.flatMap((d) => slots.filter((s) => !takenKey(d, s)));

  async function ask() {
    setBusy("draft");
    setError(null);
    try {
      const t: Record<string, Per | null> = {};
      for (const d of picked) t[d] = targets[d] ? { kcal: targets[d]!.kcal, protein_g: targets[d]!.protein_g } : null;
      const res = await api<PlanDraft>("/api/ai/plan", {
        method: "POST",
        body: JSON.stringify({ dates: [...picked].sort(), slots, taken: week.filter((e) => e.status !== "skipped").map((e) => `${e.date}|${e.slot}`), eaters, targets: t, notes, today }),
      });
      setDraft(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't draft a plan");
    } finally {
      setBusy(null);
    }
  }

  async function accept() {
    if (!draft?.entries.length) return;
    setBusy("save");
    try {
      await onAccept(draft.entries, forUserIds);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't add to the plan");
      setBusy(null);
    }
  }

  const setEntry = (i: number, servings: number | null) =>
    setDraft((d) => d && { ...d, entries: servings == null ? d.entries.filter((_, k) => k !== i) : d.entries.map((e, k) => (k === i ? { ...e, servings } : e)) });

  const dayLabel = (d: string) => `${WEEKDAYS[parseIso(d).getDay()].slice(0, 3)} ${parseIso(d).getDate()}`;

  if (draft) {
    const byDay = [...new Set(draft.entries.map((e) => e.date))].sort();
    return (
      <div className="space-y-4 pb-2">
        <p className="rounded-2xl bg-brand/10 px-4 py-3 text-sm">
          <Sparkles className="mr-1.5 inline size-4 text-brand" />
          {draft.summary}
          {draft.provider && <span className="block text-xs text-muted">via {draft.provider} · only your own recipes, macros from your foods</span>}
        </p>
        {byDay.map((d) => {
          const rows = draft.entries.map((e, i) => ({ e, i })).filter(({ e }) => e.date === d);
          const add = rows.reduce(
            (acc, { e }) => {
              const p = perServing(e.recipe_id);
              const share = e.servings / eaters;
              return p ? { kcal: acc.kcal + p.kcal * share, protein_g: acc.protein_g + p.protein_g * share } : acc;
            },
            { kcal: 0, protein_g: 0 },
          );
          const have = existing(d);
          const target = targets[d];
          const kcal = Math.round(have.kcal + add.kcal);
          const protein = Math.round(have.protein_g + add.protein_g);
          return (
            <section key={d} className="card p-3">
              <header className="mb-2 flex items-baseline justify-between gap-2">
                <h3 className="font-semibold">{dayLabel(d)}</h3>
                <span className={cn("text-xs tabular-nums", target && kcal > target.kcal * 1.05 ? "text-amber-700 dark:text-amber-400" : "text-muted")}>
                  {kcal}
                  {target ? ` / ${Math.round(target.kcal)}` : ""} kcal · {protein}
                  {target ? ` / ${Math.round(target.protein_g)}` : ""} g P{multi && everyone ? " each" : ""}
                </span>
              </header>
              <ul className="space-y-2">
                {rows.map(({ e, i }) => (
                  <li key={`${e.date}|${e.slot}`} className="flex items-center gap-2">
                    <span className="min-w-0 flex-1">
                      <span className="block text-[11px] font-semibold uppercase tracking-wide text-muted">{e.slot}</span>
                      <span className="block text-sm font-medium leading-snug">{e.title}</span>
                      {e.why && <span className="block truncate text-xs text-muted">{e.why}</span>}
                    </span>
                    <span className="flex shrink-0 items-center gap-1">
                      <button className="btn-secondary size-8 p-0" aria-label={`Fewer servings of ${e.title}`} disabled={e.servings <= 0.5} onClick={() => setEntry(i, Math.max(0.5, e.servings - 0.5))}>
                        <Minus className="size-3.5" />
                      </button>
                      <span className="w-8 text-center text-sm tabular-nums">{e.servings}</span>
                      <button className="btn-secondary size-8 p-0" aria-label={`More servings of ${e.title}`} onClick={() => setEntry(i, e.servings + 0.5)}>
                        <Plus className="size-3.5" />
                      </button>
                      <button className="ml-1 p-1 text-muted" aria-label={`Drop ${e.title} on ${dayLabel(d)}`} onClick={() => setEntry(i, null)}>
                        <X className="size-4" />
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
        {!draft.entries.length && <p className="text-sm text-muted">You dropped everything. Try again with different notes.</p>}
        <p className="text-xs text-muted">The same recipe within a couple of days becomes one prep (cook once, eat again), so cooking it links the leftovers.</p>
        {error && <p className="rounded-xl bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-300">{error}</p>}
        <div className="grid grid-cols-[auto_1fr] gap-2">
          <button className="btn-secondary" disabled={!!busy} onClick={() => setDraft(null)}>
            Back
          </button>
          <button className="btn-primary" disabled={!!busy || !draft.entries.length} onClick={accept}>
            {busy === "save" && <Loader2 className="size-4 animate-spin" />} Add {draft.entries.length} meal{draft.entries.length === 1 ? "" : "s"} to the plan
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5 pb-2">
      <p className="text-sm text-muted">The AI picks from your recipe book to fill the empty slots, aiming at each day&apos;s target. You can change anything before it&apos;s added.</p>

      <div>
        <p className="mb-2 text-sm font-medium">Days</p>
        <div className="flex flex-wrap gap-2">
          {days.map((d) => {
            const on = picked.includes(d);
            return (
              <button key={d} aria-pressed={on} onClick={() => setPicked((p) => (on ? p.filter((x) => x !== d) : [...p, d]))} className={cn("min-h-11 rounded-xl border px-3 text-sm font-medium", on ? "border-brand bg-brand/10 text-brand" : "border-border text-muted", d < today && !on && "opacity-50")}>
                {dayLabel(d)}
              </button>
            );
          })}
        </div>
      </div>

      <div>
        <p className="mb-2 text-sm font-medium">Meals</p>
        <div className="flex flex-wrap gap-2">
          {PLAN_SLOTS.map((s) => {
            const on = slots.includes(s.id);
            return (
              <button key={s.id} aria-pressed={on} onClick={() => setSlots((p) => (on ? p.filter((x) => x !== s.id) : [...p, s.id]))} className={cn("min-h-11 rounded-xl border px-3 text-sm font-medium", on ? "border-brand bg-brand/10 text-brand" : "border-border text-muted")}>
                {s.label}
              </button>
            );
          })}
        </div>
      </div>

      {multi && (
        <div role="radiogroup" aria-label="Who's eating" className="grid grid-cols-2 gap-1 rounded-2xl bg-foreground/5 p-1 text-sm font-semibold">
          {(
            [
              [false, "Just me"],
              [true, `Everyone (${members.length})`],
            ] as const
          ).map(([v, l]) => (
            <button key={l} role="radio" aria-checked={everyone === v} onClick={() => setEveryone(v)} className={cn("min-h-11 rounded-xl", everyone === v ? "bg-surface text-brand shadow-sm" : "text-muted")}>
              {l}
            </button>
          ))}
        </div>
      )}

      <label className="block">
        <span className="mb-1.5 block text-sm font-medium">Anything to keep in mind? (optional)</span>
        <textarea className="input min-h-20 py-3 text-sm" maxLength={500} placeholder="e.g. chicken most days, one paneer night, nothing over 30 min on weekdays" value={notes} onChange={(e) => setNotes(e.target.value)} />
      </label>

      {error && (
        <p className="flex items-start gap-2 rounded-xl bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-300">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {error}
        </p>
      )}

      <button className="btn-primary w-full" disabled={!!busy || !open.length} onClick={ask}>
        {busy === "draft" ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
        {busy === "draft" ? "Drafting…" : open.length ? `Draft ${open.length} meal${open.length === 1 ? "" : "s"}` : "Those meals are already planned"}
      </button>
    </div>
  );
}
