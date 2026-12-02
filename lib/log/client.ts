"use client";

import { getSupabase } from "@/lib/supabase/client";
import type { FoodWithUnits } from "@/lib/foods/types";
import type { DayType, NutritionTarget, TrainingDay } from "@/lib/types";
import type { MacroSnap, MealSlot, WeightPoint } from "./engine";

export interface FoodLog extends MacroSnap {
  id: string;
  user_id: string;
  log_date: string;
  meal_slot: MealSlot;
  kind: "food" | "batch" | "combo" | "quick";
  food_id: string | null;
  batch_id: string | null;
  combo_id: string | null;
  name: string;
  grams: number | null;
  servings: number | null;
  display_qty: number | null;
  display_unit: string | null;
  note: string | null;
  created_at: string;
}

export type NewLog = Omit<FoodLog, "id" | "user_id" | "created_at" | "servings" | "display_qty" | "display_unit" | "combo_id" | "note"> &
  Partial<Pick<FoodLog, "servings" | "display_qty" | "display_unit" | "combo_id" | "note">>;

export interface Batch {
  id: string;
  household_id: string;
  recipe_id: string | null;
  cooked_by: string | null;
  name: string;
  cooked_at: string;
  scale_factor: number;
  ingredients_snapshot: { name: string; food_id: string | null; raw_grams: number | null }[];
  total_kcal: number;
  total_protein_g: number;
  total_carbs_g: number;
  total_fat_g: number;
  cooked_yield_g: number | null;
  remaining_g: number | null;
  servings: number | null;
  remaining_servings: number | null;
  location: "fridge" | "freezer" | "pantry";
  expires_on: string | null;
}

export interface ComboItem {
  id?: string;
  food_id: string;
  grams: number;
  sort?: number;
  food: FoodWithUnits;
}
export interface Combo {
  id: string;
  name: string;
  meal_slot: MealSlot | null;
  sort: number;
  combo_items: ComboItem[];
}

const num = (v: unknown) => (v == null ? null : Number(v));

function normLog(r: FoodLog): FoodLog {
  return {
    ...r,
    kcal: Number(r.kcal),
    protein_g: Number(r.protein_g),
    carbs_g: Number(r.carbs_g),
    fat_g: Number(r.fat_g),
    grams: num(r.grams),
    servings: num(r.servings),
    display_qty: num(r.display_qty),
  };
}

function normBatch(b: Batch): Batch {
  return {
    ...b,
    scale_factor: Number(b.scale_factor),
    total_kcal: Number(b.total_kcal),
    total_protein_g: Number(b.total_protein_g),
    total_carbs_g: Number(b.total_carbs_g),
    total_fat_g: Number(b.total_fat_g),
    cooked_yield_g: num(b.cooked_yield_g),
    remaining_g: num(b.remaining_g),
    servings: num(b.servings),
    remaining_servings: num(b.remaining_servings),
  };
}

const sb = () => getSupabase();

// ── Logs ─────────────────────────────────────────────────────

export async function getLogs(from: string, to: string = from): Promise<FoodLog[]> {
  const { data, error } = await sb()
    .from("food_logs")
    .select("*")
    .gte("log_date", from)
    .lte("log_date", to)
    .is("deleted_at", null)
    .order("created_at");
  if (error) throw error;
  return ((data as FoodLog[]) ?? []).map(normLog);
}

export async function addLogs(userId: string, rows: NewLog[]): Promise<FoodLog[]> {
  if (!rows.length) return [];
  const { data, error } = await sb()
    .from("food_logs")
    .insert(rows.map((r) => ({ ...r, user_id: userId })))
    .select("*");
  if (error) throw error;
  return ((data as FoodLog[]) ?? []).map(normLog);
}

export async function updateLog(id: string, patch: Partial<FoodLog>): Promise<FoodLog> {
  const { data, error } = await sb().from("food_logs").update(patch).eq("id", id).select("*").single();
  if (error) throw error;
  return normLog(data as FoodLog);
}

/** Soft delete so Undo can bring it back (the batch trigger returns the grams either way). */
export async function deleteLogs(ids: string[]) {
  const { error } = await sb().from("food_logs").update({ deleted_at: new Date().toISOString() }).in("id", ids);
  if (error) throw error;
}

export async function restoreLogs(ids: string[]) {
  const { error } = await sb().from("food_logs").update({ deleted_at: null }).in("id", ids);
  if (error) throw error;
}

// ── Batches ──────────────────────────────────────────────────

/** Batches still in the fridge/freezer: weighed with grams left, or unweighed with servings left. */
export async function listActiveBatches(): Promise<Batch[]> {
  const { data, error } = await sb().from("batches").select("*").is("deleted_at", null).order("cooked_at", { ascending: false }).limit(50);
  if (error) throw error;
  return ((data as Batch[]) ?? []).map(normBatch).filter((b) => (b.cooked_yield_g ? (b.remaining_g ?? 0) > 0.5 : (b.remaining_servings ?? 0) > 0.05));
}

export async function createBatch(b: Omit<Batch, "id" | "cooked_at"> & { cooked_at?: string }): Promise<Batch> {
  const { data, error } = await sb().from("batches").insert(b).select("*").single();
  if (error) throw error;
  return normBatch(data as Batch);
}

export async function updateBatch(id: string, patch: Partial<Batch>): Promise<Batch> {
  const { data, error } = await sb().from("batches").update(patch).eq("id", id).select("*").single();
  if (error) throw error;
  return normBatch(data as Batch);
}

/** "Finished / thrown out": hides it from the leftovers list. Logs keep their snapshots. */
export async function finishBatch(id: string) {
  const { error } = await sb().from("batches").update({ deleted_at: new Date().toISOString() }).eq("id", id);
  if (error) throw error;
}

export async function setRecipeYieldRatio(recipeId: string, ratio: number | null) {
  const { error } = await sb().from("recipes").update({ typical_yield_ratio: ratio }).eq("id", recipeId);
  if (error) throw error;
}

// ── Combos ───────────────────────────────────────────────────

export async function listCombos(): Promise<Combo[]> {
  const { data, error } = await sb()
    .from("combos")
    .select("*, combo_items(*, food:foods(*, food_units(*)))")
    .is("deleted_at", null)
    .order("sort");
  if (error) throw error;
  return ((data as Combo[]) ?? []).map((c) => ({
    ...c,
    combo_items: [...c.combo_items].filter((i) => i.food).sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0)).map((i) => ({ ...i, grams: Number(i.grams) })),
  }));
}

export async function createCombo(userId: string, name: string, slot: MealSlot | null, items: { food_id: string; grams: number }[], sort: number) {
  const { data, error } = await sb().from("combos").insert({ user_id: userId, name, meal_slot: slot, sort }).select("id").single();
  if (error) throw error;
  const { error: e2 } = await sb()
    .from("combo_items")
    .insert(items.map((it, i) => ({ ...it, user_id: userId, combo_id: data.id, sort: i })));
  if (e2) {
    await sb().from("combos").delete().eq("id", data.id);
    throw e2;
  }
  return data.id as string;
}

export async function deleteCombo(id: string) {
  const { error } = await sb().from("combos").delete().eq("id", id);
  if (error) throw error;
}

// ── Weight ───────────────────────────────────────────────────

export async function listWeights(sinceIso: string): Promise<(WeightPoint & { id: string })[]> {
  const { data, error } = await sb().from("body_weights").select("id, date, kg").gte("date", sinceIso).is("deleted_at", null).order("date");
  if (error) throw error;
  return ((data as { id: string; date: string; kg: number }[]) ?? []).map((w) => ({ ...w, kg: Number(w.kg) }));
}

export async function saveWeight(userId: string, date: string, kg: number) {
  const { error } = await sb().from("body_weights").upsert({ user_id: userId, date, kg, deleted_at: null }, { onConflict: "user_id,date" });
  if (error) throw error;
}

export async function deleteWeight(userId: string, date: string) {
  const { error } = await sb().from("body_weights").delete().eq("user_id", userId).eq("date", date);
  if (error) throw error;
}

// ── Targets, schedule, day type ──────────────────────────────

export async function getTargets(): Promise<NutritionTarget[]> {
  const { data, error } = await sb().from("nutrition_targets").select("*").is("deleted_at", null);
  if (error) throw error;
  return (data as NutritionTarget[]) ?? [];
}

export async function saveTarget(id: string, patch: Pick<NutritionTarget, "kcal" | "protein_g" | "carbs_g" | "fat_g">) {
  const { error } = await sb().from("nutrition_targets").update(patch).eq("id", id);
  if (error) throw error;
}

export async function getSchedule(): Promise<TrainingDay[]> {
  const { data, error } = await sb().from("training_schedule").select("*").is("deleted_at", null).order("weekday");
  if (error) throw error;
  return (data as TrainingDay[]) ?? [];
}

export async function setScheduleDay(userId: string, weekday: number, dayType: DayType) {
  const { error } = await sb().from("training_schedule").upsert({ user_id: userId, weekday, day_type: dayType, deleted_at: null }, { onConflict: "user_id,weekday" });
  if (error) throw error;
}

export async function getOverride(date: string): Promise<DayType | null> {
  const { data } = await sb().from("day_overrides").select("day_type").eq("date", date).is("deleted_at", null).maybeSingle();
  return (data?.day_type as DayType) ?? null;
}

export async function setOverride(userId: string, date: string, dayType: DayType | null) {
  const q =
    dayType === null
      ? sb().from("day_overrides").delete().eq("user_id", userId).eq("date", date)
      : sb().from("day_overrides").upsert({ user_id: userId, date, day_type: dayType, deleted_at: null }, { onConflict: "user_id,date" });
  const { error } = await q;
  if (error) throw error;
}
