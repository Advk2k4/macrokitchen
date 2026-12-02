"use client";

import { AlertTriangle, Scale } from "lucide-react";
import type { FoodWithUnits } from "@/lib/foods/types";
import { mustWeighWarning, round, toGrams, unitOptions } from "@/lib/foods/units";

/** Amount + unit for a food, with the gram conversion and must-weigh warning underneath. */
export function AmountInput({
  food,
  qty,
  unit,
  onQty,
  onUnit,
  autoFocus,
}: {
  food: FoodWithUnits;
  qty: string;
  unit: string;
  onQty: (v: string) => void;
  onUnit: (u: string) => void;
  autoFocus?: boolean;
}) {
  const units = food.food_units ?? [];
  const options = unitOptions(food, units);
  const conv = toGrams(parseFloat(qty) || 0, unit, food, units);
  const weighWarn = mustWeighWarning(food, unit, units);
  return (
    <div>
      <div className="flex gap-2">
        <input
          aria-label="Amount"
          inputMode="decimal"
          autoFocus={autoFocus}
          className="input w-28 text-center text-lg font-semibold tabular-nums"
          value={qty}
          onChange={(e) => onQty(e.target.value.replace(/[^\d.]/g, ""))}
          onFocus={(e) => e.target.select()}
        />
        <select aria-label="Unit" className="input flex-1" value={unit} onChange={(e) => onUnit(e.target.value)}>
          {options.map((o) => {
            const own = units.find((u) => u.unit === o);
            return (
              <option key={o} value={o}>
                {o}
                {own ? ` (${round(Number(own.grams), 1)} g)` : ""}
              </option>
            );
          })}
        </select>
      </div>
      <p className="mt-2 flex items-center gap-1.5 text-sm text-muted">
        <Scale className="size-4" /> {round(conv?.grams ?? 0, 1)} g{conv?.approximate && " (assuming 1 g/ml)"}
      </p>
      {weighWarn && (
        <p className="mt-2 flex items-start gap-2 rounded-xl bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-300">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" /> Calorie-dense: weigh it in grams for accurate macros.
        </p>
      )}
    </div>
  );
}

export function gramsOf(food: FoodWithUnits, qty: string, unit: string): number {
  return toGrams(parseFloat(qty) || 0, unit, food, food.food_units ?? [])?.grams ?? 0;
}

/** Sensible starting amount: one of the food's own units (1 egg, 1 scoop) or 100 g. */
export function defaultAmount(food: FoodWithUnits, grams?: number | null, unit?: string | null): { qty: string; unit: string } {
  const units = food.food_units ?? [];
  if (grams && unit) {
    const per = toGrams(1, unit, food, units)?.grams;
    if (per) return { qty: String(round(grams / per, 2)), unit };
  }
  if (grams) return { qty: String(round(grams, 1)), unit: "g" };
  const own = units.find((u) => !u.is_purchase_unit);
  return own ? { qty: "1", unit: own.unit } : { qty: "100", unit: "g" };
}
