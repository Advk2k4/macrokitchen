// Meal plan reads/writes. Reads come from the local mirror; writes go through the outbox (lib/sync/mutate).

import { addDays } from "@/lib/dates";
import { insertRows, newId, restoreRows, softDelete, updateRow, updateRows } from "@/lib/sync/mutate";
import { getDB, type Row } from "@/lib/sync/schema";
import { draftEntries, prepEntries, shiftEntries, type NewEntry, type PlanEntry } from "./engine";

export type { PlanEntry } from "./engine";

export async function listRange(from: string, to: string): Promise<PlanEntry[]> {
  return (await getDB().t("meal_plan_entries").where("date").between(from, to, true, true).toArray()) as unknown as PlanEntry[];
}

/** Add one meal, or one prep spread over several meals (a batch-prep group). */
export async function addMeals(householdId: string, base: Omit<NewEntry, "household_id" | "date" | "slot" | "batch_group_id" | "status" | "batch_id"> & { batch_id?: string | null }, meals: { date: string; slot: string }[]) {
  const rows = prepEntries({ ...base, household_id: householdId }, meals, newId()).map((r) => ({ ...r, batch_id: base.batch_id ?? null }));
  return insertRows<PlanEntry & Row>("meal_plan_entries", rows, rows.length > 1 ? "Plan a prep" : "Plan a meal");
}

export async function updateEntry(id: string, patch: Partial<PlanEntry>) {
  return updateRow<PlanEntry & Row>("meal_plan_entries", id, patch as Partial<PlanEntry & Row>, "Update plan");
}

export async function updateEntries(ids: string[], patch: Partial<PlanEntry>) {
  await updateRows("meal_plan_entries", ids, patch as Record<string, unknown>, "Update plan");
}

/** Soft delete so Undo can bring them back. */
export async function removeEntries(ids: string[]) {
  return softDelete<PlanEntry & Row>("meal_plan_entries", ids, "Remove from plan");
}

export const restoreEntries = (rows: (PlanEntry & Row)[]) => restoreRows("meal_plan_entries", rows, "Undo");

/**
 * The prep got cooked: the cook-day meal is done and every meal in the group now eats from that batch
 * (so the grocery generator stops counting them).
 */
export async function linkBatch(entry: PlanEntry, groupIds: string[], batchId: string) {
  const others = groupIds.filter((id) => id !== entry.id);
  await updateEntry(entry.id, { batch_id: batchId, status: "cooked" });
  if (others.length) await updateEntries(others, { batch_id: batchId });
}

/** Copy last week's plan into this one. Returns how many meals were added. */
export async function repeatWeek(householdId: string, fromStart: string, toStart: string): Promise<number> {
  const src = await listRange(fromStart, addDays(fromStart, 6));
  const days = Math.round((Date.parse(toStart) - Date.parse(fromStart)) / 86_400_000);
  const rows = shiftEntries(src, days, newId).map((r) => ({ ...r, household_id: householdId }));
  if (rows.length) await insertRows("meal_plan_entries", rows, "Repeat last week");
  return rows.length;
}

/** Plan an accepted AI draft in one go (repeated recipes become cook-once prep groups). */
export async function addDraft(householdId: string, draft: { date: string; slot: string; recipe_id: string; servings: number }[], forUserIds: string[]) {
  const rows = draftEntries(householdId, draft, forUserIds, newId);
  return insertRows<PlanEntry & Row>("meal_plan_entries", rows, "Plan from a draft");
}
