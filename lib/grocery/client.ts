"use client";

import { getFoodsByIds } from "@/lib/foods/client";
import type { FoodWithUnits } from "@/lib/foods/types";
import { defaultLocation, listPantry } from "@/lib/pantry/client";
import { commit, deleteRow, insertRows, newId, softDelete, updateRow } from "@/lib/sync/mutate";
import { getDB, type Row } from "@/lib/sync/schema";
import { isoDate } from "@/lib/dates";
import { mergePlanned, plannedNeeds, restockFor, type GFood, type GItem, type ListChanges, type PlanEntry, type PlanRecipe, type StoreLike } from "./engine";

// Reads come from the local mirror (call inside useLiveQuery). Everything works offline and syncs live,
// so a household shares one list and sees each other's checks.

export interface GroceryItem extends GItem {
  household_id: string;
  checked_by: string | null;
  checked_at: string | null;
  created_at: string;
}
export type GroceryWithFood = GroceryItem & { food: FoodWithUnits | null };
export type Store = StoreLike & { household_id: string };

type ItemRow = GroceryItem & Row;
const nowIso = () => new Date().toISOString();

export async function listGrocery(): Promise<GroceryWithFood[]> {
  const rows = (await getDB().t("grocery_items").toArray()) as unknown as GroceryItem[];
  const foods = await getFoodsByIds([...new Set(rows.map((r) => r.food_id).filter(Boolean) as string[])]);
  const byId = new Map(foods.map((f) => [f.id, f]));
  return rows.map((r) => ({ ...r, food: r.food_id ? (byId.get(r.food_id) ?? null) : null }));
}

export async function listOpenGrocery(): Promise<GroceryItem[]> {
  return ((await getDB().t("grocery_items").toArray()) as unknown as GroceryItem[]).filter((g) => !g.checked);
}

export async function listStores(): Promise<Store[]> {
  return ((await getDB().t("stores").toArray()) as unknown as Store[]).sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name));
}

function baseRow(householdId: string, it: Partial<GItem> & { name: string }, food?: FoodWithUnits | null): ItemRow {
  const now = nowIso();
  return {
    id: newId(),
    household_id: householdId,
    food_id: it.food_id ?? food?.id ?? null,
    name: food?.name ?? it.name.trim(),
    qty_g: it.qty_g ?? null,
    display_qty: it.display_qty ?? null,
    display_unit: it.display_unit ?? null,
    store: it.store ?? food?.default_store ?? "regular",
    category: it.category ?? food?.category ?? "Other",
    source: it.source ?? "manual",
    source_recipe_id: it.source_recipe_id ?? null,
    checked: false,
    checked_by: null,
    checked_at: null,
    restock_on_check: it.restock_on_check ?? true,
    note: it.note ?? null,
    photo_ids: [],
    created_at: now,
    updated_at: now,
    deleted_at: null,
  } as unknown as ItemRow;
}

/**
 * Add items to the household list, de-duplicated by food (or name) against unchecked items: quantities add up.
 * Store and category come from the food. Returns how many new rows were added.
 */
export async function addToGrocery(
  householdId: string,
  items: { name: string; food_id: string | null; qty_g?: number | null; note?: string | null }[],
  source: GItem["source"],
): Promise<number> {
  const foods = await getFoodsByIds([...new Set(items.map((i) => i.food_id).filter(Boolean) as string[])]);
  const byId = new Map(foods.map((f) => [f.id, f]));
  let added = 0;
  await commit(["grocery_items"], async (d, queue) => {
    const open = ((await d.t("grocery_items").toArray()) as unknown as ItemRow[]).filter((g) => !g.checked);
    for (const it of items) {
      const existing = open.find((g) => (it.food_id ? g.food_id === it.food_id : !g.food_id && g.name.toLowerCase() === it.name.trim().toLowerCase()));
      if (existing) {
        if (it.qty_g) {
          const qty_g = Math.round((existing.qty_g ?? 0) + it.qty_g);
          existing.qty_g = qty_g;
          await d.t("grocery_items").put({ ...existing, qty_g, display_qty: null, display_unit: null, updated_at: nowIso() });
          queue({ kind: "update", table: "grocery_items", id: existing.id, patch: { qty_g, display_qty: null, display_unit: null } }, [{ table: "grocery_items", id: existing.id }], "Add to grocery list");
        }
        continue;
      }
      const row = baseRow(householdId, { ...it, qty_g: it.qty_g ? Math.round(it.qty_g) : null, source }, it.food_id ? byId.get(it.food_id) : null);
      await d.t("grocery_items").put(row);
      open.push(row);
      queue({ kind: "insert", table: "grocery_items", row }, [{ table: "grocery_items", id: row.id }], "Add to grocery list");
      added++;
    }
  });
  return added;
}

export async function updateGroceryItem(id: string, patch: Partial<GroceryItem>) {
  await updateRow("grocery_items", id, patch as Partial<Row>, "Update grocery item");
}

/** Soft delete, so Undo (restoreRows) can bring the rows back. Returns the removed rows. */
export async function deleteGroceryItems(ids: string[]) {
  return softDelete<Row>("grocery_items", ids, ids.length > 1 ? "Clear list" : "Remove from list");
}

/** What a check did, so Undo can put the pantry back exactly. */
export interface CheckUndo {
  itemId: string;
  pantryInserted?: string;
  pantryBefore?: Row;
}

/**
 * Check an item off. With restock on, the pantry gets the bought amount (a new lot with an estimated expiry,
 * or a refill of the emptied one); status foods flip to Have.
 */
export async function checkItem(item: GroceryWithFood, userId: string): Promise<CheckUndo> {
  const pantry = await listPantry();
  const today = isoDate(new Date());
  const food = item.food;
  const plan = restockFor(item, food as unknown as GFood | null, pantry, today, food ? defaultLocation(food) : "fridge");
  const undo: CheckUndo = { itemId: item.id };
  await commit(["grocery_items", "pantry_items"], async (d, queue) => {
    const patch = { checked: true, checked_by: userId, checked_at: nowIso() };
    const cur = await d.t("grocery_items").get(item.id);
    if (!cur) return;
    await d.t("grocery_items").put({ ...cur, ...patch, updated_at: nowIso() });
    queue({ kind: "update", table: "grocery_items", id: item.id, patch }, [{ table: "grocery_items", id: item.id }], "Check off");
    if (plan?.kind === "insert") {
      const now = nowIso();
      const row = { ...plan.values, id: newId(), household_id: item.household_id, created_at: now, updated_at: now, deleted_at: null } as unknown as Row;
      await d.t("pantry_items").put(row);
      queue({ kind: "insert", table: "pantry_items", row }, [{ table: "pantry_items", id: row.id }], "Restock pantry");
      undo.pantryInserted = row.id;
    } else if (plan?.kind === "update") {
      const before = await d.t("pantry_items").get(plan.id);
      if (before) {
        undo.pantryBefore = before;
        await d.t("pantry_items").put({ ...before, ...plan.patch, updated_at: nowIso() });
        queue({ kind: "update", table: "pantry_items", id: plan.id, patch: plan.patch }, [{ table: "pantry_items", id: plan.id }], "Restock pantry");
      }
    }
  });
  return undo;
}

/** Uncheck. With the Undo info from checkItem, the pantry restock is reversed too. */
export async function uncheckItem(itemId: string, undo?: CheckUndo) {
  await commit(["grocery_items", "pantry_items"], async (d, queue) => {
    const patch = { checked: false, checked_by: null, checked_at: null };
    const cur = await d.t("grocery_items").get(itemId);
    if (cur) {
      await d.t("grocery_items").put({ ...cur, ...patch, updated_at: nowIso() });
      queue({ kind: "update", table: "grocery_items", id: itemId, patch }, [{ table: "grocery_items", id: itemId }], "Uncheck");
    }
    if (undo?.pantryInserted) {
      await d.t("pantry_items").delete(undo.pantryInserted);
      queue({ kind: "delete", table: "pantry_items", match: { id: undo.pantryInserted } }, [{ table: "pantry_items", id: undo.pantryInserted }], "Undo restock");
    } else if (undo?.pantryBefore) {
      const b = undo.pantryBefore;
      const restore = { qty_g: b.qty_g, status: b.status, purchased_on: b.purchased_on, opened_on: b.opened_on, expires_on: b.expires_on, expiry_source: b.expiry_source };
      await d.t("pantry_items").put({ ...b, updated_at: nowIso() });
      queue({ kind: "update", table: "pantry_items", id: b.id, patch: restore }, [{ table: "pantry_items", id: b.id }], "Undo restock");
    }
  });
}

async function applyChanges(householdId: string, changes: ListChanges) {
  const foods = await getFoodsByIds([...new Set(changes.inserts.map((i) => i.food_id).filter(Boolean) as string[])]);
  const byId = new Map(foods.map((f) => [f.id, f]));
  await commit(["grocery_items"], async (d, queue) => {
    for (const id of changes.deletes) {
      await d.t("grocery_items").delete(id);
      queue({ kind: "delete", table: "grocery_items", match: { id } }, [{ table: "grocery_items", id }], "Update list");
    }
    for (const u of changes.updates) {
      const cur = await d.t("grocery_items").get(u.id);
      if (!cur) continue;
      await d.t("grocery_items").put({ ...cur, ...u.patch, updated_at: nowIso() });
      queue({ kind: "update", table: "grocery_items", id: u.id, patch: u.patch }, [{ table: "grocery_items", id: u.id }], "Update list");
    }
    for (const ins of changes.inserts) {
      const row = baseRow(householdId, ins, ins.food_id ? byId.get(ins.food_id) : null);
      await d.t("grocery_items").put(row);
      queue({ kind: "insert", table: "grocery_items", row }, [{ table: "grocery_items", id: row.id }], "Update list");
    }
  });
}

async function needsFor(entries: PlanEntry[], recipeIds: string[], from: string, to: string) {
  const db = getDB();
  const recipes = (await db.t("recipes").bulkGet(recipeIds)).filter(Boolean) as unknown as PlanRecipe[];
  const ings = await db.t("recipe_ingredients").where("recipe_id").anyOf(recipeIds).toArray();
  const withIngs = recipes.map((r) => ({ ...r, recipe_ingredients: ings.filter((i) => i.recipe_id === r.id).map((i) => ({ name: i.name as string, food_id: (i.food_id as string) ?? null, raw_grams: (i.raw_grams as number) ?? null, optional: !!i.optional })) }));
  const pantry = await listPantry();
  const foodIds = [...new Set(ings.map((i) => i.food_id as string).filter(Boolean))];
  const foods = await getFoodsByIds(foodIds);
  const foodMap = new Map(foods.map((f) => [f.id, f as unknown as GFood]));
  return { planned: plannedNeeds(entries, withIngs, pantry, foodMap, from, to), foodMap };
}

/** Planned meals in [from, to] → list (replaces earlier generated rows). Returns rows added / updated. */
export async function generateFromPlan(householdId: string, from: string, to: string): Promise<{ added: number; updated: number; planned: number }> {
  const entries = (await getDB().t("meal_plan_entries").where("date").between(from, to, true, true).toArray()) as unknown as PlanEntry[];
  const recipeIds = [...new Set(entries.map((e) => e.recipe_id).filter(Boolean) as string[])];
  const { planned, foodMap } = await needsFor(entries, recipeIds, from, to);
  const list = (await getDB().t("grocery_items").toArray()) as unknown as GItem[];
  const changes = mergePlanned(planned, list, foodMap);
  await applyChanges(householdId, changes);
  return { added: changes.inserts.length, updated: changes.updates.length, planned: entries.filter((e) => e.status === "planned").length };
}

/** One recipe at a chosen number of servings → list (keeps everything else on it). */
export async function addRecipeToList(householdId: string, recipeId: string, servings: number): Promise<number> {
  const today = isoDate(new Date());
  const { planned, foodMap } = await needsFor([{ recipe_id: recipeId, servings, status: "planned", date: today }], [recipeId], today, today);
  const list = (await getDB().t("grocery_items").toArray()) as unknown as GItem[];
  const changes = mergePlanned(planned, list, foodMap, { replacePlan: false });
  await applyChanges(householdId, changes);
  return changes.inserts.length + changes.updates.length;
}

// ── Stores ───────────────────────────────────────────────────

export async function addStore(householdId: string, name: string, sort: number) {
  await insertRows("stores", [{ household_id: householdId, name: name.trim(), kind: "custom", sort }], "Add store");
}

export async function renameStore(id: string, name: string) {
  await updateRow("stores", id, { name: name.trim() }, "Rename store");
}

/** Custom stores only; their items move to Regular Grocery. */
export async function deleteStore(store: Store) {
  const items = ((await getDB().t("grocery_items").toArray()) as unknown as GroceryItem[]).filter((i) => i.store === store.id);
  for (const i of items) await updateGroceryItem(i.id, { store: "regular" });
  await deleteRow("stores", store.id, "Delete store");
}
