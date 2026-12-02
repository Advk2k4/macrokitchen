export type FoodSource = "usda" | "off" | "custom" | "ai_label" | "seed";
export type PantryMode = "exact" | "status";

export interface ShelfLife {
  fridge?: number | null;
  freezer?: number | null;
  pantry?: number | null;
  opened?: number | null;
}

/** Nutrition is always per 100 g. */
export interface Per100 {
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fiber_g?: number | null;
  sugar_g?: number | null;
  sodium_mg?: number | null;
}

export interface Food extends Per100 {
  id: string;
  household_id: string | null;
  source: FoodSource;
  source_ref: string | null;
  name: string;
  brand: string | null;
  barcode: string | null;
  density_g_per_ml: number | null;
  macro_relevant: boolean;
  must_weigh: boolean;
  category: string | null;
  pantry_mode: PantryMode;
  default_store: string;
  shelf_life: ShelfLife | null;
  verified: boolean;
  updated_at?: string;
}

export interface FoodUnit {
  id?: string;
  food_id?: string;
  household_id?: string | null;
  unit: string;
  grams: number;
  is_purchase_unit: boolean;
}

export type FoodWithUnits = Food & { food_units: FoodUnit[] };

/** A food parsed from an external source, not yet saved. */
export interface FoodCandidate extends Per100 {
  source: "usda" | "off";
  source_ref: string;
  name: string;
  brand: string | null;
  barcode: string | null;
  density_g_per_ml: number | null;
  category: string;
  default_store: string;
  shelf_life: ShelfLife | null;
  units: Omit<FoodUnit, "id" | "food_id" | "household_id">[];
  /** USDA Foundation/SR Legacy are lab data; branded/OFF are label data */
  verified: boolean;
  data_type?: string;
}

export const CATEGORIES = [
  "Meat & Seafood",
  "Eggs & Dairy",
  "Produce",
  "Grains & Dal",
  "Spices & Masalas",
  "Sauces & Condiments",
  "Oils & Fats",
  "Nuts & Seeds",
  "Protein & Supplements",
  "Frozen",
  "Snacks",
  "Beverages",
  "Baking",
  "Other",
] as const;
