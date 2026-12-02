import { describe, expect, it } from "vitest";
import { FOODS } from "../../supabase/seed-data/foods.mjs";
import {
  defaultAnchorIndex,
  divideMacros,
  recipeTotals,
  scaleFactor,
  scaleIngredient,
  scaledTotals,
  yieldRatio,
  type EngineFood,
  type EngineIngredient,
} from "./engine";

/** Seed food → engine food, so tests use the exact numbers the app ships with. */
function seed(slug: string): EngineFood {
  const f = FOODS.find((x) => x.slug === slug);
  if (!f) throw new Error(`no seed food ${slug}`);
  return {
    name: f.name,
    kcal: f.kcal,
    protein_g: f.p,
    carbs_g: f.c,
    fat_g: f.f,
    fiber_g: f.fiber ?? null,
    macro_relevant: f.macro !== false,
    density_g_per_ml: f.density ?? null,
    food_units: (f.units ?? []).map(([unit, grams]) => ({ unit, grams })),
  };
}

const ing = (slug: string, raw_grams: number | null, extra: Partial<EngineIngredient> = {}): EngineIngredient => ({
  name: slug,
  raw_grams,
  food: seed(slug),
  ...extra,
});

// Air-fryer Chicken 65, raw weights
const chicken65: EngineIngredient[] = [
  ing("chicken-thigh-raw", 500),
  ing("dahi-whole", 60),
  ing("egg-whole", 50, { display_qty: 1, display_unit: "egg (large)" }),
  ing("cornstarch", 20),
  ing("rice-flour", 15),
  ing("oil-vegetable", 10),
  ing("ginger-garlic-paste", 15),
  ing("kashmiri-chili-powder", 8),
  ing("curry-leaves", null), // to taste
  ing("salt", 6),
];

describe("recipeTotals", () => {
  it("sums Chicken 65 from raw grams", () => {
    const { totals, unmatched, rawGrams } = recipeTotals(chicken65);
    expect(totals.kcal).toBeCloseTo(1072.6, 1);
    expect(totals.protein_g).toBeCloseTo(102.31, 1);
    expect(totals.carbs_g).toBeCloseTo(33.43, 1);
    expect(totals.fat_g).toBeCloseTo(56.53, 1);
    expect(unmatched).toEqual([]); // to-taste spices are not "unmatched"
    expect(rawGrams).toBe(500 + 60 + 50 + 20 + 15 + 10 + 15 + 8 + 6);
  });

  it("per serving divides the batch", () => {
    const per = divideMacros(recipeTotals(chicken65).totals, 3);
    expect(per.kcal).toBeCloseTo(357.53, 1);
    expect(per.protein_g).toBeCloseTo(34.1, 1);
  });

  it("flags unmatched ingredients and leaves them out of the macros", () => {
    const r = recipeTotals([...chicken65, { name: "Mystery sauce", raw_grams: 30, food: null }]);
    expect(r.unmatched).toEqual(["Mystery sauce"]);
    expect(r.totals.kcal).toBeCloseTo(1072.6, 1);
  });

  it("flags a macro-relevant food with no grams", () => {
    expect(recipeTotals([ing("ghee", null)]).unmatched).toEqual(["ghee"]);
  });

  it("can skip optional ingredients", () => {
    const r = recipeTotals([...chicken65.slice(0, 5), ing("oil-vegetable", 10, { optional: true })], { skipOptional: true });
    expect(r.totals.fat_g).toBeCloseTo(46.53, 1);
  });
});

describe("scaleFactor", () => {
  it("servings", () => {
    expect(scaleFactor({ mode: "servings", target: 2, base: 1 })).toBe(2);
    expect(scaleFactor({ mode: "servings", target: 3, base: 4 })).toBe(0.75);
  });
  it("target cooked weight", () => {
    // 1000 g raw cooks down to 700 g; want 1050 g cooked → 1.5×
    expect(scaleFactor({ mode: "yield", targetCookedG: 1050, rawTotalG: 1000, yieldRatio: 0.7 })).toBeCloseTo(1.5);
  });
  it("anchor ingredient", () => {
    expect(scaleFactor({ mode: "anchor", haveG: 450, recipeG: 500 })).toBe(0.9);
  });
  it("falls back to 1× on nonsense input", () => {
    expect(scaleFactor({ mode: "anchor", haveG: 450, recipeG: 0 })).toBe(1);
    expect(scaleFactor({ mode: "servings", target: -1, base: 1 })).toBe(1);
    expect(scaleFactor({ mode: "yield", targetCookedG: 500, rawTotalG: 0, yieldRatio: 0.7 })).toBe(1);
  });
});

describe("scaling Chicken 65", () => {
  it("2× doubles every ingredient and the macros", () => {
    const f = scaleFactor({ mode: "servings", target: 2, base: 1 });
    expect(scaleIngredient(chicken65[0], f).grams).toBe(1000);
    const egg = scaleIngredient(chicken65[2], f);
    expect(egg).toMatchObject({ grams: 100, displayQty: 2, displayUnit: "egg (large)", roundingDiffG: 0 });
    const { totals } = scaledTotals(chicken65, f);
    expect(totals.kcal).toBeCloseTo(2145.2, 1);
    expect(totals.protein_g).toBeCloseTo(204.61, 1);
    expect(totals.fat_g).toBeCloseTo(113.06, 1);
  });

  it("rounds eggs to whole eggs and reports the gram difference", () => {
    const egg = scaleIngredient(chicken65[2], 1.5); // 75 g → 2 eggs
    expect(egg).toMatchObject({ grams: 100, displayQty: 2, roundingDiffG: 25 });
    expect(scaleIngredient(chicken65[2], 0.2)).toMatchObject({ displayQty: 1, grams: 50 }); // never 0 eggs
  });

  it("rounds grams to whole numbers, keeps decimals under 1 g", () => {
    expect(scaleIngredient(chicken65[5], 0.9).grams).toBe(9);
    expect(scaleIngredient(ing("salt", 1), 0.25).grams).toBe(0.3);
  });

  it("scales a typed volume quantity alongside the grams", () => {
    const tbspOil = ing("oil-vegetable", 13.6, { display_qty: 1, display_unit: "tbsp" });
    expect(scaleIngredient(tbspOil, 2)).toMatchObject({ grams: 27, displayQty: 2, displayUnit: "tbsp" });
  });

  it("anchor: 450 g chicken in the fridge", () => {
    const anchor = defaultAnchorIndex(chicken65);
    expect(anchor).toBe(0);
    const f = scaleFactor({ mode: "anchor", haveG: 450, recipeG: 500 });
    expect(scaleIngredient(chicken65[anchor], f).grams).toBe(450);
    expect(scaleIngredient(chicken65[3], f).grams).toBe(18);
  });
});

describe("yieldRatio", () => {
  it("cooked ÷ raw", () => {
    expect(yieldRatio(520, 700)).toBe(0.743);
    expect(yieldRatio(0, 700)).toBeNull();
  });
});
