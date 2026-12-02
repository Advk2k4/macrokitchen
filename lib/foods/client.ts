"use client";

import { getSupabase } from "@/lib/supabase/client";
import type { Food, FoodUnit, FoodWithUnits } from "./types";

export interface Staple {
  id: string;
  user_id: string;
  food_id: string;
  default_amount_g: number;
  default_unit: string | null;
  sort: number;
  food: FoodWithUnits;
}

const SELECT = "*, food_units(*)";

function sanitize(q: string): string[] {
  return q
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, " ")
    .split(/\s+/)
    .filter((w) => w.length > 0)
    .slice(0, 5);
}

/** Search saved foods (yours, household, seeded and previously imported). Every word must appear in the name or brand. */
export async function searchSavedFoods(q: string): Promise<FoodWithUnits[]> {
  const words = sanitize(q);
  if (!words.length) return [];
  let query = getSupabase().from("foods").select(SELECT).is("deleted_at", null).limit(40);
  for (const w of words) query = query.or(`name.ilike.%${w}%,brand.ilike.%${w}%`);
  const { data, error } = await query;
  if (error) throw error;
  const first = words[0];
  const score = (f: Food) =>
    (f.household_id ? 8 : 0) +
    (f.source === "seed" ? 4 : 0) +
    (f.verified ? 2 : 0) +
    (f.name.toLowerCase().startsWith(first) ? 3 : 0) -
    f.name.length / 100;
  return ((data as FoodWithUnits[]) ?? []).sort((a, b) => score(b) - score(a));
}

export async function getFood(id: string): Promise<FoodWithUnits | null> {
  const { data } = await getSupabase().from("foods").select(SELECT).eq("id", id).maybeSingle();
  return (data as FoodWithUnits) ?? null;
}

export async function getStaples(): Promise<Staple[]> {
  const { data, error } = await getSupabase()
    .from("staples")
    .select("*, food:foods(*, food_units(*))")
    .is("deleted_at", null)
    .order("sort");
  if (error) throw error;
  return ((data as Staple[]) ?? []).filter((s) => s.food);
}

export async function addStaple(userId: string, food: Food, grams: number, unit: string | null, sort: number) {
  const { error } = await getSupabase()
    .from("staples")
    .insert({ user_id: userId, food_id: food.id, default_amount_g: grams, default_unit: unit, sort });
  if (error) throw error;
}

export async function updateStaple(id: string, grams: number, unit: string | null) {
  const { error } = await getSupabase().from("staples").update({ default_amount_g: grams, default_unit: unit }).eq("id", id);
  if (error) throw error;
}

export async function removeStaple(id: string) {
  const { error } = await getSupabase().from("staples").delete().eq("id", id);
  if (error) throw error;
}

export type FoodDraft = Omit<Food, "id" | "household_id" | "source" | "source_ref" | "verified" | "updated_at"> & {
  units: Pick<FoodUnit, "unit" | "grams" | "is_purchase_unit">[];
};

/** Create or update a household food (custom, or a copy of a global one). */
export async function saveHouseholdFood(householdId: string, draft: FoodDraft, existingId?: string): Promise<FoodWithUnits> {
  const sb = getSupabase();
  const { units, ...fields } = draft;
  let id = existingId;
  if (id) {
    const { error } = await sb.from("foods").update(fields).eq("id", id);
    if (error) throw error;
    await sb.from("food_units").delete().eq("food_id", id);
  } else {
    const { data, error } = await sb
      .from("foods")
      .insert({ ...fields, household_id: householdId, source: "custom", verified: false })
      .select("id")
      .single();
    if (error) throw error;
    id = data.id as string;
  }
  const clean = units.filter((u) => u.unit.trim() && u.grams > 0);
  if (clean.length) {
    const { error } = await sb
      .from("food_units")
      .insert(clean.map((u) => ({ ...u, unit: u.unit.trim(), food_id: id, household_id: householdId })));
    if (error) throw error;
  }
  return (await getFood(id!))!;
}

export async function deleteHouseholdFood(id: string) {
  const { error } = await getSupabase().from("foods").update({ deleted_at: new Date().toISOString() }).eq("id", id);
  if (error) throw error;
}

export async function getFoodsByIds(ids: string[]): Promise<FoodWithUnits[]> {
  if (!ids.length) return [];
  const { data, error } = await getSupabase().from("foods").select(SELECT).in("id", ids).is("deleted_at", null);
  if (error) throw error;
  const byId = new Map(((data as FoodWithUnits[]) ?? []).map((f) => [f.id, f]));
  return ids.map((id) => byId.get(id)).filter(Boolean) as FoodWithUnits[];
}
