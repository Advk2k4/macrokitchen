import { guessCategory, guessStore, shelfLifeFor, tidyName } from "./categorize";
import type { FoodCandidate } from "./types";

export interface OffProduct {
  code?: string;
  product_name?: string;
  product_name_en?: string;
  brands?: string;
  serving_size?: string;
  serving_quantity?: number | string;
  serving_quantity_unit?: string;
  quantity?: string;
  product_quantity?: number | string;
  product_quantity_unit?: string;
  categories_tags?: string[];
  nutriments?: Record<string, number | string | undefined>;
}

const num = (v: unknown): number | null => {
  const n = typeof v === "string" ? parseFloat(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) ? n : null;
};
const nonNeg = (v: number | null) => (v === null ? null : Math.max(0, Math.round(v * 100) / 100));

/** Normalize an Open Food Facts product (per 100 g / 100 ml values) into a FoodCandidate. */
export function parseOffProduct(p: OffProduct): FoodCandidate | null {
  const n = p.nutriments ?? {};
  let kcal = num(n["energy-kcal_100g"]);
  if (kcal === null) {
    const kj = num(n["energy-kj_100g"]) ?? num(n["energy_100g"]);
    if (kj !== null) kcal = kj / 4.184;
  }
  const protein = num(n["proteins_100g"]);
  const carbs = num(n["carbohydrates_100g"]);
  const fat = num(n["fat_100g"]);
  if (kcal === null || protein === null || fat === null || carbs === null) return null;

  const rawName = p.product_name_en || p.product_name;
  if (!rawName || !p.code) return null;
  const name = tidyName(rawName);
  const brand = p.brands ? tidyName(p.brands.split(",")[0]) : null;
  const hint = (p.categories_tags ?? []).map((t) => t.replace(/^[a-z]{2}:/, "").replace(/-/g, " ")).join(" ");
  const category = guessCategory(name, hint);

  const units: FoodCandidate["units"] = [];
  const servingQty = num(p.serving_quantity);
  const servingUnit = (p.serving_quantity_unit ?? "g").toLowerCase();
  const isVolume = servingUnit === "ml" || /\bml\b/i.test(p.serving_size ?? "");
  if (servingQty && servingQty > 0) {
    const label = p.serving_size?.trim().toLowerCase();
    units.push({ unit: label && label.length < 40 ? `serving (${label})` : "serving", grams: servingQty, is_purchase_unit: false });
  }
  const pkg = num(p.product_quantity);
  if (pkg && pkg > 0 && pkg !== servingQty) {
    units.push({ unit: p.quantity ? `package (${p.quantity.trim()})` : "package", grams: pkg, is_purchase_unit: true });
  }

  const sodiumG = num(n["sodium_100g"]);
  return {
    source: "off",
    source_ref: p.code,
    name,
    brand,
    barcode: p.code,
    kcal: nonNeg(kcal)!,
    protein_g: nonNeg(protein)!,
    carbs_g: nonNeg(carbs)!,
    fat_g: nonNeg(fat)!,
    fiber_g: nonNeg(num(n["fiber_100g"])),
    sugar_g: nonNeg(num(n["sugars_100g"])),
    sodium_mg: sodiumG === null ? null : Math.round(sodiumG * 1000 * 10) / 10,
    density_g_per_ml: isVolume ? 1 : null,
    category,
    default_store: guessStore(name, brand),
    shelf_life: shelfLifeFor(category),
    units,
    verified: false,
  };
}
