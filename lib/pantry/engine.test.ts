import { describe, expect, it } from "vitest";
import { afterTake, byExpiry, daysLeft, estimateExpiry, expiryLabel, planDeduction, rankRecipes, type MatchRecipe, type PantryLike } from "./engine";

const per100 = (kcal: number, p: number, c: number, f: number) => ({ kcal, protein_g: p, carbs_g: c, fat_g: f, macro_relevant: true, density_g_per_ml: null });
const chicken = { id: "chicken", name: "Chicken thigh", ...per100(121, 19.7, 0, 4.1), pantry_mode: "exact" as const };
const egg = { id: "egg", name: "Egg", ...per100(143, 12.6, 0.7, 9.5), pantry_mode: "exact" as const };
const oil = { id: "oil", name: "Oil", ...per100(884, 0, 0, 100), pantry_mode: "exact" as const };
const paneer = { id: "paneer", name: "Paneer", ...per100(296, 21, 3.6, 22), pantry_mode: "exact" as const };
const chilli = { id: "chilli", name: "Kashmiri chilli", ...per100(282, 13, 54, 6), macro_relevant: false, pantry_mode: "status" as const };

const item = (over: Partial<PantryLike>): PantryLike => ({
  id: Math.random().toString(36).slice(2),
  food_id: null,
  name: "x",
  location: "fridge",
  qty_g: null,
  status: null,
  purchased_on: null,
  opened_on: null,
  expires_on: null,
  ...over,
});

describe("expiry estimator", () => {
  it("uses the food's shelf life for the location", () => {
    expect(estimateExpiry({ location: "fridge", purchased_on: "2026-12-01", opened_on: null }, { fridge: 2, freezer: 270 }, "Meat & Seafood")).toBe("2026-12-03");
    expect(estimateExpiry({ location: "freezer", purchased_on: "2026-12-01", opened_on: null }, { fridge: 2, freezer: 270 }, "Meat & Seafood")).toBe("2027-08-28");
  });

  it("opening shortens it, but never extends it; freezer ignores opening", () => {
    const yogurt = { fridge: 14, opened: 7 };
    expect(estimateExpiry({ location: "fridge", purchased_on: "2026-12-01", opened_on: "2026-12-03" }, yogurt, "Eggs & Dairy")).toBe("2026-12-10");
    expect(estimateExpiry({ location: "fridge", purchased_on: "2026-12-01", opened_on: "2026-12-13" }, yogurt, "Eggs & Dairy")).toBe("2026-12-15");
    expect(estimateExpiry({ location: "freezer", purchased_on: "2026-12-01", opened_on: "2026-12-02" }, { fridge: 7, opened: 4, freezer: 90 }, "Eggs & Dairy")).toBe("2027-03-01");
  });

  it("falls back to the category default, and to null when unknown", () => {
    expect(estimateExpiry({ location: "pantry", purchased_on: "2026-12-01", opened_on: null }, null, "Grains & Dal")).toBe("2027-12-01");
    expect(estimateExpiry({ location: "fridge", purchased_on: "2026-12-01", opened_on: null }, { pantry: 365 }, "Spices & Masalas")).toBeNull();
    expect(estimateExpiry({ location: "fridge", purchased_on: null, opened_on: null }, { fridge: 2 }, "Meat & Seafood")).toBeNull();
  });

  it("labels days left", () => {
    expect(daysLeft("2026-12-03", "2026-12-01")).toBe(2);
    expect(daysLeft("2026-11-30", "2026-12-01")).toBe(-1);
    expect(expiryLabel(-1)).toBe("expired 1 d ago");
    expect(expiryLabel(0)).toBe("use today");
    expect(expiryLabel(2)).toBe("2 days left");
    expect(expiryLabel(70)).toBe("10 wk left");
  });

  it("sorts soonest first, undated last, freezer after fridge on a tie", () => {
    const rows = [
      { id: "a", expires_on: null, location: "pantry" as const },
      { id: "b", expires_on: "2026-12-05", location: "freezer" as const },
      { id: "c", expires_on: "2026-12-03", location: "fridge" as const },
      { id: "d", expires_on: "2026-12-05", location: "fridge" as const },
    ];
    expect(rows.sort(byExpiry).map((r) => r.id)).toEqual(["c", "d", "b", "a"]);
  });
});

describe("pantry deduction", () => {
  it("takes from the lot expiring soonest first and spills into the next", () => {
    const older = item({ id: "older", food_id: "chicken", qty_g: 300, expires_on: "2026-12-02" });
    const newer = item({ id: "newer", food_id: "chicken", qty_g: 1000, expires_on: "2026-12-04" });
    const frozen = item({ id: "frozen", food_id: "chicken", qty_g: 1000, location: "freezer", expires_on: "2027-06-01" });
    const [line] = planDeduction([{ name: "Chicken", food_id: "chicken", grams: 500 }], [frozen, newer, older]);
    expect(line.sources).toEqual([
      { itemId: "older", location: "fridge", before: 300, take: 300, after: 0 },
      { itemId: "newer", location: "fridge", before: 1000, take: 200, after: 800 },
    ]);
    expect(line.shortfall).toBe(0);
  });

  it("merges repeated foods, skips untracked and status-only foods, reports shortfall", () => {
    const oilLot = item({ id: "oil", food_id: "oil", qty_g: 15 });
    const spice = item({ id: "sp", food_id: "chilli", status: "have" });
    const lines = planDeduction(
      [
        { name: "Oil (marinade)", food_id: "oil", grams: 10 },
        { name: "Oil (fry)", food_id: "oil", grams: 10 },
        { name: "Kashmiri chilli", food_id: "chilli", grams: 5 },
        { name: "Salt", food_id: null, grams: 4 },
        { name: "Egg", food_id: "egg", grams: 50 },
      ],
      [oilLot, spice],
    );
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ food_id: "oil", grams: 20, shortfall: 5 });
    expect(lines[0].sources[0]).toMatchObject({ take: 15, after: 0 });
  });

  it("clamps at zero and marks the item low", () => {
    expect(afterTake(300, 500)).toEqual({ qty_g: 0, status: "low", depleted: true });
    expect(afterTake(1000, 200)).toEqual({ qty_g: 800, status: null, depleted: false });
  });
});

describe("Cook With What I Have", () => {
  const recipe = (id: string, ings: [typeof chicken | typeof chilli, number][], over: Partial<MatchRecipe> = {}): MatchRecipe => ({
    id,
    title: id,
    effort: "lazy",
    prep_min: 10,
    cook_min: 20,
    equipment: ["air_fryer"],
    base_servings: 2,
    recipe_ingredients: ings.map(([f, g]) => ({ name: f.name, food_id: f.id, raw_grams: g, food: f })),
    ...over,
  });
  const chicken65 = recipe("chicken65", [
    [chicken, 500],
    [egg, 50],
    [oil, 10],
    [chilli, 5],
  ]);
  const paneerTikka = recipe("paneer", [
    [paneer, 400],
    [oil, 10],
  ]);
  const today = "2026-12-01";

  it("ranks by coverage and puts expiring chicken first", () => {
    const pantry = [
      item({ food_id: "chicken", qty_g: 600, expires_on: "2026-12-02" }),
      item({ food_id: "egg", qty_g: 300 }),
      item({ food_id: "oil", qty_g: 500, location: "pantry" }),
      item({ food_id: "chilli", status: "have", location: "pantry" }),
      item({ food_id: "paneer", qty_g: 400 }),
    ];
    const ranked = rankRecipes([paneerTikka, chicken65], pantry, { kcal: 900, protein_g: 80 }, today);
    expect(ranked.map((m) => m.recipe.id)).toEqual(["chicken65", "paneer"]);
    expect(ranked[0]).toMatchObject({ coverage: 1, factor: 1, missing: [], expiring: ["Chicken thigh"], fits: true });
  });

  it("scales to the chicken you have and lists what's missing", () => {
    const pantry = [item({ food_id: "chicken", qty_g: 300 }), item({ food_id: "oil", qty_g: 500 })];
    const [m] = rankRecipes([chicken65], pantry, null, today);
    expect(m.factor).toBe(0.6);
    expect(m.anchorName).toBe("Chicken thigh");
    // the unmarked spice doesn't count against it
    expect(m.missing.map((x) => [x.name, x.needG, x.haveG])).toEqual([["Egg", 30, 0]]);
    expect(m.coverage).toBeCloseTo(2 / 3);
  });

  it("reports over-budget servings and applies filters", () => {
    const pantry = [item({ food_id: "paneer", qty_g: 400 }), item({ food_id: "oil", qty_g: 100 })];
    const [m] = rankRecipes([paneerTikka], pantry, { kcal: 400, protein_g: 40 }, today);
    expect(m.fits).toBe(false);
    expect(m.overKcal).toBeGreaterThan(150);
    expect(rankRecipes([paneerTikka, chicken65], pantry, null, today, { maxMin: 15 })).toHaveLength(0);
    expect(rankRecipes([paneerTikka], pantry, null, today, { effort: "chef" })).toHaveLength(0);
    expect(rankRecipes([paneerTikka], pantry, null, today, { equipment: "wok" })).toHaveLength(0);
  });
});
