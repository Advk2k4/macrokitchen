// Shapes shared by the import / vision / plan-draft routes and the screens that preview them.

import type { FoodWithUnits } from "../foods/types";
import type { RecipeDraft } from "../recipes/types";

/** A recipe ready for the editor: ingredients already matched to foods and converted to grams where possible. */
export interface ImportResult {
  draft: RecipeDraft;
  /** things to check before saving ("2 ingredients need an amount") */
  flags: string[];
  /** how it was read */
  via: "json-ld" | "ai" | "notes" | "video";
  provider?: string;
}

/** Nutrition label as read from a photo, before the user checks it. */
export interface LabelReading {
  name: string | null;
  brand: string | null;
  basis: "serving" | "100g";
  serving_g: number | null;
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fiber_g: number | null;
  sugar_g: number | null;
  sodium_mg: number | null;
  confidence: "high" | "medium" | "low";
  provider?: string;
}

export interface FridgeItem {
  name: string;
  qty_g: number | null;
  location: "fridge" | "freezer" | "pantry";
  status: "have" | "low" | null;
  food: FoodWithUnits | null;
}

export interface PlanDraftEntry {
  date: string;
  slot: string;
  recipe_id: string;
  title: string;
  servings: number;
  why?: string | null;
}

export interface PlanDraft {
  entries: PlanDraftEntry[];
  summary: string;
  provider?: string;
}

export interface SplitChunk {
  title: string;
  text: string;
}
