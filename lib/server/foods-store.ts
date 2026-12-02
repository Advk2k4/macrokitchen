import "server-only";
import type { FoodCandidate, FoodWithUnits } from "@/lib/foods/types";
import { adminClient } from "./supabase";

const SELECT = "*, food_units(*)";

/** Save an external food into the shared global cache (once), returning it with units. */
export async function saveCandidate(c: FoodCandidate): Promise<FoodWithUnits> {
  const admin = adminClient();
  const { data: existing } = await admin
    .from("foods")
    .select(SELECT)
    .is("household_id", null)
    .eq("source", c.source)
    .eq("source_ref", c.source_ref)
    .maybeSingle();
  if (existing) return existing as FoodWithUnits;

  const { units, data_type: _dataType, ...row } = c;
  void _dataType;
  const { data: food, error } = await admin
    .from("foods")
    .insert({ ...row, household_id: null, macro_relevant: true, must_weigh: false, pantry_mode: "exact" })
    .select("*")
    .single();
  if (error) {
    // Lost a race with a concurrent import: read the winner
    if (error.code === "23505") return saveCandidate(c);
    throw error;
  }
  if (units.length) {
    const { error: uerr } = await admin
      .from("food_units")
      .insert(units.map((u) => ({ ...u, food_id: food.id, household_id: null })));
    if (uerr) throw uerr;
  }
  const { data: full } = await admin.from("foods").select(SELECT).eq("id", food.id).single();
  return full as FoodWithUnits;
}
