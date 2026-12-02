"use client";

import { useState } from "react";
import { Info, Loader2, Scale } from "lucide-react";
import { Sheet } from "@/components/sheet";
import { MacroGrid, MacroLine } from "@/components/foods/macro-line";
import { useSession } from "@/lib/auth/session-provider";
import { isoDate, logicalDate } from "@/lib/dates";
import { round } from "@/lib/foods/units";
import { addLogs, createBatch, setRecipeYieldRatio, type Batch } from "@/lib/log/client";
import { batchExpiry, batchPortionByGrams, batchPortionByServings, roundSnap, slotForTime, SLOTS, updatedYieldRatio, type MealSlot } from "@/lib/log/engine";
import { fmtFactor, recipeTotals, scaleIngredient, yieldRatio } from "@/lib/recipes/engine";
import type { RecipeWithIngredients } from "@/lib/recipes/types";
import { cn } from "@/lib/utils";

/**
 * "Log a cook": snapshot the raw grams you actually used, weigh the finished pot, and it becomes a batch
 * you (and anyone in the household) can log gram portions from. Updates the recipe's learned yield.
 */
export function CookSheet({
  recipe,
  factor,
  onClose,
  onDone,
}: {
  recipe: RecipeWithIngredients | null;
  factor: number;
  onClose: () => void;
  onDone: (batch: Batch, loggedKcal: number | null) => void;
}) {
  return (
    <Sheet open={!!recipe} onClose={onClose} title={recipe ? `Log a cook: ${recipe.title}` : "Log a cook"}>
      {recipe && <Body key={recipe.id + factor} recipe={recipe} factor={factor} onDone={onDone} />}
    </Sheet>
  );
}

function Body({ recipe, factor, onDone }: { recipe: RecipeWithIngredients; factor: number; onDone: (batch: Batch, loggedKcal: number | null) => void }) {
  const { session, household, profile } = useSession();
  const ings = recipe.recipe_ingredients;
  const [grams, setGrams] = useState<string[]>(() => ings.map((i) => (Number(i.raw_grams) > 0 ? String(scaleIngredient(i, factor).grams) : "")));
  const [weighed, setWeighed] = useState(true);
  const [scaleText, setScaleText] = useState("");
  const [potText, setPotText] = useState("");
  const [servText, setServText] = useState(String(round(recipe.base_servings * factor, 1)));
  const [location, setLocation] = useState<"fridge" | "freezer">("fridge");
  const [logNow, setLogNow] = useState(true);
  const [portionText, setPortionText] = useState("");
  const [slot, setSlot] = useState<MealSlot>(slotForTime());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const used = ings.map((i, k) => ({ ...i, raw_grams: parseFloat(grams[k]) || (Number(i.raw_grams) > 0 ? 0 : null) }));
  const { totals, rawGrams } = recipeTotals(used);
  const predicted = recipe.typical_yield_ratio ? Math.round(rawGrams * recipe.typical_yield_ratio) : null;
  const cooked = Math.max(0, (parseFloat(scaleText) || 0) - (parseFloat(potText) || 0));
  const servings = parseFloat(servText) || 0;
  const draftBatch = { total_kcal: totals.kcal, total_protein_g: totals.protein_g, total_carbs_g: totals.carbs_g, total_fat_g: totals.fat_g, cooked_yield_g: weighed ? cooked : null, servings: servings || null };
  const defaultPortion = weighed ? (cooked && servings ? Math.round(cooked / servings) : 0) : 1;
  const portion = parseFloat(portionText) || defaultPortion;
  const portionMacros = weighed ? batchPortionByGrams(draftBatch, portion) : batchPortionByServings(draftBatch, portion);
  const valid = rawGrams > 0 && (weighed ? cooked > 0 : servings > 0);

  async function save() {
    if (!session || !household || !valid) return;
    setBusy(true);
    setError(null);
    try {
      const now = new Date();
      const snap = roundSnap(totals);
      const batch = await createBatch({
        household_id: household.id,
        recipe_id: recipe.id,
        cooked_by: session.user.id,
        name: recipe.title,
        scale_factor: round(factor, 3),
        ingredients_snapshot: used.map((i) => ({ name: i.name, food_id: i.food_id, raw_grams: i.raw_grams })),
        total_kcal: snap.kcal,
        total_protein_g: snap.protein_g,
        total_carbs_g: snap.carbs_g,
        total_fat_g: snap.fat_g,
        cooked_yield_g: weighed ? round(cooked, 1) : null,
        remaining_g: weighed ? round(cooked, 1) : null,
        servings: servings || null,
        remaining_servings: weighed ? null : servings,
        location,
        expires_on: isoDate(batchExpiry(now, location)),
      });
      if (weighed) await setRecipeYieldRatio(recipe.id, updatedYieldRatio(recipe.typical_yield_ratio, yieldRatio(cooked, rawGrams)));
      let loggedKcal: number | null = null;
      if (logNow && portionMacros) {
        const [row] = await addLogs(session.user.id, [
          {
            ...roundSnap(portionMacros),
            log_date: isoDate(logicalDate(now, profile?.day_rollover_hour ?? 3)),
            meal_slot: slot,
            kind: "batch",
            food_id: null,
            batch_id: batch.id,
            name: recipe.title,
            grams: weighed ? portion : null,
            servings: weighed ? null : portion,
          },
        ]);
        loggedKcal = row.kcal;
      }
      onDone(batch, loggedKcal);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save the cook");
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <section>
        <h3 className="mb-1 text-sm font-semibold">
          Raw ingredients used {factor !== 1 && <span className="font-normal text-muted">(scaled {fmtFactor(factor)})</span>}
        </h3>
        <p className="mb-2 text-xs text-muted">Change anything you used more or less of.</p>
        <ul className="divide-y divide-border rounded-2xl border border-border">
          {ings.map((i, k) =>
            Number(i.raw_grams) > 0 ? (
              <li key={i.id ?? k} className="flex items-center gap-3 px-3 py-1.5 text-sm">
                <span className="min-w-0 flex-1 truncate">{i.name}</span>
                <input
                  aria-label={`${i.name} grams used`}
                  inputMode="decimal"
                  className="input h-9 w-20 px-2 text-right tabular-nums"
                  value={grams[k]}
                  onChange={(e) => setGrams((g) => g.map((v, j) => (j === k ? e.target.value.replace(/[^\d.]/g, "") : v)))}
                />
                <span className="w-3 text-muted">g</span>
              </li>
            ) : null,
          )}
        </ul>
        <p className="mt-2 text-xs text-muted">
          Batch: <MacroLine m={totals} /> · {Math.round(rawGrams)} g raw
        </p>
      </section>

      <section>
        <div className="mb-2 grid grid-cols-2 gap-1 rounded-xl bg-foreground/[0.04] p-1 text-sm" role="radiogroup" aria-label="How to split the batch">
          {[
            [true, "Weighed it"],
            [false, "Didn't weigh"],
          ].map(([v, label]) => (
            <button key={String(v)} role="radio" aria-checked={weighed === v} onClick={() => setWeighed(v as boolean)} className={cn("rounded-lg py-2 font-medium", weighed === v ? "bg-surface shadow-sm" : "text-muted")}>
              {label as string}
            </button>
          ))}
        </div>
        {weighed ? (
          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="mb-1 block text-xs text-muted">Scale reading (g)</span>
                <input className="input tabular-nums" inputMode="decimal" autoFocus placeholder={predicted ? `≈ ${predicted}` : "e.g. 1450"} value={scaleText} onChange={(e) => setScaleText(e.target.value.replace(/[^\d.]/g, ""))} />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs text-muted">Minus pot / container (g)</span>
                <input className="input tabular-nums" inputMode="decimal" placeholder="0" value={potText} onChange={(e) => setPotText(e.target.value.replace(/[^\d.]/g, ""))} />
              </label>
            </div>
            <p className="flex items-center gap-1.5 text-sm">
              <Scale className="size-4 text-muted" /> Cooked food: <strong className="tabular-nums">{Math.round(cooked)} g</strong>
              {cooked > 0 && rawGrams > 0 && <span className="text-xs text-muted">({Math.round((cooked / rawGrams) * 100)}% of raw)</span>}
            </p>
            {predicted && <p className="text-xs text-muted">Last time it cooked down to {Math.round(recipe.typical_yield_ratio! * 100)}%, so expect about {predicted} g.</p>}
          </div>
        ) : (
          <label className="block">
            <span className="mb-1 block text-xs text-muted">Split into how many servings?</span>
            <input className="input w-32 tabular-nums" inputMode="decimal" value={servText} onChange={(e) => setServText(e.target.value.replace(/[^\d.]/g, ""))} />
            <span className="mt-1 flex items-start gap-1.5 text-xs text-muted">
              <Info className="mt-0.5 size-3.5 shrink-0" /> Less accurate: portions are rarely equal. Weighing the pot once lets you log any gram amount.
            </span>
          </label>
        )}
      </section>

      <section className="grid grid-cols-2 gap-1 rounded-xl bg-foreground/[0.04] p-1 text-sm" role="radiogroup" aria-label="Storage">
        {(["fridge", "freezer"] as const).map((l) => (
          <button key={l} role="radio" aria-checked={location === l} onClick={() => setLocation(l)} className={cn("rounded-lg py-2 font-medium", location === l ? "bg-surface shadow-sm" : "text-muted")}>
            {l === "fridge" ? "Fridge · 4 days" : "Freezer · 2 months"}
          </button>
        ))}
      </section>

      <section className="rounded-2xl border border-border p-3">
        <label className="flex items-center gap-2 text-sm font-medium">
          <input type="checkbox" className="size-4 accent-[var(--color-brand)]" checked={logNow} onChange={(e) => setLogNow(e.target.checked)} /> Log my portion now
        </label>
        {logNow && (
          <div className="mt-3 space-y-3">
            <div className="flex items-center gap-2">
              <input aria-label="Portion" inputMode="decimal" className="input h-10 w-24 text-center tabular-nums" placeholder={defaultPortion ? String(defaultPortion) : "0"} value={portionText} onChange={(e) => setPortionText(e.target.value.replace(/[^\d.]/g, ""))} />
              <span className="text-sm text-muted">{weighed ? "g on my plate" : "servings"}</span>
              <select aria-label="Meal" className="input h-10 min-w-0 flex-1 text-sm" value={slot} onChange={(e) => setSlot(e.target.value as MealSlot)}>
                {SLOTS.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>
            {portionMacros && <MacroGrid m={portionMacros} />}
          </div>
        )}
      </section>

      {error && <p className="rounded-xl bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-300">{error}</p>}
      <button className="btn-primary w-full" disabled={!valid || busy} onClick={save}>
        {busy && <Loader2 className="size-4 animate-spin" />} Save batch{logNow && portionMacros ? " + log portion" : ""}
      </button>
    </div>
  );
}
