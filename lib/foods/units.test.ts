import { describe, expect, it } from "vitest";
import { atwaterCheck, macrosFor, mustWeighWarning, perServingToPer100, toGrams, unitOptions } from "./units";

const chicken = { kcal: 120, protein_g: 22.5, carbs_g: 0, fat_g: 2.62, macro_relevant: true, density_g_per_ml: null };
const ghee = { kcal: 876, protein_g: 0.28, carbs_g: 0, fat_g: 99.48, density_g_per_ml: 0.91, must_weigh: true };
const eggUnits = [{ unit: "egg (large)", grams: 50 }, { unit: "dozen", grams: 600 }];

describe("macrosFor", () => {
  it("scales per-100 g values", () => {
    const m = macrosFor(chicken, 450);
    expect(m.kcal).toBeCloseTo(540);
    expect(m.protein_g).toBeCloseTo(101.25);
    expect(m.fat_g).toBeCloseTo(11.79);
  });
  it("counts spices as zero", () => {
    expect(macrosFor({ ...chicken, macro_relevant: false }, 10).kcal).toBe(0);
  });
  it("ignores zero/negative/NaN grams", () => {
    expect(macrosFor(chicken, 0).kcal).toBe(0);
    expect(macrosFor(chicken, -5).kcal).toBe(0);
    expect(macrosFor(chicken, NaN).kcal).toBe(0);
  });
});

describe("toGrams", () => {
  it("uses the food's own units first", () => {
    expect(toGrams(2, "egg (large)", { density_g_per_ml: null }, eggUnits)).toEqual({ grams: 100, approximate: false });
    expect(toGrams(1, "Dozen", { density_g_per_ml: null }, eggUnits)?.grams).toBe(600);
  });
  it("converts mass units", () => {
    expect(toGrams(1, "lb", { density_g_per_ml: null })?.grams).toBeCloseTo(453.592);
    expect(toGrams(1.5, "kg", { density_g_per_ml: null })?.grams).toBe(1500);
  });
  it("converts volume with density", () => {
    const r = toGrams(1, "tbsp", ghee);
    expect(r?.grams).toBeCloseTo(13.46, 1);
    expect(r?.approximate).toBe(false);
  });
  it("assumes 1 g/ml without density and flags it", () => {
    expect(toGrams(100, "ml", { density_g_per_ml: null })).toEqual({ grams: 100, approximate: true });
  });
  it("prefers a food-specific tbsp over generic volume", () => {
    expect(toGrams(1, "tbsp", ghee, [{ unit: "tbsp", grams: 12.8 }])?.grams).toBe(12.8);
  });
  it("returns null for unknown units", () => {
    expect(toGrams(1, "handful", { density_g_per_ml: null })).toBeNull();
  });
});

describe("must-weigh rule", () => {
  it("warns for volume measures of calorie-dense foods", () => {
    expect(mustWeighWarning(ghee, "tbsp")).toBe(true);
    expect(mustWeighWarning(ghee, "g")).toBe(false);
  });
  it("allows a measured package unit like a butter stick", () => {
    expect(mustWeighWarning({ must_weigh: true }, "stick", [{ unit: "stick" }])).toBe(false);
  });
  it("hides volume options for must-weigh foods", () => {
    expect(unitOptions({ density_g_per_ml: 0.91, must_weigh: true })).toEqual(["g", "oz"]);
    expect(unitOptions({ density_g_per_ml: null, must_weigh: false }, [{ unit: "scoop" }])[0]).toBe("scoop");
  });
});

describe("atwaterCheck", () => {
  it("passes consistent data", () => {
    expect(atwaterCheck(chicken).ok).toBe(true);
  });
  it("flags a typo'd label (protein 10x)", () => {
    expect(atwaterCheck({ kcal: 120, protein_g: 225, carbs_g: 0, fat_g: 2.6 }).ok).toBe(false);
  });
  it("is lenient for very low-calorie foods", () => {
    expect(atwaterCheck({ kcal: 22, protein_g: 0.35, carbs_g: 6.9, fat_g: 0.24, fiber_g: 0.3 }).ok).toBe(true);
  });
});

describe("perServingToPer100", () => {
  it("converts an ON Whey label (31 g scoop)", () => {
    const r = perServingToPer100({ kcal: 120, protein_g: 24, carbs_g: 3, fat_g: 1.5 }, 31);
    expect(r.kcal).toBeCloseTo(387.1, 1);
    expect(r.protein_g).toBeCloseTo(77.42, 2);
  });
});
