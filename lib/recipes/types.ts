import type { FoodWithUnits } from "../foods/types";

export const EQUIPMENT = [
  { id: "air_fryer", label: "Air fryer" },
  { id: "kadhai", label: "Kadhai" },
  { id: "wok", label: "Wok" },
  { id: "induction", label: "Induction" },
  { id: "oven", label: "Oven" },
  { id: "stovetop", label: "Stovetop" },
] as const;

export const CUISINES = ["Indian", "Indo-Chinese", "Fusion", "Chinese", "Italian", "Mexican", "American", "Other"] as const;
export const PROTEINS = ["Chicken", "Egg", "Paneer", "Dal / legumes", "Fish", "Beef", "Tofu / soy", "Whey / dairy", "Other"] as const;

export interface RecipeStep {
  text: string;
  timer_sec?: number | null;
}

export interface Recipe {
  id: string;
  household_id: string;
  created_by: string | null;
  title: string;
  description: string | null;
  cuisine: string | null;
  protein_source: string | null;
  equipment: string[];
  prep_min: number | null;
  cook_min: number | null;
  effort: "lazy" | "chef";
  tags: string[];
  base_servings: number;
  typical_yield_ratio: number | null;
  source_url: string | null;
  notes: string | null;
  steps: RecipeStep[];
  cover_photo_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface RecipeIngredient {
  id?: string;
  food_id: string | null;
  name: string;
  raw_grams: number | null;
  display_qty: number | null;
  display_unit: string | null;
  ingredient_group: string | null;
  optional: boolean;
  note: string | null;
  sort?: number;
  food: FoodWithUnits | null;
}

export type RecipeWithIngredients = Recipe & { recipe_ingredients: RecipeIngredient[] };

export type RecipeDraft = Omit<Recipe, "id" | "household_id" | "created_by" | "created_at" | "updated_at"> & {
  ingredients: RecipeIngredient[];
};

export interface RecipeVersion {
  id: string;
  recipe_id: string;
  snapshot: { recipe: Partial<Recipe>; ingredients: Omit<RecipeIngredient, "food">[] };
  changed_by: string | null;
  reason: string | null;
  created_at: string;
}

export type PhotoKind = "prep" | "plated" | "packaging" | "grocery_ref";

export interface Photo {
  id: string;
  user_id: string;
  household_id: string | null;
  storage_path: string;
  thumb_path: string | null;
  kind: PhotoKind | "label" | "fridge" | "grocery_ref" | "other";
  entity_type: string | null;
  entity_id: string | null;
  width: number | null;
  height: number | null;
  bytes: number | null;
  created_at: string;
}

export const totalMinutes = (r: Pick<Recipe, "prep_min" | "cook_min">) => (r.prep_min ?? 0) + (r.cook_min ?? 0);
