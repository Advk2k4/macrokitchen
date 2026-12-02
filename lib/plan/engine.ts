// Weekly planner maths: weeks, batch-prep groups, planned macros per person, copying a week.
// Pure functions (see engine.test.ts).

import { addDays, parseIso } from "../dates";
import { round } from "../foods/units";

export type PlanSlot = "breakfast" | "lunch" | "dinner" | "snack";
export type PlanStatus = "planned" | "cooked" | "skipped";

export const PLAN_SLOTS: { id: PlanSlot; label: string }[] = [
  { id: "breakfast", label: "Breakfast" },
  { id: "lunch", label: "Lunch" },
  { id: "dinner", label: "Dinner" },
  { id: "snack", label: "Snack" },
];

export interface PlanEntry {
  id: string;
  household_id: string;
  date: string;
  slot: string;
  recipe_id: string | null;
  batch_id: string | null;
  title: string | null;
  /** servings for the whole meal (everyone in for_user_ids); the grocery generator scales by this */
  servings: number;
  for_user_ids: string[];
  batch_group_id: string | null;
  status: PlanStatus;
}

export type NewEntry = Omit<PlanEntry, "id">;

// ── Weeks ────────────────────────────────────────────────────

/** Monday of the week containing `iso`. */
export function weekStart(iso: string): string {
  const dow = parseIso(iso).getDay(); // 0 = Sunday
  return addDays(iso, -((dow + 6) % 7));
}

export const weekDays = (start: string) => Array.from({ length: 7 }, (_, i) => addDays(start, i));

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Dec 7 – 13", "Dec 28 – Jan 3" */
export function weekLabel(start: string): string {
  const a = parseIso(start);
  const b = parseIso(addDays(start, 6));
  return a.getMonth() === b.getMonth() ? `${MONTHS[a.getMonth()]} ${a.getDate()} – ${b.getDate()}` : `${MONTHS[a.getMonth()]} ${a.getDate()} – ${MONTHS[b.getMonth()]} ${b.getDate()}`;
}

// ── Batch-prep groups ────────────────────────────────────────

/**
 * One prep covering several meals: the same recipe on each (date, slot), sharing a batch_group_id.
 * Sorted by date then slot order, so the first entry is the cook day.
 */
export function prepEntries(
  base: Omit<NewEntry, "date" | "slot" | "batch_group_id" | "status" | "batch_id">,
  meals: { date: string; slot: string }[],
  groupId: string,
): NewEntry[] {
  const uniq = [...new Map(meals.map((m) => [`${m.date}|${m.slot}`, m])).values()].sort(byDateSlot);
  return uniq.map((m) => ({ ...base, date: m.date, slot: m.slot, batch_id: null, status: "planned", batch_group_id: uniq.length > 1 ? groupId : null }));
}

const slotRank = (s: string) => {
  const i = PLAN_SLOTS.findIndex((p) => p.id === s);
  return i < 0 ? PLAN_SLOTS.length : i;
};
export const byDateSlot = (a: { date: string; slot: string }, b: { date: string; slot: string }) => a.date.localeCompare(b.date) || slotRank(a.slot) - slotRank(b.slot);

export interface GroupInfo {
  ids: string[];
  /** entries in date/slot order; [0] is the cook day */
  dates: string[];
  totalServings: number;
  cooked: boolean;
}

/** Summaries of each batch-prep group among `entries` (only groups with 2+ meals). */
export function groupsOf(entries: PlanEntry[]): Map<string, GroupInfo> {
  const by = new Map<string, PlanEntry[]>();
  for (const e of entries) if (e.batch_group_id) by.set(e.batch_group_id, [...(by.get(e.batch_group_id) ?? []), e]);
  const out = new Map<string, GroupInfo>();
  for (const [id, list] of by) {
    if (list.length < 2) continue;
    list.sort(byDateSlot);
    out.set(id, { ids: list.map((e) => e.id), dates: list.map((e) => e.date), totalServings: round(list.reduce((s, e) => s + Number(e.servings || 0), 0), 2), cooked: list.some((e) => !!e.batch_id) });
  }
  return out;
}

/** Position of an entry in its group, e.g. { n: 2, of: 3 }. */
export function groupPos(e: PlanEntry, groups: Map<string, GroupInfo>): { n: number; of: number } | null {
  const g = e.batch_group_id ? groups.get(e.batch_group_id) : undefined;
  if (!g) return null;
  return { n: g.ids.indexOf(e.id) + 1, of: g.ids.length };
}

// ── Macros ───────────────────────────────────────────────────

export interface Per {
  kcal: number;
  protein_g: number;
}

/** Everyone eating this meal (an empty list means just the person who planned it). */
export const eaters = (e: Pick<PlanEntry, "for_user_ids">) => Math.max(1, e.for_user_ids?.length ?? 0);

export const isFor = (e: Pick<PlanEntry, "for_user_ids">, userId: string) => !e.for_user_ids?.length || e.for_user_ids.includes(userId);

/**
 * What one person is planned to eat on `date`: their share (servings ÷ eaters) of each meal, at per-serving
 * macros from the recipe or the leftover batch. Skipped meals and meals without numbers don't count.
 */
export function plannedFor(entries: PlanEntry[], date: string, userId: string, perServing: (e: PlanEntry) => Per | null): Per & { meals: number } {
  let kcal = 0,
    protein = 0,
    meals = 0;
  for (const e of entries) {
    if (e.date !== date || e.status === "skipped" || !isFor(e, userId)) continue;
    meals++;
    const p = perServing(e);
    if (!p) continue;
    const share = Number(e.servings || 0) / eaters(e);
    kcal += p.kcal * share;
    protein += p.protein_g * share;
  }
  return { kcal: Math.round(kcal), protein_g: round(protein, 0), meals };
}

/** Per-serving macros for a cooked batch, when its serving count is known. */
export function batchPerServing(b: { total_kcal: number; total_protein_g: number; servings: number | null }): Per | null {
  const s = Number(b.servings);
  return s > 0 ? { kcal: Number(b.total_kcal) / s, protein_g: Number(b.total_protein_g) / s } : null;
}

// ── Copying ──────────────────────────────────────────────────

/**
 * Repeat a week: shift every entry by `days`, back to planned, without batch links (nothing's cooked yet).
 * Prep groups stay groups, under fresh ids.
 */
export function shiftEntries(entries: PlanEntry[], days: number, newId: () => string): NewEntry[] {
  const groupIds = new Map<string, string>();
  return entries
    .filter((e) => e.status !== "skipped" && !(e.batch_id && !e.recipe_id)) // leftovers from a batch don't repeat
    .map(({ id: _id, ...e }) => {
      void _id;
      let g: string | null = null;
      if (e.batch_group_id) {
        g = groupIds.get(e.batch_group_id) ?? newId();
        groupIds.set(e.batch_group_id, g);
      }
      return { ...e, date: addDays(e.date, days), status: "planned" as const, batch_id: null, batch_group_id: g };
    });
}

/** Cook factor for a planned meal: the whole prep group's servings over the recipe's base servings. */
export function cookFactor(e: PlanEntry, groups: Map<string, GroupInfo>, baseServings: number): number {
  const g = e.batch_group_id ? groups.get(e.batch_group_id) : undefined;
  const servings = g ? g.totalServings : Number(e.servings || 1);
  return round(servings / (baseServings || 1), 3);
}

// ── AI week drafts ───────────────────────────────────────────

/**
 * Rows for an accepted draft. The same recipe planned again within `spanDays` of its first meal becomes one
 * batch-prep group (cook once, eat again), so cooking it from the plan links the later meals as leftovers.
 */
export function draftEntries(
  householdId: string,
  draft: { date: string; slot: string; recipe_id: string; servings: number }[],
  forUserIds: string[],
  newGroupId: () => string,
  spanDays = 2,
): NewEntry[] {
  const sorted = [...draft].sort(byDateSlot);
  const open = new Map<string, { id: string; start: string; size: number }>();
  const groupOf: (string | null)[] = [];
  const groups: { id: string; size: number }[] = [];
  for (const d of sorted) {
    const g = open.get(d.recipe_id);
    const days = g ? (parseIso(d.date).getTime() - parseIso(g.start).getTime()) / 86_400_000 : Infinity;
    if (g && days <= spanDays) {
      g.size++;
      groupOf.push(g.id);
    } else {
      const fresh = { id: newGroupId(), start: d.date, size: 1 };
      open.set(d.recipe_id, fresh);
      groups.push(fresh);
      groupOf.push(fresh.id);
    }
  }
  const size = new Map(groups.map((g) => [g.id, g.size]));
  return sorted.map((d, i) => ({
    household_id: householdId,
    date: d.date,
    slot: d.slot,
    recipe_id: d.recipe_id,
    batch_id: null,
    title: null,
    servings: d.servings,
    for_user_ids: forUserIds,
    batch_group_id: (size.get(groupOf[i]!) ?? 0) > 1 ? groupOf[i] : null,
    status: "planned" as PlanStatus,
  }));
}
