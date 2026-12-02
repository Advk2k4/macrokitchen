import type { Food, FoodUnit, Per100 } from "./types";

export interface Macros {
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fiber_g: number;
}

export const ZERO: Macros = { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fiber_g: 0 };

/** Macros for `grams` of a food. Dry spices / "to taste" items (macro_relevant=false) count as zero. */
export function macrosFor(food: Per100 & { macro_relevant?: boolean }, grams: number): Macros {
  if (food.macro_relevant === false || !Number.isFinite(grams) || grams <= 0) return { ...ZERO };
  const k = grams / 100;
  return {
    kcal: food.kcal * k,
    protein_g: food.protein_g * k,
    carbs_g: food.carbs_g * k,
    fat_g: food.fat_g * k,
    fiber_g: (food.fiber_g ?? 0) * k,
  };
}

export function addMacros(a: Macros, b: Macros): Macros {
  return {
    kcal: a.kcal + b.kcal,
    protein_g: a.protein_g + b.protein_g,
    carbs_g: a.carbs_g + b.carbs_g,
    fat_g: a.fat_g + b.fat_g,
    fiber_g: a.fiber_g + b.fiber_g,
  };
}

const MASS: Record<string, number> = { g: 1, gram: 1, grams: 1, kg: 1000, oz: 28.3495, lb: 453.592, lbs: 453.592 };
const VOLUME_ML: Record<string, number> = {
  ml: 1,
  l: 1000,
  tsp: 4.929,
  tbsp: 14.787,
  cup: 240,
  "fl oz": 29.574,
  floz: 29.574,
};

export const BUILTIN_UNITS = ["g", "kg", "oz", "lb", "ml", "l", "tsp", "tbsp", "cup", "fl oz"] as const;

export function isMassUnit(unit: string): boolean {
  return unit.trim().toLowerCase() in MASS;
}

export interface GramResult {
  grams: number;
  /** true when we had to assume a density of 1 g/ml */
  approximate: boolean;
}

/**
 * Convert an amount in any unit to grams.
 * Food-specific units ("egg (large)", "scoop", or a food's own "tbsp") win over generic ones.
 * Returns null when the unit is unknown for this food.
 */
export function toGrams(
  qty: number,
  unit: string,
  food: Pick<Food, "density_g_per_ml">,
  foodUnits: Pick<FoodUnit, "unit" | "grams">[] = [],
): GramResult | null {
  if (!Number.isFinite(qty) || qty < 0) return null;
  const u = unit.trim().toLowerCase();
  const own = foodUnits.find((fu) => fu.unit.trim().toLowerCase() === u);
  if (own) return { grams: qty * Number(own.grams), approximate: false };
  if (u in MASS) return { grams: qty * MASS[u], approximate: false };
  if (u in VOLUME_ML) {
    const density = food.density_g_per_ml ? Number(food.density_g_per_ml) : null;
    return { grams: qty * VOLUME_ML[u] * (density ?? 1), approximate: density === null };
  }
  return null;
}

/** Units offered in pickers for a food: its own units first, then generic mass (and volume if it has a density). */
export function unitOptions(food: Pick<Food, "density_g_per_ml" | "must_weigh">, foodUnits: Pick<FoodUnit, "unit">[] = []): string[] {
  const own = foodUnits.map((u) => u.unit);
  const generic = ["g", "oz"];
  if (!food.must_weigh) generic.push("ml", "tsp", "tbsp", "cup");
  return [...own, ...generic.filter((g) => !own.some((o) => o.toLowerCase() === g))];
}

/** Calorie-dense items (ghee, oil, nuts, sugar…) must be weighed, not eyeballed by volume. */
export function mustWeighWarning(food: Pick<Food, "must_weigh">, unit: string, foodUnits: Pick<FoodUnit, "unit">[] = []): boolean {
  if (!food.must_weigh) return false;
  const u = unit.trim().toLowerCase();
  if (u in MASS) return false;
  // a food's own measured unit (e.g. "stick" of butter = 113 g) is fine
  if (foodUnits.some((fu) => fu.unit.trim().toLowerCase() === u) && !(u in VOLUME_ML)) return false;
  return true;
}

/**
 * Sanity-check label/database values with Atwater factors (fiber ≈ 2 kcal/g).
 * Flags entries whose stated kcal disagree with P/C/F by more than 15% (or 10 kcal for very low-calorie foods).
 */
export function atwaterCheck(food: Per100): { ok: boolean; computed: number; diff: number } {
  const fiber = Math.min(food.fiber_g ?? 0, food.carbs_g);
  const computed = 4 * food.protein_g + 4 * (food.carbs_g - fiber) + 2 * fiber + 9 * food.fat_g;
  const diff = food.kcal - computed;
  const tolerance = Math.max(0.15 * Math.max(food.kcal, computed), 10);
  return { ok: Math.abs(diff) <= tolerance, computed, diff };
}

/** Label entry helper: values per serving → per 100 g. */
export function perServingToPer100(values: Per100, servingGrams: number): Per100 {
  const k = 100 / servingGrams;
  const r = (n: number | null | undefined) => (n === null || n === undefined ? n : round(n * k, 2));
  return {
    kcal: round(values.kcal * k, 1),
    protein_g: round(values.protein_g * k, 2),
    carbs_g: round(values.carbs_g * k, 2),
    fat_g: round(values.fat_g * k, 2),
    fiber_g: r(values.fiber_g),
    sugar_g: r(values.sugar_g),
    sodium_mg: r(values.sodium_mg),
  };
}

export function round(n: number, digits = 0): number {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

/** Display helpers: whole kcal, protein/carbs/fat to 1 decimal under 10 g, whole above. */
export function fmtKcal(n: number): string {
  return Math.round(n).toLocaleString();
}
export function fmtG(n: number): string {
  if (n > 0 && n < 10) return `${round(n, 1)}g`;
  return `${Math.round(n)}g`;
}
