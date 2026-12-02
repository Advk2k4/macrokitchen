"use client";

import { getFoodsByIds } from "@/lib/foods/client";
import { getSupabase } from "@/lib/supabase/client";
import { commit, newId, restoreRows, softDelete, updateRow } from "@/lib/sync/mutate";
import { getDB, type Row } from "@/lib/sync/schema";
import type { Recipe, RecipeDraft, RecipeIngredient, RecipeVersion, RecipeWithIngredients } from "./types";

// Recipes and ingredients come from the local mirror (call inside useLiveQuery). Versions are online-only.

type IngRow = Omit<RecipeIngredient, "food"> & Row & { recipe_id: string };

async function attach(recipes: Recipe[]): Promise<RecipeWithIngredients[]> {
  if (!recipes.length) return [];
  const d = getDB();
  const ings = (await d.t("recipe_ingredients").where("recipe_id").anyOf(recipes.map((r) => r.id)).toArray()) as unknown as IngRow[];
  const foods = await getFoodsByIds([...new Set(ings.map((i) => i.food_id).filter(Boolean) as string[])]);
  const byFood = new Map(foods.map((f) => [f.id, f]));
  const byRecipe = new Map<string, RecipeIngredient[]>();
  for (const i of ings) byRecipe.set(i.recipe_id, [...(byRecipe.get(i.recipe_id) ?? []), { ...i, food: i.food_id ? (byFood.get(i.food_id) ?? null) : null }]);
  return recipes.map((r) => ({
    ...r,
    base_servings: Number(r.base_servings) || 1,
    steps: Array.isArray(r.steps) ? r.steps : [],
    equipment: r.equipment ?? [],
    tags: r.tags ?? [],
    recipe_ingredients: (byRecipe.get(r.id) ?? []).sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0)),
  }));
}

/** All household recipes with ingredients + foods, most recently edited first. */
export async function listRecipes(): Promise<RecipeWithIngredients[]> {
  const rows = (await getDB().t("recipes").toArray()) as unknown as Recipe[];
  return attach(rows.sort((a, b) => b.updated_at.localeCompare(a.updated_at)));
}

export async function getRecipe(id: string): Promise<RecipeWithIngredients | null> {
  const r = (await getDB().t("recipes").get(id)) as unknown as Recipe | undefined;
  return r ? (await attach([r]))[0] : null;
}

function ingredientPayload(list: (RecipeIngredient & { id: string })[]) {
  return list.map(({ id, food_id, name, raw_grams, display_qty, display_unit, ingredient_group, optional, note }) => ({
    id,
    food_id,
    name,
    raw_grams,
    display_qty,
    display_unit,
    ingredient_group,
    optional,
    note,
  }));
}

/**
 * Saves recipe + ingredients locally, and queues the save_recipe RPC (one transaction on the server,
 * which also writes the version snapshot). Works offline; the id is generated here for new recipes.
 */
export async function saveRecipe(householdId: string, draft: RecipeDraft, existingId?: string, reason?: string): Promise<string> {
  const { ingredients, ...recipe } = draft;
  const id = existingId ?? newId();
  const now = new Date().toISOString();
  const ings = ingredients.filter((i) => i.name.trim()).map((i) => ({ ...i, id: i.id ?? newId() }));
  await commit(["recipes", "recipe_ingredients"], async (d, queue) => {
    const cur = (await d.t("recipes").get(id)) as unknown as Recipe | undefined;
    const row = { ...(cur ?? { created_at: now, created_by: null }), ...recipe, title: recipe.title.trim(), id, household_id: householdId, updated_at: now, deleted_at: null };
    await d.t("recipes").put(row as unknown as Row);
    const old = (await d.t("recipe_ingredients").where("recipe_id").equals(id).toArray()) as unknown as IngRow[];
    const keep = new Set(ings.map((i) => i.id));
    const removed = old.filter((o) => !keep.has(o.id));
    await d.t("recipe_ingredients").bulkDelete(removed.map((o) => o.id));
    await d.t("recipe_ingredients").bulkPut(
      ings.map(({ food: _f, ...i }, idx) => {
        void _f;
        return { ...i, name: i.name.trim(), household_id: householdId, recipe_id: id, sort: idx + 1, updated_at: now, created_at: now, deleted_at: null } as unknown as Row;
      }),
    );
    queue(
      { kind: "rpc", fn: "save_recipe", args: { p_household_id: householdId, p_recipe: recipe, p_ingredients: ingredientPayload(ings), p_id: id, p_reason: reason ?? null } },
      [{ table: "recipes", id }, ...ings.map((i) => ({ table: "recipe_ingredients" as const, id: i.id })), ...removed.map((o) => ({ table: "recipe_ingredients" as const, id: o.id }))],
      "Save recipe",
    );
  });
  return id;
}

export function draftFrom(r: RecipeWithIngredients): RecipeDraft {
  const rest: Record<string, unknown> = { ...r };
  for (const k of ["id", "household_id", "created_by", "created_at", "updated_at", "deleted_at", "recipe_ingredients"]) delete rest[k];
  const ingredients = r.recipe_ingredients.map((i) => {
    const x: Record<string, unknown> = { ...i };
    for (const k of ["recipe_id", "household_id", "created_at", "updated_at", "deleted_at"]) delete x[k];
    return x as unknown as RecipeIngredient;
  });
  return { ...(rest as Omit<RecipeDraft, "ingredients">), ingredients };
}

export async function duplicateRecipe(householdId: string, r: RecipeWithIngredients): Promise<string> {
  const draft = draftFrom(r);
  const ingredients = draft.ingredients.map((i) => ({ ...i, id: undefined }));
  return saveRecipe(householdId, { ...draft, ingredients, title: `${r.title} (copy)`, cover_photo_id: null }, undefined, `Copied from “${r.title}”`);
}

/** Soft delete; returns the removed row for Undo. */
export async function deleteRecipe(id: string): Promise<Recipe | undefined> {
  const [r] = await softDelete<Recipe & Row>("recipes", [id], "Delete recipe");
  return r;
}

export async function restoreDeletedRecipe(r: Recipe) {
  await restoreRows("recipes", [r as Recipe & Row], "Undo");
}

export async function listVersions(recipeId: string): Promise<RecipeVersion[]> {
  const { data, error } = await getSupabase()
    .from("recipe_versions")
    .select("id, recipe_id, snapshot, changed_by, reason, created_at")
    .eq("recipe_id", recipeId)
    .order("created_at", { ascending: false })
    .limit(50);
  if (error) throw error;
  return (data as RecipeVersion[]) ?? [];
}

/** Restores an older version by saving it as a new version (history is never rewritten). */
export async function restoreVersion(householdId: string, current: Recipe, v: RecipeVersion) {
  const recipe = { ...v.snapshot.recipe, cover_photo_id: current.cover_photo_id } as Omit<RecipeDraft, "ingredients">;
  const when = new Date(v.created_at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  return saveRecipe(
    householdId,
    { ...recipe, ingredients: v.snapshot.ingredients.map((i) => ({ ...i, food: null })) },
    current.id,
    `Restored version from ${when}`,
  );
}

/** Cover photo is presentation only, so it doesn't create a recipe version. */
export async function setCoverPhoto(recipeId: string, photoId: string | null) {
  await updateRow("recipes", recipeId, { cover_photo_id: photoId }, "Set cover photo");
}
