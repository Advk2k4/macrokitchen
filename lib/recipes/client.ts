"use client";

import { getSupabase } from "@/lib/supabase/client";
import type { Recipe, RecipeDraft, RecipeIngredient, RecipeVersion, RecipeWithIngredients } from "./types";

const SELECT = "*, recipe_ingredients(*, food:foods(*, food_units(*)))";

function normalize(r: RecipeWithIngredients): RecipeWithIngredients {
  return {
    ...r,
    base_servings: Number(r.base_servings) || 1,
    typical_yield_ratio: r.typical_yield_ratio == null ? null : Number(r.typical_yield_ratio),
    steps: Array.isArray(r.steps) ? r.steps : [],
    recipe_ingredients: [...(r.recipe_ingredients ?? [])]
      .sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0))
      .map((i) => ({
        ...i,
        raw_grams: i.raw_grams == null ? null : Number(i.raw_grams),
        display_qty: i.display_qty == null ? null : Number(i.display_qty),
      })),
  };
}

/** All household recipes with ingredients + foods. A personal recipe book is small enough to load in one go. */
export async function listRecipes(): Promise<RecipeWithIngredients[]> {
  const { data, error } = await getSupabase().from("recipes").select(SELECT).is("deleted_at", null).order("updated_at", { ascending: false });
  if (error) throw error;
  return ((data as RecipeWithIngredients[]) ?? []).map(normalize);
}

export async function getRecipe(id: string): Promise<RecipeWithIngredients | null> {
  const { data, error } = await getSupabase().from("recipes").select(SELECT).eq("id", id).maybeSingle();
  if (error) throw error;
  return data ? normalize(data as RecipeWithIngredients) : null;
}

function ingredientPayload(list: RecipeIngredient[]) {
  return list.map(({ food_id, name, raw_grams, display_qty, display_unit, ingredient_group, optional, note }) => ({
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

/** Saves recipe + ingredients + a version snapshot in one transaction (see save_recipe in the M2 migration). */
export async function saveRecipe(householdId: string, draft: RecipeDraft, existingId?: string, reason?: string): Promise<string> {
  const { ingredients, ...recipe } = draft;
  const { data, error } = await getSupabase().rpc("save_recipe", {
    p_household_id: householdId,
    p_recipe: recipe,
    p_ingredients: ingredientPayload(ingredients),
    p_id: existingId ?? null,
    p_reason: reason ?? null,
  });
  if (error) throw error;
  return data as string;
}

export function draftFrom(r: RecipeWithIngredients): RecipeDraft {
  const rest: Partial<RecipeWithIngredients> = { ...r };
  for (const k of ["id", "household_id", "created_by", "created_at", "updated_at", "recipe_ingredients"] as const) delete rest[k];
  return { ...(rest as Omit<RecipeDraft, "ingredients">), ingredients: r.recipe_ingredients.map((i) => ({ ...i })) };
}

export async function duplicateRecipe(householdId: string, r: RecipeWithIngredients): Promise<string> {
  const draft = draftFrom(r);
  return saveRecipe(householdId, { ...draft, title: `${r.title} (copy)`, cover_photo_id: null }, undefined, `Copied from “${r.title}”`);
}

export async function deleteRecipe(id: string) {
  const { error } = await getSupabase().from("recipes").update({ deleted_at: new Date().toISOString() }).eq("id", id);
  if (error) throw error;
}

export async function restoreDeletedRecipe(id: string) {
  const { error } = await getSupabase().from("recipes").update({ deleted_at: null }).eq("id", id);
  if (error) throw error;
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
  const { error } = await getSupabase().from("recipes").update({ cover_photo_id: photoId }).eq("id", recipeId);
  if (error) throw error;
}
