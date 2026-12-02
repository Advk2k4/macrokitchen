"use client";

import { useState } from "react";
import { AlertTriangle, Copy, Pencil, Scale, Star, StarOff } from "lucide-react";
import { Sheet } from "@/components/sheet";
import { MacroGrid } from "./macro-line";
import { SourceBadge } from "./source-badge";
import type { FoodWithUnits } from "@/lib/foods/types";
import { atwaterCheck, macrosFor, mustWeighWarning, round, toGrams, unitOptions } from "@/lib/foods/units";
import type { Staple } from "@/lib/foods/client";

interface Props {
  food: FoodWithUnits | null;
  staple?: Staple;
  onClose: () => void;
  onToggleStaple: (food: FoodWithUnits, grams: number, unit: string | null) => Promise<void>;
  onSaveStapleAmount?: (staple: Staple, grams: number, unit: string | null) => Promise<void>;
  onEdit: (food: FoodWithUnits) => void;
}

export function FoodSheet(props: Props) {
  // Keyed so the amount form resets whenever a different food opens
  return (
    <Sheet open={!!props.food} onClose={props.onClose} title={props.food?.name ?? "Food"}>
      {props.food && <FoodDetail key={props.food.id + (props.staple?.id ?? "")} {...props} food={props.food} />}
    </Sheet>
  );
}

function FoodDetail({ food, staple, onToggleStaple, onSaveStapleAmount, onEdit }: Props & { food: FoodWithUnits }) {
  const units = food.food_units ?? [];
  const options = unitOptions(food, units);
  const initialUnit = staple?.default_unit && options.includes(staple.default_unit) ? staple.default_unit : null;
  const initialQty = (() => {
    if (!staple) return units[0] ? "1" : "100";
    if (!initialUnit) return String(round(Number(staple.default_amount_g), 1));
    const per = toGrams(1, initialUnit, food, units)?.grams ?? 1;
    return String(round(Number(staple.default_amount_g) / per, 2));
  })();

  const [qty, setQty] = useState(initialQty);
  const [unit, setUnit] = useState(initialUnit ?? (staple ? "g" : units[0]?.unit ?? "g"));
  const [busy, setBusy] = useState(false);

  const conv = toGrams(parseFloat(qty) || 0, unit, food, units);
  const grams = conv?.grams ?? 0;
  const m = macrosFor(food, grams);
  const per100 = macrosFor(food, 100);
  const sanity = atwaterCheck(food);
  const weighWarn = mustWeighWarning(food, unit, units);
  const unitForSave = unit === "g" ? null : unit;

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2 text-sm text-muted">
        <SourceBadge food={food} />
        {food.brand && <span>{food.brand}</span>}
        {food.category && <span>· {food.category}</span>}
        {food.default_store === "indian" && <span>· Indian grocery</span>}
      </div>

      {!food.macro_relevant ? (
        <p className="rounded-2xl bg-foreground/[0.04] p-4 text-sm text-muted">
          Counts as <strong className="text-foreground">0 kcal</strong>: used in small amounts (spices, &ldquo;to taste&rdquo; items). Tracked in the pantry as Have / Low / Out.
        </p>
      ) : (
        <>
          <section>
            <div className="flex gap-2">
              <input
                aria-label="Amount"
                inputMode="decimal"
                className="input w-28 text-center text-lg font-semibold tabular-nums"
                value={qty}
                onChange={(e) => setQty(e.target.value.replace(/[^\d.]/g, ""))}
              />
              <select aria-label="Unit" className="input flex-1" value={unit} onChange={(e) => setUnit(e.target.value)}>
                {options.map((o) => (
                  <option key={o} value={o}>
                    {o}
                    {units.find((u) => u.unit === o) ? ` (${round(Number(units.find((u) => u.unit === o)!.grams), 1)} g)` : ""}
                  </option>
                ))}
              </select>
            </div>
            <p className="mt-2 flex items-center gap-1.5 text-sm text-muted">
              <Scale className="size-4" /> {round(grams, 1)} g{conv?.approximate && " (assuming 1 g/ml)"}
            </p>
            {weighWarn && (
              <p className="mt-2 flex items-start gap-2 rounded-xl bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-300">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" /> Calorie-dense: weigh it in grams for accurate macros.
              </p>
            )}
            <div className="mt-3">
              <MacroGrid m={m} />
            </div>
          </section>

          <section className="rounded-2xl border border-border p-4 text-sm">
            <h3 className="mb-2 font-semibold">Per 100 g</h3>
            <dl className="grid grid-cols-2 gap-x-6 gap-y-1 tabular-nums">
              <Row k="Calories" v={`${round(per100.kcal)} kcal`} />
              <Row k="Protein" v={`${round(food.protein_g, 1)} g`} />
              <Row k="Carbs" v={`${round(food.carbs_g, 1)} g`} />
              <Row k="Fat" v={`${round(food.fat_g, 1)} g`} />
              {food.fiber_g != null && <Row k="Fiber" v={`${round(Number(food.fiber_g), 1)} g`} />}
              {food.sugar_g != null && <Row k="Sugar" v={`${round(Number(food.sugar_g), 1)} g`} />}
              {food.sodium_mg != null && <Row k="Sodium" v={`${round(Number(food.sodium_mg))} mg`} />}
              {food.density_g_per_ml && <Row k="Density" v={`${food.density_g_per_ml} g/ml`} />}
            </dl>
            {!sanity.ok && (
              <p className="mt-3 flex items-start gap-2 text-amber-700 dark:text-amber-300">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                Calories don&apos;t match the macros (expected about {round(sanity.computed)} kcal). Check the label.
              </p>
            )}
          </section>
        </>
      )}

      <div className="grid gap-2">
        {food.macro_relevant && (
          <button
            className={staple ? "btn-secondary" : "btn-primary"}
            disabled={busy || (!staple && grams <= 0)}
            onClick={() => run(() => onToggleStaple(food, grams, unitForSave))}
          >
            {staple ? <StarOff className="size-4" /> : <Star className="size-4" />}
            {staple ? "Remove from My Foods" : `Add to My Foods (${round(grams)} g)`}
          </button>
        )}
        {staple && onSaveStapleAmount && Math.abs(grams - Number(staple.default_amount_g)) > 0.05 && grams > 0 && (
          <button className="btn-primary" disabled={busy} onClick={() => run(() => onSaveStapleAmount(staple, grams, unitForSave))}>
            Save {round(grams)} g as default amount
          </button>
        )}
        <button className="btn-secondary" onClick={() => onEdit(food)}>
          {food.household_id ? <Pencil className="size-4" /> : <Copy className="size-4" />}
          {food.household_id ? "Edit food" : "Edit a copy (e.g. your brand's label)"}
        </button>
      </div>
    </div>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <>
      <dt className="text-muted">{k}</dt>
      <dd className="text-right font-medium">{v}</dd>
    </>
  );
}
