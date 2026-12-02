"use client";

import { getFoodsByIds } from "@/lib/foods/client";
import { commit, newId } from "@/lib/sync/mutate";
import { getDB, type Row } from "@/lib/sync/schema";

// M5 only adds to the list (pantry ran out, "add missing" from Cook With What I Have). The Grocery screen is M6.

export interface GroceryItem {
  id: string;
  household_id: string;
  food_id: string | null;
  name: string;
  qty_g: number | null;
  store: string;
  category: string;
  source: "plan" | "manual" | "out_of_stock" | "ai";
  checked: boolean;
}

export async function listOpenGrocery(): Promise<GroceryItem[]> {
  return ((await getDB().t("grocery_items").toArray()) as unknown as GroceryItem[]).filter((g) => !g.checked);
}

/**
 * Add items to the household list, de-duplicated by food against unchecked items (quantities add up).
 * Store and category come from the food. Returns how many new rows were added.
 */
export async function addToGrocery(
  householdId: string,
  items: { name: string; food_id: string | null; qty_g?: number | null }[],
  source: GroceryItem["source"],
): Promise<number> {
  const foods = await getFoodsByIds([...new Set(items.map((i) => i.food_id).filter(Boolean) as string[])]);
  const byId = new Map(foods.map((f) => [f.id, f]));
  let added = 0;
  await commit(["grocery_items"], async (d, queue) => {
    const open = ((await d.t("grocery_items").toArray()) as unknown as (GroceryItem & Row)[]).filter((g) => !g.checked);
    const now = new Date().toISOString();
    for (const it of items) {
      const existing = open.find((g) => (it.food_id ? g.food_id === it.food_id : g.name.toLowerCase() === it.name.toLowerCase()));
      if (existing) {
        if (it.qty_g) {
          const qty_g = Math.round((existing.qty_g ?? 0) + it.qty_g);
          existing.qty_g = qty_g;
          await d.t("grocery_items").put({ ...existing, qty_g, updated_at: now });
          queue({ kind: "update", table: "grocery_items", id: existing.id, patch: { qty_g } }, [{ table: "grocery_items", id: existing.id }], "Add to grocery list");
        }
        continue;
      }
      const f = it.food_id ? byId.get(it.food_id) : undefined;
      const row = {
        id: newId(),
        household_id: householdId,
        food_id: it.food_id,
        name: f?.name ?? it.name,
        qty_g: it.qty_g ? Math.round(it.qty_g) : null,
        store: f?.default_store ?? "regular",
        category: f?.category ?? "Other",
        source,
        checked: false,
        restock_on_check: true,
        photo_ids: [],
        created_at: now,
        updated_at: now,
        deleted_at: null,
      };
      await d.t("grocery_items").put(row);
      open.push(row as unknown as GroceryItem & Row);
      queue({ kind: "insert", table: "grocery_items", row }, [{ table: "grocery_items", id: row.id }], "Add to grocery list");
      added++;
    }
  });
  return added;
}
