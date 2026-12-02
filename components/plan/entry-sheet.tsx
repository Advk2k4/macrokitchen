"use client";

import { useState } from "react";
import { Check, ChefHat, Loader2, Package, SkipForward, Trash2, Undo2 } from "lucide-react";
import { Sheet } from "@/components/sheet";
import { parseIso, WEEKDAYS } from "@/lib/dates";
import { round } from "@/lib/foods/units";
import type { Batch } from "@/lib/log/client";
import { eaters, PLAN_SLOTS, type GroupInfo, type Per, type PlanEntry } from "@/lib/plan/engine";
import type { RecipeWithIngredients } from "@/lib/recipes/types";
import type { HouseholdMember } from "@/lib/types";
import { cn } from "@/lib/utils";

const slotLabel = (s: string) => PLAN_SLOTS.find((p) => p.id === s)?.label ?? s;
const dayName = (iso: string) => WEEKDAYS[parseIso(iso).getDay()];

export interface EntryActions {
  onCook: (e: PlanEntry) => void;
  onStatus: (e: PlanEntry, status: PlanEntry["status"]) => Promise<void>;
  onSave: (e: PlanEntry, patch: Partial<PlanEntry>) => Promise<void>;
  onRemove: (e: PlanEntry, wholePrep: boolean) => Promise<void>;
}

/** One planned meal: who's eating, how much, where it sits in its prep, and what to do with it. */
export function EntrySheet({
  entry,
  title,
  recipe,
  batch,
  group,
  per,
  members,
  myId,
  ...actions
}: {
  entry: PlanEntry | null;
  title: string;
  recipe: RecipeWithIngredients | null;
  batch: Batch | null;
  group: GroupInfo | null;
  per: Per | null;
  members: HouseholdMember[];
  myId: string;
  onClose: () => void;
} & EntryActions) {
  return (
    <Sheet open={!!entry} onClose={actions.onClose} title={title}>
      {entry && <Body key={entry.id + entry.status + entry.batch_id} entry={entry} recipe={recipe} batch={batch} group={group} per={per} members={members} myId={myId} {...actions} />}
    </Sheet>
  );
}

function Body({
  entry,
  recipe,
  batch,
  group,
  per,
  members,
  myId,
  onCook,
  onStatus,
  onSave,
  onRemove,
}: {
  entry: PlanEntry;
  recipe: RecipeWithIngredients | null;
  batch: Batch | null;
  group: GroupInfo | null;
  per: Per | null;
  members: HouseholdMember[];
  myId: string;
} & EntryActions) {
  const [date, setDate] = useState(entry.date);
  const [slot, setSlot] = useState(entry.slot);
  const [servText, setServText] = useState(String(entry.servings));
  const startWho = entry.for_user_ids?.length ? entry.for_user_ids : [myId];
  const [who, setWho] = useState<string[]>(startWho);
  const [busy, setBusy] = useState<string | null>(null);
  const servings = parseFloat(servText) || 0;
  const dirty = date !== entry.date || slot !== entry.slot || (servings > 0 && servings !== Number(entry.servings)) || who.join() !== startWho.join();
  const share = per && servings > 0 ? { kcal: (per.kcal * servings) / Math.max(1, who.length), protein_g: (per.protein_g * servings) / Math.max(1, who.length) } : null;
  const canCook = !!recipe && !entry.batch_id && entry.status === "planned";
  const groupIdx = group ? group.ids.indexOf(entry.id) : -1;

  async function run(key: string, fn: () => Promise<void>) {
    setBusy(key);
    try {
      await fn();
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-5">
      <div className="space-y-1 text-sm">
        <p className="text-muted">
          {dayName(entry.date)} {slotLabel(entry.slot).toLowerCase()}
          {entry.status === "cooked" && " · done"}
          {entry.status === "skipped" && " · skipped"}
        </p>
        {share && (
          <p>
            Your share: <span className="font-semibold tabular-nums">{Math.round(share.kcal)} kcal</span> · <span className="font-semibold tabular-nums">{Math.round(share.protein_g)} g protein</span>
          </p>
        )}
      </div>

      {group && (
        <div className="rounded-2xl bg-brand/10 p-3 text-sm">
          <p className="font-semibold">
            Prep meal {groupIdx + 1} of {group.ids.length}
          </p>
          <p className="text-xs text-muted">
            {group.cooked ? "Cooked" : `Cook on ${dayName(group.dates[0])}`}: {group.totalServings} servings
            {recipe ? ` (${round(group.totalServings / (recipe.base_servings || 1), 2)}× the recipe)` : ""}, eaten {[...new Set(group.dates)].map((d) => dayName(d).slice(0, 3)).join(", ")}.
          </p>
        </div>
      )}
      {batch && !group && (
        <p className="flex items-center gap-2 rounded-2xl bg-foreground/5 p-3 text-sm">
          <Package className="size-4 text-brand" /> From the {batch.name} batch
          {batch.cooked_yield_g ? ` (${Math.round(batch.remaining_g ?? 0)} g left)` : ""}. Log your portion from Today.
        </p>
      )}

      <div className="grid grid-cols-2 gap-2">
        {canCook && (
          <button className="btn-primary col-span-2" onClick={() => onCook(entry)}>
            <ChefHat className="size-4" /> {group ? `Cook the prep (${group.totalServings} servings)` : "Log the cook"}
          </button>
        )}
        {entry.status === "planned" ? (
          <>
            <button className="btn-secondary" disabled={!!busy} onClick={() => run("done", () => onStatus(entry, "cooked"))}>
              {busy === "done" ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />} {entry.batch_id || !recipe ? "Eaten" : "Done"}
            </button>
            <button className="btn-secondary" disabled={!!busy} onClick={() => run("skip", () => onStatus(entry, "skipped"))}>
              <SkipForward className="size-4" /> Skip
            </button>
          </>
        ) : (
          <button className="btn-secondary col-span-2" disabled={!!busy} onClick={() => run("undo", () => onStatus(entry, "planned"))}>
            <Undo2 className="size-4" /> Back to planned
          </button>
        )}
      </div>

      <div className="space-y-3 border-t border-border pt-4">
        <div className="grid grid-cols-[1fr_1fr_auto] gap-2">
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-muted">Day</span>
            <input type="date" className="input px-2" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-muted">Meal</span>
            <select className="input px-2" value={slot} onChange={(e) => setSlot(e.target.value)}>
              {PLAN_SLOTS.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-muted">Servings</span>
            <input className="input w-20 text-center tabular-nums" inputMode="decimal" value={servText} onChange={(e) => setServText(e.target.value.replace(/[^\d.]/g, ""))} aria-label="Servings" />
          </label>
        </div>
        {members.length > 1 && (
          <div className="flex flex-wrap gap-2">
            {members.map((m) => {
              const on = who.includes(m.user_id);
              return (
                <button
                  key={m.user_id}
                  aria-pressed={on}
                  onClick={() => setWho((w) => (on ? (w.length > 1 ? w.filter((x) => x !== m.user_id) : w) : [...w, m.user_id]))}
                  className={cn("rounded-full border px-3 py-1.5 text-sm", on ? "border-brand bg-brand/10 font-semibold text-brand" : "border-border text-muted")}
                >
                  {m.user_id === myId ? "Me" : (m.display_name ?? "Member")}
                </button>
              );
            })}
          </div>
        )}
        {eaters({ for_user_ids: who }) > 1 && <p className="text-xs text-muted">Servings are for everyone at this meal; each person&apos;s share is split evenly.</p>}
        {dirty && (
          <button className="btn-primary w-full" disabled={!!busy || !(servings > 0)} onClick={() => run("save", () => onSave(entry, { date, slot, servings, for_user_ids: who }))}>
            {busy === "save" && <Loader2 className="size-4 animate-spin" />} Save changes
          </button>
        )}
      </div>

      <div className="flex flex-wrap gap-x-5 gap-y-2 border-t border-border pt-4 text-sm">
        <button className="flex items-center gap-1.5 text-red-600 dark:text-red-400" onClick={() => onRemove(entry, false)}>
          <Trash2 className="size-4" /> Remove this meal
        </button>
        {group && (
          <button className="flex items-center gap-1.5 text-red-600 dark:text-red-400" onClick={() => onRemove(entry, true)}>
            <Trash2 className="size-4" /> Remove all {group.ids.length} prep meals
          </button>
        )}
      </div>
    </div>
  );
}
