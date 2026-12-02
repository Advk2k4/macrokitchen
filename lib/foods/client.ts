"use client";

import { commit, insertRows, newId, putLocal, softDelete, updateRow, deleteRow } from "@/lib/sync/mutate";
import { getDB, type Row } from "@/lib/sync/schema";
import type { Food, FoodUnit, FoodWithUnits } from "./types";

// Reads come from the local mirror (lib/sync); call them inside useLiveQuery to re-render on changes.

export interface Staple {
  id: string;
  user_id: string;
  food_id: string;
  default_amount_g: number;
  default_unit: string | null;
  sort: number;
  food: FoodWithUnits;
}

type FoodRow = Food & Row;
type UnitRow = FoodUnit & Row;

function sanitize(q: string): string[] {
  return q
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, " ")
    .split(/\s+/)
    .filter((w) => w.length > 0)
    .slice(0, 5);
}

/** Attach units to foods (one indexed query). */
export async function withUnits(foods: Food[]): Promise<FoodWithUnits[]> {
  if (!foods.length) return [];
  const units = (await getDB().t<UnitRow>("food_units").where("food_id").anyOf(foods.map((f) => f.id)).toArray()) as FoodUnit[];
  const by = new Map<string, FoodUnit[]>();
  for (const u of units) by.set(u.food_id!, [...(by.get(u.food_id!) ?? []), u]);
  return foods.map((f) => ({ ...f, food_units: by.get(f.id) ?? [] }));
}

/** Search saved foods (yours, household, seeded and previously imported). Every word must appear in the name or brand. */
export async function searchSavedFoods(q: string): Promise<FoodWithUnits[]> {
  const words = sanitize(q);
  if (!words.length) return [];
  const all = (await getDB().t<FoodRow>("foods").toArray()) as Food[];
  const hits = all.filter((f) => {
    const hay = `${f.name} ${f.brand ?? ""}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
  const first = words[0];
  const score = (f: Food) =>
    (f.household_id ? 8 : 0) +
    (f.source === "seed" ? 4 : 0) +
    (f.verified ? 2 : 0) +
    (f.name.toLowerCase().startsWith(first) ? 3 : 0) -
    f.name.length / 100;
  return withUnits(hits.sort((a, b) => score(b) - score(a)).slice(0, 40));
}

export async function getFood(id: string): Promise<FoodWithUnits | null> {
  const f = (await getDB().t<FoodRow>("foods").get(id)) as Food | undefined;
  return f ? (await withUnits([f]))[0] : null;
}

export async function getFoodsByIds(ids: string[]): Promise<FoodWithUnits[]> {
  if (!ids.length) return [];
  const rows = (await getDB().t<FoodRow>("foods").bulkGet(ids)).filter(Boolean) as Food[];
  const full = await withUnits(rows);
  const byId = new Map(full.map((f) => [f.id, f]));
  return ids.map((id) => byId.get(id)).filter(Boolean) as FoodWithUnits[];
}

/** Household foods with these barcodes, or global ones */
export async function getFoodByBarcode(code: string): Promise<FoodWithUnits | null> {
  const rows = (await getDB().t<FoodRow>("foods").where("barcode").equals(code).toArray()) as Food[];
  const f = rows.sort((a, b) => Number(!!b.household_id) - Number(!!a.household_id))[0];
  return f ? (await withUnits([f]))[0] : null;
}

/** Store a food the server just saved (USDA / OFF import) so it's searchable offline right away. */
export async function cacheFood(f: FoodWithUnits) {
  const { food_units, ...food } = f;
  await putLocal("foods", [food as FoodRow]);
  await putLocal("food_units", (food_units ?? []).filter((u) => u.id) as UnitRow[]);
}

export async function getStaples(): Promise<Staple[]> {
  const db = getDB();
  const rows = (await db.t("staples").toArray()) as unknown as Omit<Staple, "food">[];
  const foods = await getFoodsByIds([...new Set(rows.map((s) => s.food_id))]);
  const byId = new Map(foods.map((f) => [f.id, f]));
  return rows
    .map((s) => ({ ...s, food: byId.get(s.food_id)! }))
    .filter((s) => s.food)
    .sort((a, b) => a.sort - b.sort);
}

export async function addStaple(userId: string, food: Food, grams: number, unit: string | null, sort: number) {
  await insertRows("staples", [{ user_id: userId, food_id: food.id, default_amount_g: grams, default_unit: unit, sort }], "Add staple");
}

export async function updateStaple(id: string, grams: number, unit: string | null) {
  await updateRow("staples", id, { default_amount_g: grams, default_unit: unit }, "Update staple");
}

export async function removeStaple(id: string) {
  await deleteRow("staples", id, "Remove staple");
}

export type FoodDraft = Omit<Food, "id" | "household_id" | "source" | "source_ref" | "verified" | "updated_at"> & {
  units: Pick<FoodUnit, "unit" | "grams" | "is_purchase_unit">[];
  /** new foods only: "ai_label" when the values were read from a label photo (and checked, so verified) */
  source?: "custom" | "ai_label";
  verified?: boolean;
};

/** Create or update a household food (custom, or a copy of a global one). Units are replaced wholesale. */
export async function saveHouseholdFood(householdId: string, draft: FoodDraft, existingId?: string): Promise<FoodWithUnits> {
  const { units, source, verified, ...fields } = draft;
  const id = existingId ?? newId();
  const now = new Date().toISOString();
  const clean = units
    .filter((u) => u.unit.trim() && u.grams > 0)
    .map((u) => ({ id: newId(), food_id: id, household_id: householdId, unit: u.unit.trim(), grams: u.grams, is_purchase_unit: u.is_purchase_unit, created_at: now, updated_at: now, deleted_at: null }));
  await commit(["foods", "food_units"], async (db, queue) => {
    const foods = db.t<FoodRow>("foods");
    if (existingId) {
      const cur = await foods.get(id);
      await foods.put({ ...(cur as FoodRow), ...fields, updated_at: now });
      queue({ kind: "update", table: "foods", id, patch: fields }, [{ table: "foods", id }], "Save food");
      const old = await db.t("food_units").where("food_id").equals(id).toArray();
      for (const u of old) {
        await db.t("food_units").delete(u.id);
        queue({ kind: "delete", table: "food_units", match: { id: u.id } }, [{ table: "food_units", id: u.id }], "Save food");
      }
    } else {
      const row = { ...fields, id, household_id: householdId, source: source ?? "custom", source_ref: null, verified: verified ?? false, created_at: now, updated_at: now, deleted_at: null } as FoodRow;
      await foods.put(row);
      queue({ kind: "insert", table: "foods", row }, [{ table: "foods", id }], "Save food");
    }
    for (const u of clean) {
      await db.t("food_units").put(u);
      queue({ kind: "insert", table: "food_units", row: u }, [{ table: "food_units", id: u.id }], "Save food");
    }
  });
  return (await getFood(id))!;
}

export async function deleteHouseholdFood(id: string) {
  await softDelete("foods", [id], "Delete food");
}
