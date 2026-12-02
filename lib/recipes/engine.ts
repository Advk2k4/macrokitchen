// Recipe macro engine + scaler. Pure functions, no I/O (see engine.test.ts).
// Recipes are stored in RAW grams; macros come from the foods table, never from AI.

import type { Food, FoodUnit, Per100 } from "../foods/types";
import { addMacros, isMassUnit, macrosFor, round, ZERO, type Macros } from "../foods/units";

export type EngineFood = Per100 & Pick<Food, "name" | "macro_relevant" | "density_g_per_ml"> & { food_units?: Pick<FoodUnit, "unit" | "grams">[] };

export interface EngineIngredient {
  name: string;
  raw_grams: number | null;
  display_qty?: number | null;
  display_unit?: string | null;
  optional?: boolean;
  food: EngineFood | null;
}

export interface RecipeTotals {
  totals: Macros;
  rawGrams: number;
  /** Ingredients with no linked food (or no grams) don't count toward macros. The UI flags them. */
  unmatched: string[];
}

/** Σ macros(food, raw_grams). Optional ingredients are counted unless `skipOptional`. */
export function recipeTotals(ingredients: EngineIngredient[], opts: { skipOptional?: boolean } = {}): RecipeTotals {
  let totals: Macros = { ...ZERO };
  let rawGrams = 0;
  const unmatched: string[] = [];
  for (const ing of ingredients) {
    if (opts.skipOptional && ing.optional) continue;
    const g = Number(ing.raw_grams ?? 0);
    if (!ing.food || !(g > 0)) {
      // a spice with no grams ("to taste") is fine; anything else unmatched gets flagged
      if (!ing.food || ing.food.macro_relevant !== false) unmatched.push(ing.name);
      continue;
    }
    rawGrams += g;
    totals = addMacros(totals, macrosFor(ing.food, g));
  }
  return { totals, rawGrams, unmatched };
}

export function divideMacros(m: Macros, by: number): Macros {
  const d = by > 0 ? by : 1;
  return { kcal: m.kcal / d, protein_g: m.protein_g / d, carbs_g: m.carbs_g / d, fat_g: m.fat_g / d, fiber_g: m.fiber_g / d };
}

export function scaleMacros(m: Macros, k: number): Macros {
  return { kcal: m.kcal * k, protein_g: m.protein_g * k, carbs_g: m.carbs_g * k, fat_g: m.fat_g * k, fiber_g: m.fiber_g * k };
}

/** Share of calories from protein, a quick "how high-protein is this" signal. */
export function proteinPct(m: Macros): number {
  return m.kcal > 0 ? (m.protein_g * 4 * 100) / m.kcal : 0;
}

// ── Scaler ───────────────────────────────────────────────────

export type ScaleSpec =
  | { mode: "servings"; target: number; base: number }
  | { mode: "yield"; targetCookedG: number; rawTotalG: number; yieldRatio: number }
  | { mode: "anchor"; haveG: number; recipeG: number };

/** Factor to multiply every raw_grams by. Returns 1 for invalid input so the recipe never shows NaN. */
export function scaleFactor(spec: ScaleSpec): number {
  let f: number;
  switch (spec.mode) {
    case "servings":
      f = spec.target / (spec.base > 0 ? spec.base : 1);
      break;
    case "yield":
      f = spec.targetCookedG / (spec.rawTotalG * spec.yieldRatio);
      break;
    case "anchor":
      f = spec.haveG / spec.recipeG;
      break;
  }
  return Number.isFinite(f) && f > 0 ? f : 1;
}

/** Whole-item units (eggs) round to whole items; everything else rounds to whole grams. */
const WHOLE_ITEM = /\begg\b|\begg white\b|\beggs\b/i;

export interface ScaledIngredient {
  /** grams you'll actually use after display rounding */
  grams: number;
  /** grams before rounding (factor × raw_grams) */
  exactGrams: number;
  displayQty: number | null;
  displayUnit: string | null;
  /** grams lost/gained by rounding to whole eggs etc. (non-zero only for whole-item units) */
  roundingDiffG: number;
}

export function scaleIngredient(ing: EngineIngredient, factor: number): ScaledIngredient {
  const exact = Number(ing.raw_grams ?? 0) * factor;
  const unit = ing.display_unit?.trim() || null;
  const unitGrams = unit && !isMassUnit(unit) ? ing.food?.food_units?.find((u) => u.unit.toLowerCase() === unit.toLowerCase())?.grams : undefined;

  if (unit && unitGrams && WHOLE_ITEM.test(unit)) {
    const count = Math.max(1, Math.round(exact / Number(unitGrams)));
    const grams = count * Number(unitGrams);
    return { grams, exactGrams: exact, displayQty: count, displayUnit: unit, roundingDiffG: round(grams - exact, 1) };
  }
  const grams = exact >= 1 ? Math.round(exact) : round(exact, 1);
  if (unit && unitGrams) {
    return { grams, exactGrams: exact, displayQty: round(exact / Number(unitGrams), 2), displayUnit: unit, roundingDiffG: 0 };
  }
  if (unit && !isMassUnit(unit) && ing.display_qty) {
    // generic volume unit (tsp/tbsp/ml): scale the typed quantity
    return { grams, exactGrams: exact, displayQty: round(Number(ing.display_qty) * factor, 2), displayUnit: unit, roundingDiffG: 0 };
  }
  return { grams, exactGrams: exact, displayQty: null, displayUnit: null, roundingDiffG: 0 };
}

/** Totals for the recipe as you'll actually cook it at this factor (uses the rounded grams). */
export function scaledTotals(ingredients: EngineIngredient[], factor: number): RecipeTotals {
  return recipeTotals(ingredients.map((i) => ({ ...i, raw_grams: scaleIngredient(i, factor).grams })));
}

/** Pick the ingredient to anchor on: the most protein (your main protein), else the heaviest. */
export function defaultAnchorIndex(ingredients: EngineIngredient[]): number {
  let best = -1;
  let bestScore = -1;
  ingredients.forEach((ing, i) => {
    const g = Number(ing.raw_grams ?? 0);
    if (!ing.food || !(g > 0)) return;
    const score = macrosFor(ing.food, g).protein_g * 1000 + g;
    if (score > bestScore) {
      bestScore = score;
      best = i;
    }
  });
  return best;
}

/** cooked ÷ raw. Used to predict cooked weight; learned from weighed batches (M3) or entered once by hand. */
export function yieldRatio(cookedG: number, rawG: number): number | null {
  if (!(cookedG > 0) || !(rawG > 0)) return null;
  return round(cookedG / rawG, 3);
}

export function fmtFactor(f: number): string {
  return `${round(f, 2)}×`;
}
