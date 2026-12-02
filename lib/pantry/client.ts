"use client";

import { getFoodsByIds } from "@/lib/foods/client";
import type { Food, FoodWithUnits } from "@/lib/foods/types";
import { isoDate } from "@/lib/dates";
import { commit, insertRows, softDelete, updateRow } from "@/lib/sync/mutate";
import { getDB, type Row } from "@/lib/sync/schema";
import { afterTake, estimateExpiry, type DeductionLine, type Location, type PantryLike, type StockStatus } from "./engine";

// Reads come from the local mirror (call inside useLiveQuery); writes sync in the background.

export interface PantryItem extends PantryLike {
  household_id: string;
  expiry_source: "auto" | "manual";
  created_at: string;
  food: FoodWithUnits | null;
}

type ItemRow = Omit<PantryItem, "food"> & Row;

export async function listPantry(): Promise<PantryItem[]> {
  const rows = (await getDB().t("pantry_items").toArray()) as unknown as Omit<PantryItem, "food">[];
  const foods = await getFoodsByIds([...new Set(rows.map((r) => r.food_id).filter(Boolean) as string[])]);
  const byId = new Map(foods.map((f) => [f.id, f]));
  return rows.map((r) => ({ ...r, food: r.food_id ? (byId.get(r.food_id) ?? null) : null }));
}

/** Where a food usually lives: the fridge if it has a fridge shelf life, the freezer if only that, else the pantry. */
export function defaultLocation(food: Pick<Food, "shelf_life" | "category">): Location {
  const s = food.shelf_life;
  if (s?.fridge != null) return "fridge";
  if (s?.freezer != null && s.pantry == null) return "freezer";
  if (s?.pantry != null) return "pantry";
  return ["Meat & Seafood", "Eggs & Dairy", "Produce"].includes(food.category ?? "") ? "fridge" : "pantry";
}

export interface NewPantryItem {
  location: Location;
  qty_g: number | null;
  status: StockStatus | null;
  purchased_on: string;
  /** set to override the estimate */
  expires_on?: string | null;
}

export async function addPantryItem(householdId: string, food: FoodWithUnits, v: NewPantryItem): Promise<PantryItem> {
  const auto = estimateExpiry({ location: v.location, purchased_on: v.purchased_on, opened_on: null }, food.shelf_life, food.category);
  const manual = v.expires_on != null && v.expires_on !== auto;
  const [row] = await insertRows<ItemRow>(
    "pantry_items",
    [
      {
        household_id: householdId,
        food_id: food.id,
        name: food.name,
        location: v.location,
        qty_g: food.pantry_mode === "status" ? null : v.qty_g,
        status: food.pantry_mode === "status" ? (v.status ?? "have") : null,
        purchased_on: v.purchased_on,
        opened_on: null,
        expires_on: manual ? v.expires_on! : auto,
        expiry_source: manual ? "manual" : "auto",
      } as Omit<ItemRow, "id">,
    ],
    "Add to pantry",
  );
  return { ...(row as unknown as PantryItem), food };
}

/**
 * Edit an item. Moving it, changing the purchase date or opening it re-estimates the expiry,
 * unless you set the date yourself.
 */
export async function updatePantryItem(item: PantryItem, patch: Partial<Pick<PantryItem, "location" | "qty_g" | "status" | "purchased_on" | "opened_on" | "expires_on" | "expiry_source">>) {
  const next = { ...item, ...patch };
  const datesChanged = "location" in patch || "purchased_on" in patch || "opened_on" in patch;
  if (patch.expiry_source === "auto" || (datesChanged && next.expiry_source === "auto" && !("expires_on" in patch))) {
    patch = { ...patch, expiry_source: "auto", expires_on: estimateExpiry(next, item.food?.shelf_life, item.food?.category) };
  }
  await updateRow("pantry_items", item.id, patch as Partial<Row>, "Update pantry");
}

/** Soft delete, so Undo (restoreRows) can bring it back. */
export async function removePantryItem(id: string) {
  await softDelete("pantry_items", [id], "Remove from pantry");
}

export const todayIso = () => isoDate(new Date());

/** Apply the confirmed deduction sheet. Returns the items that ran out (offer them for the grocery list). */
export async function applyDeduction(lines: DeductionLine[]): Promise<{ itemId: string; food_id: string; name: string }[]> {
  const depleted: { itemId: string; food_id: string; name: string }[] = [];
  await commit(["pantry_items"], async (d, queue) => {
    for (const line of lines) {
      for (const s of line.sources) {
        const cur = (await d.t("pantry_items").get(s.itemId)) as ItemRow | undefined;
        if (!cur) continue;
        const take = s === line.sources[line.sources.length - 1] ? s.take + line.shortfall : s.take;
        const next = afterTake(cur.qty_g, take);
        const patch: Record<string, unknown> = { qty_g: next.qty_g };
        if (next.status) patch.status = next.status;
        await d.t("pantry_items").put({ ...cur, ...patch, updated_at: new Date().toISOString() });
        queue({ kind: "update", table: "pantry_items", id: cur.id, patch }, [{ table: "pantry_items", id: cur.id }], "Update pantry");
        if (next.depleted) depleted.push({ itemId: cur.id, food_id: line.food_id, name: cur.name });
      }
    }
  });
  return depleted;
}
