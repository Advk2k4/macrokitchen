import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { GFood } from "@/lib/grocery/engine";
import type { PantryLike } from "@/lib/pantry/engine";
import { bestMatch, searchTerms } from "./match";

// Shared server helpers for AI routes: a user-scoped context, error-checked queries and food lookups.

export interface ToolCtx {
  db: SupabaseClient;
  userId: string;
  householdId: string;
  today: string;
}

export type FoodRow = GFood & { kcal: number; protein_g: number; carbs_g: number; fat_g: number; fiber_g: number; macro_relevant: boolean; density_g_per_ml: number | null; must_weigh?: boolean };
export type Pantry = PantryLike & { household_id: string };

export const n = (v: unknown) => (v == null ? null : Number(v));

export async function must<T>(p: PromiseLike<{ data: T | null; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await p;
  if (error) throw new Error(error.message);
  return data as T;
}

export async function logAction(ctx: ToolCtx, action: string, table: string, rowId: string, before: unknown, after: unknown): Promise<string> {
  const row = await must(ctx.db.from("action_log").insert({ user_id: ctx.userId, actor: "ai", action, table_name: table, row_id: rowId, before, after }).select("id").single());
  return (row as unknown as { id: string }).id;
}

/** Insert / update a row and record it for Undo. */
export async function insertLogged(ctx: ToolCtx, action: string, table: string, values: Record<string, unknown>) {
  const row = (await must(ctx.db.from(table).insert(values).select().single())) as Record<string, unknown> & { id: string };
  return { row, actionId: await logAction(ctx, action, table, row.id, null, row) };
}
export async function updateLogged(ctx: ToolCtx, action: string, table: string, before: Record<string, unknown> & { id: string }, patch: Record<string, unknown>) {
  const row = (await must(ctx.db.from(table).update(patch).eq("id", before.id).select().single())) as Record<string, unknown> & { id: string };
  return { row, actionId: await logAction(ctx, action, table, row.id, before, row) };
}

// ── Lookups ──────────────────────────────────────────────────

const safeTerm = (t: string) => t.replace(/[^a-z0-9-]/g, "");

export async function findFoods(ctx: ToolCtx, query: string): Promise<FoodRow[]> {
  const terms = searchTerms(query).map(safeTerm).filter((t) => t.length > 1);
  if (!terms.length) return [];
  const data = await must(
    ctx.db
      .from("foods")
      .select("*, food_units(*)")
      .or(terms.map((t) => `name.ilike.%${t}%`).join(","))
      .is("deleted_at", null)
      .limit(60),
  );
  return ((data ?? []) as FoodRow[]).map((f) => ({ ...f, kcal: Number(f.kcal), protein_g: Number(f.protein_g), carbs_g: Number(f.carbs_g), fat_g: Number(f.fat_g), fiber_g: Number(f.fiber_g ?? 0) }));
}

export async function matchFood(ctx: ToolCtx, name: string): Promise<FoodRow | null> {
  return bestMatch(name, await findFoods(ctx, name));
}

