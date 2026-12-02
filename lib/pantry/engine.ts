// Pantry engines: expiry estimator, cook deduction, and "Cook With What I Have". Pure functions (see engine.test.ts).

import { shelfLifeFor } from "../foods/categorize";
import type { ShelfLife } from "../foods/types";
import { divideMacros, defaultAnchorIndex, recipeTotals, type EngineFood, type EngineIngredient } from "../recipes/engine";
import { round, type Macros } from "../foods/units";
import { addDays } from "../dates";

export type Location = "fridge" | "freezer" | "pantry";
export type StockStatus = "have" | "low" | "out";

export interface PantryLike {
  id: string;
  food_id: string | null;
  name: string;
  location: Location;
  qty_g: number | null;
  status: StockStatus | null;
  purchased_on: string | null;
  opened_on: string | null;
  expires_on: string | null;
}

/** Where a food usually lives: by its shelf-life data, else by category. */
export function defaultLocation(food: { shelf_life?: ShelfLife | null; category?: string | null }): Location {
  const s = food.shelf_life;
  if (s?.fridge != null) return "fridge";
  if (s?.freezer != null && s.pantry == null) return "freezer";
  if (s?.pantry != null) return "pantry";
  return ["Meat & Seafood", "Eggs & Dairy", "Produce"].includes(food.category ?? "") ? "fridge" : "pantry";
}

// ── Expiry ───────────────────────────────────────────────────

const daysBetween = (fromIso: string, toIso: string) => {
  const [a, b] = [fromIso, toIso].map((s) => {
    const [y, m, d] = s.split("-").map(Number);
    return Date.UTC(y, m - 1, d);
  });
  return Math.round((b - a) / 86_400_000);
};

/** Shelf life for a location: the food's own value, else its category default. null = keeps indefinitely / unknown. */
export function shelfDays(shelf: ShelfLife | null | undefined, category: string | null | undefined, location: Location): number | null {
  const own = shelf?.[location];
  if (own != null) return own;
  const cat = shelfLifeFor(category ?? "Other")[location];
  return cat ?? null;
}

/**
 * expires = purchased + shelf_life[location]; opening shortens it to opened + shelf_life.opened (whichever is sooner).
 * Freezer ignores "opened". Returns null when there's no sensible estimate.
 */
export function estimateExpiry(
  item: { location: Location; purchased_on: string | null; opened_on: string | null },
  shelf: ShelfLife | null | undefined,
  category: string | null | undefined,
): string | null {
  const days = shelfDays(shelf, category, item.location);
  let out = item.purchased_on && days != null ? addDays(item.purchased_on, days) : null;
  const openedDays = shelf?.opened ?? shelfLifeFor(category ?? "Other").opened ?? null;
  if (item.opened_on && openedDays != null && item.location !== "freezer") {
    const o = addDays(item.opened_on, openedDays);
    if (!out || o < out) out = o;
  }
  return out;
}

/** Days until expiry (negative = expired). null when there's no date. */
export function daysLeft(expires: string | null | undefined, today: string): number | null {
  return expires ? daysBetween(today, expires) : null;
}

export function expiryLabel(d: number | null): string | null {
  if (d == null) return null;
  if (d < 0) return `expired ${-d} d ago`;
  if (d === 0) return "use today";
  if (d === 1) return "1 day left";
  if (d <= 30) return `${d} days left`;
  if (d <= 120) return `${Math.round(d / 7)} wk left`;
  return `${Math.round(d / 30)} mo left`;
}

/** Sooner first; undated last. Freezer stock after fridge/pantry at the same date. */
export function byExpiry<T extends { expires_on: string | null; location?: Location }>(a: T, b: T): number {
  if (a.expires_on && b.expires_on && a.expires_on !== b.expires_on) return a.expires_on < b.expires_on ? -1 : 1;
  if (!!a.expires_on !== !!b.expires_on) return a.expires_on ? -1 : 1;
  return Number(a.location === "freezer") - Number(b.location === "freezer");
}

/** Item counts as in stock (exact: some grams; status: have/low). */
export function inStock(i: Pick<PantryLike, "qty_g" | "status">): boolean {
  if (i.qty_g != null) return i.qty_g > 0.5;
  return i.status === "have" || i.status === "low";
}

// ── Deduction ────────────────────────────────────────────────

export interface DeductionSource {
  itemId: string;
  location: Location;
  before: number;
  take: number;
  after: number;
}

export interface DeductionLine {
  name: string;
  food_id: string;
  grams: number;
  sources: DeductionSource[];
  /** grams used that weren't in the pantry */
  shortfall: number;
}

/**
 * For each ingredient used, take its grams from matching exact-quantity pantry items, soonest expiry first.
 * Ingredients you don't track (no matching item, or Have/Low/Out-only items like spices) are left out.
 */
export function planDeduction(used: { name: string; food_id: string | null; grams: number }[], pantry: PantryLike[]): DeductionLine[] {
  const left = new Map(pantry.map((p) => [p.id, p.qty_g ?? 0]));
  const lines: DeductionLine[] = [];
  // merge repeated foods (e.g. oil in marinade + oil for frying)
  const merged = new Map<string, { name: string; grams: number }>();
  for (const u of used) {
    if (!u.food_id || !(u.grams > 0)) continue;
    const m = merged.get(u.food_id);
    merged.set(u.food_id, { name: m?.name ?? u.name, grams: (m?.grams ?? 0) + u.grams });
  }
  for (const [food_id, { name, grams }] of merged) {
    const lots = pantry.filter((p) => p.food_id === food_id && p.qty_g != null).sort(byExpiry);
    if (!lots.length) continue;
    let need = grams;
    const sources: DeductionSource[] = [];
    for (const lot of lots) {
      const before = left.get(lot.id) ?? 0;
      if (before <= 0) continue;
      const take = Math.min(before, need);
      if (take <= 0) break;
      sources.push({ itemId: lot.id, location: lot.location, before, take: round(take, 1), after: round(before - take, 1) });
      left.set(lot.id, before - take);
      need -= take;
    }
    // used more than we had: still clamp the first lot to 0 so the pantry shows it's gone
    if (!sources.length) {
      const lot = lots[0];
      sources.push({ itemId: lot.id, location: lot.location, before: 0, take: 0, after: 0 });
    }
    lines.push({ name, food_id, grams: round(grams, 1), sources, shortfall: round(Math.max(0, need), 1) });
  }
  return lines;
}

/** New pantry values after taking grams: clamped at 0, and an empty item is marked low (offer it for the grocery list). */
export function afterTake(qty: number | null, take: number): { qty_g: number; status: StockStatus | null; depleted: boolean } {
  const next = round(Math.max(0, (qty ?? 0) - take), 1);
  return { qty_g: next, status: next <= 0.5 ? "low" : null, depleted: next <= 0.5 };
}

// ── Cook With What I Have ────────────────────────────────────

export interface MatchIngredient extends EngineIngredient {
  food_id: string | null;
  food: (EngineFood & { id?: string; pantry_mode?: "exact" | "status" }) | null;
}

export interface MatchRecipe {
  id: string;
  title: string;
  effort: "lazy" | "chef";
  prep_min: number | null;
  cook_min: number | null;
  equipment: string[];
  base_servings: number;
  recipe_ingredients: MatchIngredient[];
}

export interface Missing {
  name: string;
  food_id: string | null;
  needG: number;
  haveG: number;
}

export interface Match<R extends MatchRecipe = MatchRecipe> {
  recipe: R;
  /** batch scale so the main protein matches what you have (1 when you have enough or it isn't tracked) */
  factor: number;
  anchorName: string | null;
  /** 0..1 share of tracked ingredients you have enough of */
  coverage: number;
  missing: Missing[];
  /** ingredients that would use up something expiring within 2 days */
  expiring: string[];
  perServing: Macros;
  /** per serving vs what's left today */
  fits: boolean;
  overKcal: number;
  score: number;
}

export interface MatchFilters {
  effort?: "lazy" | "chef" | null;
  maxMin?: number | null;
  equipment?: string | null;
}

const URGENT_DAYS = 2;

/**
 * Ranks saved recipes by what's in the pantry (no AI): coverage of tracked ingredients, a bonus for using up
 * things that expire soon, and whether a serving fits today's remaining kcal/protein. When the main protein is
 * in stock in a smaller amount, the recipe is scaled to it ("I have 300 g chicken").
 */
export function rankRecipes<R extends MatchRecipe>(
  recipes: R[],
  pantry: PantryLike[],
  left: { kcal: number; protein_g: number } | null,
  today: string,
  filters: MatchFilters = {},
): Match<R>[] {
  const stockG = new Map<string, number>();
  const statusHave = new Set<string>();
  const soonest = new Map<string, number>();
  for (const p of pantry) {
    if (!p.food_id) continue;
    if (p.qty_g != null) stockG.set(p.food_id, (stockG.get(p.food_id) ?? 0) + Math.max(0, p.qty_g));
    else if (p.status === "have" || p.status === "low") statusHave.add(p.food_id);
    const d = inStock(p) ? daysLeft(p.expires_on, today) : null;
    if (d != null) soonest.set(p.food_id, Math.min(soonest.get(p.food_id) ?? Infinity, d));
  }

  const out: Match<R>[] = [];
  for (const r of recipes) {
    if (filters.effort && r.effort !== filters.effort) continue;
    const mins = (r.prep_min ?? 0) + (r.cook_min ?? 0);
    if (filters.maxMin && (mins === 0 || mins > filters.maxMin)) continue;
    if (filters.equipment && !r.equipment.includes(filters.equipment)) continue;

    const ings = r.recipe_ingredients.filter((i) => !i.optional);
    // anchor scaling: only when the main protein is tracked by grams and you have less than the recipe needs
    const ai = defaultAnchorIndex(ings);
    const anchor = ai >= 0 ? ings[ai] : null;
    let factor = 1;
    if (anchor?.food_id && stockG.has(anchor.food_id)) {
      const have = stockG.get(anchor.food_id)!;
      const need = Number(anchor.raw_grams);
      if (have > 0 && need > 0 && have < need) factor = round(Math.max(0.25, have / need), 2);
    }

    let counted = 0;
    let ok = 0;
    const missing: Missing[] = [];
    const expiring: string[] = [];
    for (const i of ings) {
      if (!i.food_id) continue;
      const need = Number(i.raw_grams ?? 0) * factor;
      const have = stockG.get(i.food_id) ?? 0;
      if (i.food?.pantry_mode === "status" || !(need > 0)) {
        // spices, "to taste": count them when marked Have/Low; an unmarked spice never blocks a match
        const marked = statusHave.has(i.food_id) || have > 0;
        if (marked) {
          counted++;
          ok++;
        } else if (i.food?.macro_relevant !== false) {
          counted++;
          missing.push({ name: i.name, food_id: i.food_id, needG: round(need), haveG: 0 });
        }
        continue;
      }
      counted++;
      if (have + 0.5 >= need) ok++;
      else missing.push({ name: i.name, food_id: i.food_id, needG: round(need), haveG: round(have) });
      const d = soonest.get(i.food_id);
      if (d != null && d <= URGENT_DAYS && have > 0) expiring.push(i.name);
    }
    const coverage = counted ? ok / counted : 0;

    const { totals } = recipeTotals(ings);
    const perServing = divideMacros(totals, r.base_servings || 1);
    const overKcal = left ? Math.round(perServing.kcal - left.kcal) : 0;
    const fits = !!left && overKcal <= 25;
    const proteinBonus = left && left.protein_g > 0 ? Math.min(1, perServing.protein_g / left.protein_g) : 0;

    const score = coverage * 100 + expiring.length * 15 + (fits ? 10 : 0) + proteinBonus * 5 - missing.length * 2;
    out.push({ recipe: r, factor, anchorName: factor !== 1 ? (anchor?.name ?? null) : null, coverage, missing, expiring, perServing, fits, overKcal, score });
  }
  return out.sort((a, b) => b.score - a.score);
}
