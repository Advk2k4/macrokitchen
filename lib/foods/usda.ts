import { matchScore } from "../ai/match";
import { guessCategory, guessStore, shelfLifeFor, tidyName } from "./categorize";
import type { FoodCandidate } from "./types";

// FDC nutrient ids (and legacy nutrient numbers as fallback)
const N = {
  kcal: { ids: [1008], nums: ["208"] },
  // Foundation foods often only report Atwater energy (specific first, then general)
  kcalAtwater: { ids: [2048, 2047], nums: ["958", "957"] },
  protein: { ids: [1003], nums: ["203"] },
  fat: { ids: [1004], nums: ["204"] },
  carbs: { ids: [1005], nums: ["205"] },
  fiber: { ids: [1079], nums: ["291"] },
  sugar: { ids: [2000, 1063], nums: ["269"] },
  sodium: { ids: [1093], nums: ["307"] },
};

interface UsdaNutrient {
  nutrientId?: number;
  nutrientNumber?: string;
  unitName?: string;
  value?: number;
  amount?: number;
  nutrient?: { id?: number; number?: string; unitName?: string };
}

export interface UsdaFood {
  fdcId: number;
  description: string;
  dataType: string;
  brandOwner?: string;
  brandName?: string;
  gtinUpc?: string;
  servingSize?: number;
  servingSizeUnit?: string;
  householdServingFullText?: string;
  foodCategory?: string | { description?: string };
  brandedFoodCategory?: string;
  foodNutrients?: UsdaNutrient[];
  foodPortions?: {
    amount?: number;
    gramWeight?: number;
    modifier?: string;
    portionDescription?: string;
    measureUnit?: { name?: string; abbreviation?: string };
  }[];
}

function pick(nutrients: UsdaNutrient[], spec: { ids: number[]; nums: string[] }, wantKcal = false): number | null {
  for (const id of spec.ids) {
    for (const n of nutrients) {
      const nid = n.nutrientId ?? n.nutrient?.id;
      if (nid !== id) continue;
      const unit = (n.unitName ?? n.nutrient?.unitName ?? "").toUpperCase();
      if (wantKcal && unit && unit !== "KCAL") continue;
      const v = n.value ?? n.amount;
      if (typeof v === "number" && Number.isFinite(v)) return v;
    }
  }
  for (const num of spec.nums) {
    const n = nutrients.find((x) => (x.nutrientNumber ?? x.nutrient?.number) === num);
    const v = n?.value ?? n?.amount;
    if (typeof v === "number" && Number.isFinite(v)) return v;
  }
  return null;
}

const nonNeg = (v: number | null) => (v === null ? null : Math.max(0, Math.round(v * 100) / 100));

function servingGrams(f: UsdaFood): { grams: number; isVolume: boolean } | null {
  if (!f.servingSize || !f.servingSizeUnit) return null;
  const u = f.servingSizeUnit.toLowerCase();
  if (u === "g" || u === "grm") return { grams: f.servingSize, isVolume: false };
  if (u === "ml" || u === "mlt") return { grams: f.servingSize, isVolume: true };
  return null;
}

/** Normalize a USDA search result or detail record into a FoodCandidate (per 100 g). */
export function parseUsdaFood(f: UsdaFood): FoodCandidate | null {
  const nutrients = f.foodNutrients ?? [];
  const kcal = pick(nutrients, N.kcal, true) ?? pick(nutrients, N.kcalAtwater, true);
  const protein = pick(nutrients, N.protein);
  const fat = pick(nutrients, N.fat);
  const carbs = pick(nutrients, N.carbs);
  if (kcal === null || protein === null || fat === null) return null;

  const branded = f.dataType === "Branded";
  const brand = branded ? tidyName(f.brandName || f.brandOwner || "") || null : null;
  const name = tidyName(f.description);
  const hint = typeof f.foodCategory === "string" ? f.foodCategory : f.foodCategory?.description ?? f.brandedFoodCategory;
  const category = guessCategory(name, hint);

  const units: FoodCandidate["units"] = [];
  const serving = servingGrams(f);
  if (serving) {
    const label = f.householdServingFullText?.trim().toLowerCase();
    units.push({
      unit: label && label.length < 40 ? `serving (${label})` : "serving",
      grams: serving.grams,
      is_purchase_unit: false,
    });
  }
  for (const p of f.foodPortions ?? []) {
    if (!p.gramWeight || p.gramWeight <= 0) continue;
    const measure = p.measureUnit?.name && p.measureUnit.name !== "undetermined" ? p.measureUnit.name : "";
    const desc = (p.portionDescription || [p.amount && p.amount !== 1 ? p.amount : "", measure, p.modifier].filter(Boolean).join(" ")).trim();
    if (!desc || /quantity not specified/i.test(desc)) continue;
    if (units.some((u) => u.unit === desc)) continue;
    units.push({ unit: desc, grams: Math.round(p.gramWeight * 10) / 10, is_purchase_unit: false });
    if (units.length >= 8) break;
  }

  return {
    source: "usda",
    source_ref: String(f.fdcId),
    name,
    brand,
    barcode: f.gtinUpc ? f.gtinUpc.trim() : null,
    kcal: nonNeg(kcal)!,
    protein_g: nonNeg(protein)!,
    carbs_g: nonNeg(carbs) ?? 0,
    fat_g: nonNeg(fat)!,
    fiber_g: nonNeg(pick(nutrients, N.fiber)),
    sugar_g: nonNeg(pick(nutrients, N.sugar)),
    sodium_mg: nonNeg(pick(nutrients, N.sodium)),
    // Branded liquids are labelled per 100 ml; treat 1 ml ≈ 1 g so servings stay consistent
    density_g_per_ml: serving?.isVolume ? 1 : null,
    category,
    default_store: guessStore(name, brand),
    shelf_life: shelfLifeFor(category),
    units,
    verified: !branded,
    data_type: f.dataType,
  };
}

/** Barcode forms to try against USDA's gtinUpc (it stores 12–14 digit, zero-padded). */
export function upcCandidates(code: string): string[] {
  const digits = code.replace(/\D/g, "");
  if (!digits) return [];
  const bare = digits.replace(/^0+/, "");
  const forms = new Set<string>([digits, bare.padStart(14, "0"), bare.padStart(13, "0"), bare.padStart(12, "0")]);
  return [...forms].filter((f) => f.length >= 8);
}

export function sameBarcode(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  return a.replace(/\D/g, "").replace(/^0+/, "") === b.replace(/\D/g, "").replace(/^0+/, "");
}

/**
 * Order search results by how well the name matches what was typed, with lab data (Foundation / SR Legacy) as
 * a tiebreak-sized boost rather than an absolute rule, and shorter, plainer names ahead of long variants.
 * "chicken breast" → the plain raw breast before "Chicken, broiler, rotisserie, BBQ, breast meat only".
 */
export function rankCandidates<T extends { name: string; verified: boolean }>(query: string, list: T[]): T[] {
  const score = (c: T) => matchScore(query, c.name) + (c.verified ? 0.15 : 0) + (/\braw\b/i.test(c.name) ? 0.03 : 0) - Math.min(c.name.length, 120) / 1200;
  return list
    .map((c, i) => ({ c, i, s: score(c) }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map(({ c }) => c);
}
