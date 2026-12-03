// Logging maths: batch portions, day totals, remaining budget, protein-gap suggestions, weight trend.
// Pure functions (see engine.test.ts). Logs store SNAPSHOTS of these numbers, never live references.

import { round, type Macros } from "../foods/units";

export type MealSlot = "breakfast" | "lunch" | "dinner" | "snack" | "pre_workout" | "post_workout";

export const SLOTS: { id: MealSlot; label: string }[] = [
  { id: "breakfast", label: "Breakfast" },
  { id: "pre_workout", label: "Pre-workout" },
  { id: "lunch", label: "Lunch" },
  { id: "post_workout", label: "Post-workout" },
  { id: "snack", label: "Snacks" },
  { id: "dinner", label: "Dinner" },
];

/** Best guess for which meal you're logging, from the clock. */
export function slotForTime(d: Date = new Date()): MealSlot {
  const h = d.getHours();
  if (h >= 4 && h < 11) return "breakfast";
  if (h >= 11 && h < 15) return "lunch";
  if (h >= 15 && h < 18) return "snack";
  if (h >= 18 && h < 23) return "dinner";
  return "snack";
}

export type MacroSnap = Pick<Macros, "kcal" | "protein_g" | "carbs_g" | "fat_g">;
export const ZERO_SNAP: MacroSnap = { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 };

export function sumSnaps(list: MacroSnap[]): MacroSnap {
  return list.reduce(
    (a, b) => ({
      kcal: a.kcal + Number(b.kcal),
      protein_g: a.protein_g + Number(b.protein_g),
      carbs_g: a.carbs_g + Number(b.carbs_g),
      fat_g: a.fat_g + Number(b.fat_g),
    }),
    { ...ZERO_SNAP },
  );
}

export function scaleSnap(m: MacroSnap, k: number): MacroSnap {
  return { kcal: m.kcal * k, protein_g: m.protein_g * k, carbs_g: m.carbs_g * k, fat_g: m.fat_g * k };
}

/** Round a snapshot for storage (kcal 1 dp, macros 2 dp). */
export function roundSnap(m: MacroSnap): MacroSnap {
  return { kcal: round(m.kcal, 1), protein_g: round(m.protein_g, 2), carbs_g: round(m.carbs_g, 2), fat_g: round(m.fat_g, 2) };
}

// ── Batches ──────────────────────────────────────────────────

export interface BatchLike {
  total_kcal: number;
  total_protein_g: number;
  total_carbs_g: number;
  total_fat_g: number;
  cooked_yield_g: number | null;
  servings: number | null;
}

export const batchTotals = (b: BatchLike): MacroSnap => ({
  kcal: Number(b.total_kcal),
  protein_g: Number(b.total_protein_g),
  carbs_g: Number(b.total_carbs_g),
  fat_g: Number(b.total_fat_g),
});

/** "I ate 180 g" of a weighed batch: totals × 180 / cooked_yield_g. */
export function batchPortionByGrams(b: BatchLike, grams: number): MacroSnap | null {
  const y = Number(b.cooked_yield_g);
  if (!(y > 0) || !(grams > 0) || !Number.isFinite(grams) || !Number.isFinite(y)) return null;
  return scaleSnap(batchTotals(b), grams / y);
}

/** Fallback for batches nobody weighed: totals × portion / servings. */
export function batchPortionByServings(b: BatchLike, servings: number): MacroSnap | null {
  const s = Number(b.servings);
  if (!(s > 0) || !(servings > 0) || !Number.isFinite(servings) || !Number.isFinite(s)) return null;
  return scaleSnap(batchTotals(b), servings / s);
}

export const isWeighed = (b: Pick<BatchLike, "cooked_yield_g">) => Number(b.cooked_yield_g) > 0;

/** Leftovers keep ~4 days in the fridge, ~2 months frozen (USDA guidance for cooked dishes). */
export function batchExpiry(cookedAt: Date, location: "fridge" | "freezer" | "pantry"): Date {
  const days = location === "freezer" ? 60 : location === "pantry" ? 1 : 4;
  const d = new Date(cookedAt);
  d.setDate(d.getDate() + days);
  return d;
}

/** Blend the learned cooked÷raw ratio toward the newest weighing (newest counts 60%). */
export function updatedYieldRatio(previous: number | null, latest: number | null): number | null {
  if (!(latest && latest > 0)) return previous;
  if (!(previous && previous > 0)) return round(latest, 3);
  return round(previous * 0.4 + latest * 0.6, 3);
}

// ── Day budget ───────────────────────────────────────────────

export interface Target {
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
}

export function remaining(target: Target, eaten: MacroSnap): MacroSnap {
  return {
    kcal: target.kcal - eaten.kcal,
    protein_g: target.protein_g - eaten.protein_g,
    carbs_g: target.carbs_g - eaten.carbs_g,
    fat_g: target.fat_g - eaten.fat_g,
  };
}

/** 0..1 (can exceed 1 when over). */
export const progress = (eaten: number, target: number) => (target > 0 ? eaten / target : 0);

// ── "Hit my protein" ─────────────────────────────────────────

export interface ProteinOption {
  key: string;
  label: string;
  grams: number;
  macros: MacroSnap;
  /** what it closes: share of the protein gap */
  covers: number;
  fits: boolean;
}

/**
 * Deterministic suggestions to close a protein gap: your staples at their default amounts and
 * leftover batches (portion sized to the gap, capped at what's left). Ranked by protein per kcal,
 * preferring options that fit in the remaining calories.
 */
export function proteinSuggestions(
  left: MacroSnap,
  options: { key: string; label: string; grams: number; macros: MacroSnap; maxGrams?: number | null; scalable?: boolean }[],
  limit = 3,
): ProteinOption[] {
  const gap = left.protein_g;
  if (gap < 10) return [];
  const out: ProteinOption[] = [];
  for (const o of options) {
    if (!(o.macros.protein_g > 0) || !(o.grams > 0)) continue;
    let grams = o.grams;
    let macros = o.macros;
    if (o.scalable) {
      // size the portion to close the gap, within what's left of the batch
      const perGram = scaleSnap(o.macros, 1 / o.grams);
      grams = gap / perGram.protein_g;
      if (o.maxGrams != null) grams = Math.min(grams, o.maxGrams);
      grams = Math.max(25, Math.round(grams / 5) * 5);
      if (o.maxGrams != null) grams = Math.min(grams, o.maxGrams);
      macros = scaleSnap(perGram, grams);
    }
    out.push({ key: o.key, label: o.label, grams, macros, covers: Math.min(1, macros.protein_g / gap), fits: macros.kcal <= Math.max(left.kcal, 0) + 25 });
  }
  const density = (o: ProteinOption) => (o.macros.protein_g * 4) / Math.max(o.macros.kcal, 1);
  return out.sort((a, b) => Number(b.fits) - Number(a.fits) || density(b) - density(a)).slice(0, limit);
}

// ── Weight ───────────────────────────────────────────────────

export interface WeightPoint {
  date: string; // YYYY-MM-DD
  kg: number;
}

/** Average of the weigh-ins in the 7 days ending on `asOf` (inclusive). */
export function weeklyAverage(points: WeightPoint[], asOf: string): number | null {
  const end = new Date(`${asOf}T00:00:00`);
  const start = new Date(end);
  start.setDate(start.getDate() - 6);
  const inWindow = points.filter((p) => {
    const d = new Date(`${p.date}T00:00:00`);
    return d >= start && d <= end;
  });
  if (!inWindow.length) return null;
  return round(inWindow.reduce((s, p) => s + Number(p.kg), 0) / inWindow.length, 2);
}

/** Change in the weekly average vs. the week before (kg/week, negative = losing). */
export function weeklyChange(points: WeightPoint[], asOf: string): number | null {
  const now = weeklyAverage(points, asOf);
  const d = new Date(`${asOf}T00:00:00`);
  d.setDate(d.getDate() - 7);
  const prevIso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const prev = weeklyAverage(points, prevIso);
  if (now == null || prev == null) return null;
  return round(now - prev, 2);
}

// ── Local mirror of the food_logs → batches trigger ─────────

export interface BatchDrawLike {
  batch_id: string | null;
  grams: number | null;
  servings: number | null;
  deleted_at?: string | null;
}

/**
 * How a log change moves batch leftovers (same rules as the food_log_batch_remaining trigger), so the
 * device can update the leftover locally before the server confirms. Positive = returned to the batch.
 */
export function batchDeltas(before: BatchDrawLike | null, after: BatchDrawLike | null): { batchId: string; g: number; s: number }[] {
  const draw = (l: BatchDrawLike | null) => (l && l.batch_id && !l.deleted_at ? { g: l.grams ?? 0, s: l.servings ?? 0 } : { g: 0, s: 0 });
  const o = draw(before);
  const n = draw(after);
  const ob = before?.batch_id ?? null;
  const nb = after?.batch_id ?? null;
  const out: { batchId: string; g: number; s: number }[] = [];
  if (ob && ob !== nb) {
    if (o.g || o.s) out.push({ batchId: ob, g: o.g, s: o.s });
    if (nb && (n.g || n.s)) out.push({ batchId: nb, g: -n.g, s: -n.s });
    return out;
  }
  if (nb && (o.g !== n.g || o.s !== n.s)) out.push({ batchId: nb, g: o.g - n.g, s: o.s - n.s });
  return out;
}

/** Daily targets from calories and protein: 30% of calories from fat, the rest carbs (first-run setup). */
export function splitMacros(kcal: number, protein: number) {
  const fat = Math.round((kcal * 0.3) / 9);
  const carbs = Math.max(0, Math.round((kcal - protein * 4 - fat * 9) / 4));
  return { kcal, protein_g: protein, carbs_g: carbs, fat_g: fat };
}
