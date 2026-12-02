"use client";

import { useMemo, useState } from "react";
import { ChefHat, Loader2, Package, Search, StickyNote } from "lucide-react";
import { Sheet } from "@/components/sheet";
import { parseIso, WEEKDAYS } from "@/lib/dates";
import { round } from "@/lib/foods/units";
import type { Batch } from "@/lib/log/client";
import { PLAN_SLOTS, type NewEntry, type Per } from "@/lib/plan/engine";
import type { RecipeWithIngredients } from "@/lib/recipes/types";
import type { HouseholdMember } from "@/lib/types";
import { cn } from "@/lib/utils";

export type MealBase = Pick<NewEntry, "recipe_id" | "title" | "servings" | "for_user_ids"> & { batch_id: string | null };

type Kind = "recipe" | "batch" | "note";

/** Plan a meal on a day: a recipe (optionally prepped once for several meals), leftovers from a batch, or a note. */
export function AddMealSheet({
  target,
  days,
  recipes,
  batches,
  perServing,
  members,
  myId,
  onClose,
  onAdd,
}: {
  target: { date: string; slot: string } | null;
  days: string[];
  recipes: RecipeWithIngredients[];
  batches: Batch[];
  perServing: Map<string, Per>;
  members: HouseholdMember[];
  myId: string;
  onClose: () => void;
  onAdd: (base: MealBase, meals: { date: string; slot: string }[]) => Promise<void>;
}) {
  return (
    <Sheet open={!!target} onClose={onClose} title="Add to the plan" size="lg">
      {target && <Body key={`${target.date}|${target.slot}`} target={target} days={days} recipes={recipes} batches={batches} perServing={perServing} members={members} myId={myId} onAdd={onAdd} />}
    </Sheet>
  );
}

const dayShort = (iso: string) => `${WEEKDAYS[parseIso(iso).getDay()].slice(0, 3)} ${parseIso(iso).getDate()}`;

function Body({
  target,
  days,
  recipes,
  batches,
  perServing,
  members,
  myId,
  onAdd,
}: {
  target: { date: string; slot: string };
  days: string[];
  recipes: RecipeWithIngredients[];
  batches: Batch[];
  perServing: Map<string, Per>;
  members: HouseholdMember[];
  myId: string;
  onAdd: (base: MealBase, meals: { date: string; slot: string }[]) => Promise<void>;
}) {
  const [kind, setKind] = useState<Kind>(recipes.length ? "recipe" : "note");
  const [q, setQ] = useState("");
  const [recipeId, setRecipeId] = useState<string | null>(null);
  const [batchId, setBatchId] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [date, setDate] = useState(target.date);
  const [slot, setSlot] = useState(target.slot);
  const [who, setWho] = useState<string[]>([myId]);
  const [servText, setServText] = useState("");
  const [extra, setExtra] = useState<string[]>([]); // more dates for the same prep
  const [extraSlot, setExtraSlot] = useState(target.slot);
  const [busy, setBusy] = useState(false);

  const servings = parseFloat(servText) || who.length || 1;
  const recipe = recipes.find((r) => r.id === recipeId);
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? recipes.filter((r) => r.title.toLowerCase().includes(s) || r.cuisine?.toLowerCase().includes(s)) : recipes;
  }, [q, recipes]);
  const meals = [{ date, slot }, ...extra.filter((d) => d !== date || extraSlot !== slot).map((d) => ({ date: d, slot: extraSlot }))];
  const totalServ = round(servings * meals.length, 2);
  const ready = kind === "recipe" ? !!recipe : kind === "batch" ? !!batchId : !!note.trim();

  async function add() {
    setBusy(true);
    try {
      const base: MealBase =
        kind === "recipe"
          ? { recipe_id: recipeId, batch_id: null, title: null, servings, for_user_ids: who }
          : kind === "batch"
            ? { recipe_id: null, batch_id: batchId, title: batches.find((b) => b.id === batchId)?.name ?? null, servings, for_user_ids: who }
            : { recipe_id: null, batch_id: null, title: note.trim(), servings, for_user_ids: who };
      await onAdd(base, kind === "recipe" ? meals : [{ date, slot }]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <div role="tablist" className="grid grid-cols-3 gap-1 rounded-2xl bg-foreground/5 p-1 text-sm">
        {(
          [
            ["recipe", "Recipe", ChefHat],
            ["batch", "Leftovers", Package],
            ["note", "Other", StickyNote],
          ] as const
        ).map(([k, label, Icon]) => (
          <button key={k} role="tab" aria-selected={kind === k} onClick={() => setKind(k)} className={cn("flex items-center justify-center gap-1.5 rounded-xl py-2 font-medium", kind === k ? "bg-surface shadow-sm" : "text-muted")}>
            <Icon className="size-4" /> {label}
          </button>
        ))}
      </div>

      {kind === "recipe" &&
        (recipes.length === 0 ? (
          <p className="text-sm text-muted">No recipes saved yet. Add one under Recipes, or plan a note for now.</p>
        ) : (
          <div className="space-y-2">
            {recipes.length > 6 && (
              <div className="relative">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted" />
                <input className="input pl-10" placeholder="Search recipes" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search recipes" />
              </div>
            )}
            <ul className="max-h-60 divide-y divide-border overflow-y-auto rounded-2xl border border-border">
              {shown.map((r) => {
                const p = perServing.get(r.id);
                return (
                  <li key={r.id}>
                    <button aria-pressed={recipeId === r.id} onClick={() => setRecipeId(r.id)} className={cn("flex min-h-12 w-full items-center gap-2 px-4 py-2 text-left text-sm", recipeId === r.id && "bg-brand/10")}>
                      <span className={cn("min-w-0 flex-1 truncate", recipeId === r.id && "font-semibold text-brand")}>{r.title}</span>
                      {p && (
                        <span className="shrink-0 text-xs tabular-nums text-muted">
                          {Math.round(p.kcal)} kcal · {Math.round(p.protein_g)}g P
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
              {shown.length === 0 && <li className="px-4 py-3 text-sm text-muted">No match</li>}
            </ul>
          </div>
        ))}

      {kind === "batch" &&
        (batches.length === 0 ? (
          <p className="text-sm text-muted">No leftovers in the fridge right now. Cooked batches show up here.</p>
        ) : (
          <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border">
            {batches.map((b) => (
              <li key={b.id}>
                <button aria-pressed={batchId === b.id} onClick={() => setBatchId(b.id)} className={cn("flex min-h-12 w-full items-center gap-2 px-4 py-2 text-left text-sm", batchId === b.id && "bg-brand/10")}>
                  <span className={cn("min-w-0 flex-1 truncate", batchId === b.id && "font-semibold text-brand")}>{b.name}</span>
                  <span className="shrink-0 text-xs tabular-nums text-muted">{b.cooked_yield_g ? `${Math.round(b.remaining_g ?? 0)} g left` : `${round(b.remaining_servings ?? 0, 1)} servings left`}</span>
                </button>
              </li>
            ))}
          </ul>
        ))}

      {kind === "note" && <input className="input" placeholder="e.g. Eating out, protein shake, office lunch" value={note} onChange={(e) => setNote(e.target.value)} aria-label="Note" />}

      <div className="grid grid-cols-[1fr_auto] gap-3">
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-muted">Day</span>
          <select className="input" value={date} onChange={(e) => setDate(e.target.value)}>
            {days.map((d) => (
              <option key={d} value={d}>
                {WEEKDAYS[parseIso(d).getDay()]} {parseIso(d).getDate()}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-muted">Servings</span>
          <input className="input w-24 text-center tabular-nums" inputMode="decimal" placeholder={String(who.length || 1)} value={servText} onChange={(e) => setServText(e.target.value.replace(/[^\d.]/g, ""))} aria-label="Servings for this meal" />
        </label>
      </div>
      <Chips label="Meal" options={PLAN_SLOTS.map((s) => [s.id, s.label])} value={[slot]} onToggle={(v) => setSlot(v)} />

      {members.length > 1 && (
        <Chips
          label="Who's eating"
          options={members.map((m) => [m.user_id, m.user_id === myId ? "Me" : (m.display_name ?? "Member")])}
          value={who}
          onToggle={(v) => setWho((w) => (w.includes(v) ? (w.length > 1 ? w.filter((x) => x !== v) : w) : [...w, v]))}
        />
      )}

      {kind === "recipe" && (
        <section className="space-y-3 rounded-2xl border border-border p-4">
          <div>
            <p className="text-sm font-semibold">Cook once, eat it again</p>
            <p className="text-xs text-muted">Pick more days to spread one prep over (e.g. Mon–Wed lunches). The cook day is the first one.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {days
              .filter((d) => d !== date)
              .map((d) => (
                <button key={d} aria-pressed={extra.includes(d)} onClick={() => setExtra((x) => (x.includes(d) ? x.filter((y) => y !== d) : [...x, d]))} className={chip(extra.includes(d))}>
                  {dayShort(d)}
                </button>
              ))}
          </div>
          {extra.length > 0 && (
            <>
              <label className="flex items-center gap-2 text-sm">
                <span className="text-muted">at</span>
                <select className="input w-auto py-1.5" value={extraSlot} onChange={(e) => setExtraSlot(e.target.value)}>
                  {PLAN_SLOTS.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </label>
              <p className="text-xs text-muted">
                {meals.length} meals from one cook: {totalServ} servings
                {recipe ? ` (${round(totalServ / (recipe.base_servings || 1), 2)}× the recipe)` : ""}.
              </p>
            </>
          )}
        </section>
      )}

      <button className="btn-primary w-full" disabled={!ready || busy} onClick={add}>
        {busy && <Loader2 className="size-4 animate-spin" />}
        {kind === "recipe" && meals.length > 1 ? `Plan ${meals.length} meals` : "Add to plan"}
      </button>
    </div>
  );
}

const chip = (on: boolean) => cn("rounded-full border px-3 py-1.5 text-sm", on ? "border-brand bg-brand/10 font-semibold text-brand" : "border-border text-muted");

function Chips({ label, options, value, onToggle }: { label: string; options: (readonly [string, string])[]; value: string[]; onToggle: (v: string) => void }) {
  return (
    <div>
      <p className="mb-1.5 text-xs font-medium text-muted">{label}</p>
      <div className="flex flex-wrap gap-2">
        {options.map(([v, l]) => (
          <button key={v} aria-pressed={value.includes(v)} onClick={() => onToggle(v)} className={chip(value.includes(v))}>
            {l}
          </button>
        ))}
      </div>
    </div>
  );
}
