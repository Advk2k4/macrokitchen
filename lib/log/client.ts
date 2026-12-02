"use client";

import { getFoodsByIds } from "@/lib/foods/client";
import type { FoodWithUnits } from "@/lib/foods/types";
import { commit, deleteRow, getEngine, insertRows, newId, softDelete, updateRow, upsertRow } from "@/lib/sync/mutate";
import { getDB, type LocalDB, type Row } from "@/lib/sync/schema";
import type { DayType, NutritionTarget, TrainingDay } from "@/lib/types";
import { batchDeltas, type MacroSnap, type MealSlot, type WeightPoint } from "./engine";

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

// Reads come from the local mirror (lib/sync); call them inside useLiveQuery to re-render on changes.
// Writes apply locally first and sync in the background.

const db = () => getDB();
const nowIso = () => new Date().toISOString();
const round2 = (n: number) => Math.round(n * 100) / 100;

/** Apply the leftovers trigger locally (the server applies it for real when the log syncs). */
async function mirrorBatches(d: LocalDB, before: (Partial<FoodLog> & Row) | null, after: (Partial<FoodLog> & Row) | null) {
  const norm = (l: (Partial<FoodLog> & Row) | null) => (l ? { batch_id: l.batch_id ?? null, grams: l.grams ?? null, servings: l.servings ?? null, deleted_at: l.deleted_at ?? null } : null);
  for (const { batchId, g, s } of batchDeltas(norm(before), norm(after))) {
    const b = (await d.t("batches").get(batchId)) as (Batch & Row) | undefined;
    if (!b) continue;
    await d.t("batches").put({ ...b, remaining_g: b.remaining_g == null && !g ? null : round2((b.remaining_g ?? 0) + g), remaining_servings: b.remaining_servings == null && !s ? null : round2((b.remaining_servings ?? 0) + s) });
  }
}

// ── Logs ─────────────────────────────────────────────────────

export async function getLogs(from: string, to: string = from): Promise<FoodLog[]> {
  const rows = (await db().t("food_logs").where("log_date").between(from, to, true, true).toArray()) as unknown as FoodLog[];
  return rows.sort((a, b) => a.created_at.localeCompare(b.created_at));
}

/** Logs older than the first-sync window load from the server on demand (no-op offline or when already local). */
export async function ensureLogsLoaded(from: string) {
  await getEngine()?.ensureWindow("food_logs", from).catch(() => {});
}

export async function addLogs(userId: string, rows: NewLog[]): Promise<FoodLog[]> {
  if (!rows.length) return [];
  const ts = nowIso();
  const full = rows.map((r, i) => ({
    servings: null, display_qty: null, display_unit: null, combo_id: null, note: null,
    ...r,
    id: newId(),
    user_id: userId,
    // keep the order of a multi-item add stable
    created_at: new Date(Date.parse(ts) + i).toISOString(),
    updated_at: ts,
    deleted_at: null,
  })) as unknown as (FoodLog & Row)[];
  await commit(["food_logs", "batches"], async (d, queue) => {
    for (const r of full) {
      await d.t("food_logs").put(r);
      await mirrorBatches(d, null, r);
      queue({ kind: "insert", table: "food_logs", row: r }, [{ table: "food_logs", id: r.id }], "Log food");
    }
  });
  return full;
}

export async function updateLog(id: string, patch: Partial<FoodLog>): Promise<FoodLog> {
  let out!: FoodLog;
  await commit(["food_logs", "batches"], async (d, queue) => {
    const cur = (await d.t("food_logs").get(id)) as (FoodLog & Row) | undefined;
    if (!cur) throw new Error("That entry no longer exists");
    const next = { ...cur, ...patch, updated_at: nowIso() };
    await d.t("food_logs").put(next);
    await mirrorBatches(d, cur, next);
    queue({ kind: "update", table: "food_logs", id, patch }, [{ table: "food_logs", id }], "Edit entry");
    out = next;
  });
  return out;
}

/** Soft delete so Undo can bring it back (the batch trigger returns the grams either way). Returns the removed rows for Undo. */
export async function deleteLogs(ids: string[]): Promise<FoodLog[]> {
  const removed: FoodLog[] = [];
  const at = nowIso();
  await commit(["food_logs", "batches"], async (d, queue) => {
    for (const id of ids) {
      const cur = (await d.t("food_logs").get(id)) as (FoodLog & Row) | undefined;
      if (!cur) continue;
      removed.push(cur);
      await d.t("food_logs").delete(id);
      await mirrorBatches(d, cur, null);
      queue({ kind: "update", table: "food_logs", id, patch: { deleted_at: at } }, [{ table: "food_logs", id }], "Delete entry");
    }
  });
  return removed;
}

export async function restoreLogs(rows: FoodLog[]) {
  await commit(["food_logs", "batches"], async (d, queue) => {
    for (const r of rows) {
      const back = { ...r, deleted_at: null, updated_at: nowIso() } as FoodLog & Row;
      await d.t("food_logs").put(back);
      await mirrorBatches(d, null, back);
      queue({ kind: "update", table: "food_logs", id: r.id, patch: { deleted_at: null } }, [{ table: "food_logs", id: r.id }], "Undo");
    }
  });
}

// ── Batches ──────────────────────────────────────────────────

export const isActiveBatch = (b: Batch) => (b.cooked_yield_g ? (b.remaining_g ?? 0) > 0.5 : (b.remaining_servings ?? 0) > 0.05);

/** Batches still in the fridge/freezer: weighed with grams left, or unweighed with servings left. */
export async function listActiveBatches(): Promise<Batch[]> {
  const rows = (await db().t("batches").toArray()) as unknown as Batch[];
  return rows
    .filter(isActiveBatch)
    .sort((a, b) => b.cooked_at.localeCompare(a.cooked_at))
    .slice(0, 50);
}

export async function createBatch(b: Omit<Batch, "id" | "cooked_at"> & { cooked_at?: string }): Promise<Batch> {
  const [row] = await insertRows<Batch & Row>("batches", [{ cooked_at: nowIso(), ...b } as Omit<Batch & Row, "id">], "Log a cook");
  return row;
}

export async function updateBatch(id: string, patch: Partial<Batch>): Promise<Batch | undefined> {
  return updateRow<Batch & Row>("batches", id, patch as Partial<Batch & Row>, "Update leftovers");
}

/** "Finished / thrown out": hides it from the leftovers list. Logs keep their snapshots. Returns the row for Undo. */
export async function finishBatch(id: string): Promise<Batch | undefined> {
  const [b] = await softDelete<Batch & Row>("batches", [id], "Finish leftovers");
  return b;
}

export async function setRecipeYieldRatio(recipeId: string, ratio: number | null) {
  await updateRow("recipes", recipeId, { typical_yield_ratio: ratio }, "Update yield");
}

// ── Combos ───────────────────────────────────────────────────

export async function listCombos(): Promise<Combo[]> {
  const d = db();
  const [combos, items] = await Promise.all([d.t("combos").toArray(), d.t("combo_items").toArray()]);
  const foods = await getFoodsByIds([...new Set(items.map((i) => i.food_id as string))]);
  const byFood = new Map(foods.map((f) => [f.id, f]));
  return (combos as unknown as Combo[])
    .map((c) => ({
      ...c,
      combo_items: (items as unknown as ComboItem[])
        .filter((i) => (i as unknown as { combo_id: string }).combo_id === c.id)
        .map((i) => ({ ...i, food: byFood.get(i.food_id)! }))
        .filter((i) => i.food)
        .sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0)),
    }))
    .sort((a, b) => a.sort - b.sort);
}

export async function createCombo(userId: string, name: string, slot: MealSlot | null, items: { food_id: string; grams: number }[], sort: number) {
  const id = newId();
  const ts = nowIso();
  await commit(["combos", "combo_items"], async (d, queue) => {
    const combo = { id, user_id: userId, name, meal_slot: slot, sort, created_at: ts, updated_at: ts, deleted_at: null };
    await d.t("combos").put(combo);
    queue({ kind: "insert", table: "combos", row: combo }, [{ table: "combos", id }], "Save combo");
    for (const [i, it] of items.entries()) {
      const row = { id: newId(), user_id: userId, combo_id: id, food_id: it.food_id, grams: it.grams, sort: i, created_at: ts, updated_at: ts, deleted_at: null };
      await d.t("combo_items").put(row);
      queue({ kind: "insert", table: "combo_items", row }, [{ table: "combo_items", id: row.id }], "Save combo");
    }
  });
  return id;
}

/** Hard delete; the server cascades to the items. */
export async function deleteCombo(id: string) {
  await commit(["combos", "combo_items"], async (d, queue) => {
    await d.t("combos").delete(id);
    await d.t("combo_items").where("combo_id").equals(id).delete();
    queue({ kind: "delete", table: "combos", match: { id } }, [{ table: "combos", id }], "Delete combo");
  });
}

// ── Weight ───────────────────────────────────────────────────

export async function listWeights(sinceIso: string): Promise<(WeightPoint & { id: string })[]> {
  const rows = (await db().t("body_weights").where("date").aboveOrEqual(sinceIso).sortBy("date")) as unknown as { id: string; date: string; kg: number }[];
  return rows.map((w) => ({ id: w.id, date: w.date, kg: Number(w.kg) }));
}

export async function saveWeight(userId: string, date: string, kg: number) {
  await upsertRow("body_weights", { user_id: userId, date, kg }, "Save weight");
}

export async function deleteWeight(userId: string, date: string) {
  const rows = await db().t("body_weights").where("date").equals(date).toArray();
  for (const r of rows.filter((x) => x.user_id === userId)) await deleteRow("body_weights", r.id, "Delete weight");
}

// ── Targets, schedule, day type ──────────────────────────────

export async function getTargets(): Promise<NutritionTarget[]> {
  return (await db().t("nutrition_targets").toArray()) as unknown as NutritionTarget[];
}

export async function saveTarget(id: string, patch: Pick<NutritionTarget, "kcal" | "protein_g" | "carbs_g" | "fat_g">) {
  await updateRow("nutrition_targets", id, patch, "Save targets");
}

export async function getSchedule(): Promise<TrainingDay[]> {
  return (await db().t("training_schedule").orderBy("weekday").toArray()) as unknown as TrainingDay[];
}

export async function setScheduleDay(userId: string, weekday: number, dayType: DayType) {
  await upsertRow("training_schedule", { user_id: userId, weekday, day_type: dayType }, "Update schedule");
}

export async function getOverride(date: string): Promise<DayType | null> {
  const r = await db().t("day_overrides").where("date").equals(date).first();
  return (r?.day_type as DayType) ?? null;
}

export async function setOverride(userId: string, date: string, dayType: DayType | null) {
  const cur = (await db().t("day_overrides").where("date").equals(date).toArray()).filter((r) => r.user_id === userId);
  if (dayType === null) {
    for (const r of cur) await deleteRow("day_overrides", r.id, "Reset day type");
  } else {
    await upsertRow("day_overrides", { user_id: userId, date, day_type: dayType }, "Set day type");
  }
}

/** Day-type overrides in a date range (inclusive), date → type. */
export async function listOverrides(from: string, to: string): Promise<Record<string, DayType>> {
  const rows = await db().t("day_overrides").where("date").between(from, to, true, true).toArray();
  return Object.fromEntries(rows.map((r) => [r.date as string, r.day_type as DayType]));
}
