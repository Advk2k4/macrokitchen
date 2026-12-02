// Grocery engines: list generation from planned meals, purchase-unit rounding, grouping, restock-on-check.
// Pure functions (see engine.test.ts).

import { round } from "../foods/units";
import { estimateExpiry, type Location, type PantryLike, type StockStatus } from "../pantry/engine";

export interface GFood {
  id: string;
  name: string;
  category: string | null;
  default_store: string;
  pantry_mode: "exact" | "status";
  shelf_life?: Record<string, number | null | undefined> | null;
  food_units?: { unit: string; grams: number; is_purchase_unit: boolean }[];
}

export interface GItem {
  id: string;
  food_id: string | null;
  name: string;
  qty_g: number | null;
  display_qty: number | null;
  display_unit: string | null;
  store: string;
  category: string;
  source: "plan" | "manual" | "out_of_stock" | "ai";
  source_recipe_id: string | null;
  checked: boolean;
  restock_on_check: boolean;
  note: string | null;
}

/** Store aisle order for categories (roughly how a shop is walked). */
export const GROCERY_CATEGORIES = [
  "Produce",
  "Meat & Seafood",
  "Eggs & Dairy",
  "Grains & Dal",
  "Spices & Masalas",
  "Sauces & Condiments",
  "Oils & Fats",
  "Nuts & Seeds",
  "Baking",
  "Protein & Supplements",
  "Frozen",
  "Snacks",
  "Beverages",
  "Household",
  "Other",
] as const;

const catRank = (c: string) => {
  const i = (GROCERY_CATEGORIES as readonly string[]).indexOf(c);
  return i < 0 ? GROCERY_CATEGORIES.length : i;
};

// ── Purchase units ───────────────────────────────────────────

/**
 * Round a need up to what you can buy: whole purchase units when the food has one (eggs → dozens,
 * chicken → ~1 kg packs), otherwise grams rounded up to 10 g (50 g above 500 g).
 */
export function roundToPurchase(food: Pick<GFood, "food_units"> | null, grams: number): { qty_g: number; display_qty: number | null; display_unit: string | null } {
  const buy = food?.food_units?.find((u) => u.is_purchase_unit && u.grams > 0);
  if (buy) {
    const n = Math.max(1, Math.ceil(grams / buy.grams - 0.05)); // 5% slack: 1.03 packs is still 1 pack
    return { qty_g: round(n * buy.grams, 1), display_qty: n, display_unit: buy.unit };
  }
  const step = grams > 500 ? 50 : 10;
  return { qty_g: Math.max(step, Math.ceil(grams / step) * step), display_qty: null, display_unit: null };
}

/** "2 × dozen · 1.2 kg", "450 g", "" */
export function qtyText(i: Pick<GItem, "qty_g" | "display_qty" | "display_unit">): string {
  const g = i.qty_g == null ? "" : i.qty_g >= 1000 ? `${round(i.qty_g / 1000, 2)} kg` : `${round(i.qty_g)} g`;
  if (i.display_qty && i.display_unit) return `${round(i.display_qty, 2)} × ${i.display_unit}${g ? ` · ${g}` : ""}`;
  return g;
}

// ── Generator ────────────────────────────────────────────────

export interface PlanEntry {
  recipe_id: string | null;
  /** set once the meal's batch is cooked: nothing left to buy for it */
  batch_id?: string | null;
  servings: number;
  status: "planned" | "cooked" | "skipped";
  date: string;
}

export interface PlanRecipe {
  id: string;
  title: string;
  base_servings: number;
  recipe_ingredients: { name: string; food_id: string | null; raw_grams: number | null; optional?: boolean }[];
}

export interface Planned {
  food_id: string | null;
  name: string;
  /** grams still to buy after pantry stock; null for untracked / Have-Low-Out items */
  needG: number | null;
  recipeIds: string[];
}

/**
 * Collect planned meals in [from, to], scale each recipe by servings, add up raw grams per food, then subtract
 * pantry stock (exact grams; Have/Low/Out items are skipped when Have, listed when Low/Out or missing).
 */
export function plannedNeeds(
  entries: PlanEntry[],
  recipes: PlanRecipe[],
  pantry: PantryLike[],
  foods: Map<string, Pick<GFood, "pantry_mode">>,
  from: string,
  to: string,
): Planned[] {
  const byId = new Map(recipes.map((r) => [r.id, r]));
  const need = new Map<string, Planned>();
  for (const e of entries) {
    if (e.status !== "planned" || e.date < from || e.date > to || !e.recipe_id || e.batch_id) continue;
    const r = byId.get(e.recipe_id);
    if (!r) continue;
    const k = (e.servings || 1) / (r.base_servings || 1);
    for (const ing of r.recipe_ingredients) {
      if (ing.optional) continue;
      const key = ing.food_id ?? `name:${ing.name.trim().toLowerCase()}`;
      const cur = need.get(key) ?? { food_id: ing.food_id, name: ing.name, needG: ing.food_id ? 0 : null, recipeIds: [] };
      if (cur.needG != null) cur.needG += Number(ing.raw_grams ?? 0) * k;
      if (!cur.recipeIds.includes(r.id)) cur.recipeIds.push(r.id);
      need.set(key, cur);
    }
  }

  const stock = new Map<string, number>();
  const status = new Map<string, StockStatus | null>();
  for (const p of pantry) {
    if (!p.food_id) continue;
    if (p.qty_g != null) stock.set(p.food_id, (stock.get(p.food_id) ?? 0) + Math.max(0, p.qty_g));
    else status.set(p.food_id, p.status === "have" || status.get(p.food_id) === "have" ? "have" : p.status);
  }

  const out: Planned[] = [];
  for (const n of need.values()) {
    if (!n.food_id) {
      out.push(n);
      continue;
    }
    const mode = foods.get(n.food_id)?.pantry_mode ?? "exact";
    if (mode === "status" || !(n.needG! > 0)) {
      // spices / "to taste": only when you're low or out (or have never tracked it)
      if (status.get(n.food_id) === "have" || (stock.get(n.food_id) ?? 0) > 0) continue;
      out.push({ ...n, needG: null });
      continue;
    }
    const left = n.needG! - (stock.get(n.food_id) ?? 0);
    if (left > 0.5) out.push({ ...n, needG: round(left, 1) });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

export interface ListChanges {
  inserts: Omit<GItem, "id" | "checked">[];
  updates: { id: string; patch: Partial<GItem> }[];
  deletes: string[];
}

/**
 * Merge generated needs into the current list. Earlier unchecked plan rows are replaced (unless
 * `replacePlan: false`, used when adding one recipe); other rows for the same food are kept and raised to the
 * needed amount instead of duplicated.
 */
export function mergePlanned(planned: Planned[], list: GItem[], foods: Map<string, GFood>, opts: { replacePlan?: boolean } = {}): ListChanges {
  const replace = opts.replacePlan ?? true;
  const open = list.filter((i) => !i.checked);
  const changes: ListChanges = { inserts: [], updates: [], deletes: replace ? open.filter((i) => i.source === "plan").map((i) => i.id) : [] };
  const keep = replace ? open.filter((i) => i.source !== "plan") : open;
  for (const p of planned) {
    const food = p.food_id ? foods.get(p.food_id) : undefined;
    const qty = p.needG != null ? roundToPurchase(food ?? null, p.needG) : { qty_g: null, display_qty: null, display_unit: null };
    const same = keep.find((i) => (p.food_id ? i.food_id === p.food_id : !i.food_id && i.name.toLowerCase() === p.name.toLowerCase()));
    if (same) {
      if (qty.qty_g != null && (same.qty_g ?? 0) < qty.qty_g) changes.updates.push({ id: same.id, patch: qty });
      continue;
    }
    changes.inserts.push({
      food_id: p.food_id,
      name: food?.name ?? p.name,
      ...qty,
      store: food?.default_store ?? "regular",
      category: food?.category ?? "Other",
      source: "plan",
      source_recipe_id: p.recipeIds.length === 1 ? p.recipeIds[0] : null,
      restock_on_check: true,
      note: null,
    });
  }
  return changes;
}

// ── Grouping ─────────────────────────────────────────────────

export interface StoreLike {
  id: string;
  name: string;
  kind: string;
  sort: number;
}

/** An item's store value is a default kind ("indian" / "regular") or a custom store's id. */
export function storeFor(value: string, stores: StoreLike[]): StoreLike | null {
  return stores.find((s) => s.id === value) ?? stores.find((s) => s.kind === value) ?? null;
}

export interface StoreGroup<T> {
  key: string;
  label: string;
  categories: { category: string; items: T[] }[];
  count: number;
}

/** Group by store (in the household's store order), then category (aisle order), then name. */
export function groupList<T extends Pick<GItem, "store" | "category" | "name">>(items: T[], stores: StoreLike[]): StoreGroup<T>[] {
  const groups = new Map<string, { store: StoreLike | null; label: string; items: T[] }>();
  for (const i of items) {
    const s = storeFor(i.store, stores);
    const key = s?.id ?? i.store;
    const g = groups.get(key) ?? { store: s, label: s?.name ?? (i.store === "indian" ? "Indian Grocery" : i.store === "regular" ? "Regular Grocery" : i.store), items: [] };
    g.items.push(i);
    groups.set(key, g);
  }
  return [...groups.entries()]
    .sort(([, a], [, b]) => (a.store?.sort ?? 99) - (b.store?.sort ?? 99) || a.label.localeCompare(b.label))
    .map(([key, g]) => {
      const cats = new Map<string, T[]>();
      for (const i of g.items) cats.set(i.category || "Other", [...(cats.get(i.category || "Other") ?? []), i]);
      return {
        key,
        label: g.label,
        count: g.items.length,
        categories: [...cats.entries()]
          .sort(([a], [b]) => catRank(a) - catRank(b) || a.localeCompare(b))
          .map(([category, list]) => ({ category, items: list.sort((a, b) => a.name.localeCompare(b.name)) })),
      };
    });
}

// ── Restock on check ─────────────────────────────────────────

export type Restock =
  | { kind: "update"; id: string; patch: Partial<PantryLike> & { expiry_source?: "auto" } }
  | { kind: "insert"; values: Omit<PantryLike, "id"> & { expiry_source: "auto" } }
  | null;

/**
 * What checking an item off does to the pantry. Bought quantity = the item's grams, else the food's purchase
 * unit (1 dozen eggs, a 907 g tub), else nothing to add. Status foods flip to Have. An emptied lot of the same
 * food is refilled rather than adding a second row.
 */
export function restockFor(item: Pick<GItem, "food_id" | "name" | "qty_g" | "restock_on_check">, food: GFood | null, pantry: PantryLike[], today: string, defaultLocation: Location): Restock {
  if (!item.restock_on_check || !item.food_id || !food) return null;
  const mine = pantry.filter((p) => p.food_id === item.food_id);
  const expiresFor = (location: Location) => estimateExpiry({ location, purchased_on: today, opened_on: null }, food.shelf_life ?? null, food.category);

  if (food.pantry_mode === "status") {
    const existing = mine.find((p) => p.qty_g == null);
    if (existing) return { kind: "update", id: existing.id, patch: { status: "have", purchased_on: today, opened_on: null, expires_on: expiresFor(existing.location), expiry_source: "auto" } };
    return { kind: "insert", values: { food_id: item.food_id, name: food.name, location: defaultLocation, qty_g: null, status: "have", purchased_on: today, opened_on: null, expires_on: expiresFor(defaultLocation), expiry_source: "auto" } };
  }

  const bought = item.qty_g ?? food.food_units?.find((u) => u.is_purchase_unit)?.grams ?? null;
  if (!bought) return null;
  const empty = mine.find((p) => p.qty_g != null && p.qty_g <= 0.5);
  if (empty) {
    return { kind: "update", id: empty.id, patch: { qty_g: round(bought, 1), status: null, purchased_on: today, opened_on: null, expires_on: expiresFor(empty.location), expiry_source: "auto" } };
  }
  return {
    kind: "insert",
    values: { food_id: item.food_id, name: food.name, location: defaultLocation, qty_g: round(bought, 1), status: null, purchased_on: today, opened_on: null, expires_on: expiresFor(defaultLocation), expiry_source: "auto" },
  };
}
