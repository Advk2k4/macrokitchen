// QA pass (Dec 2026): independent, hand-calculated checks of the core maths, plus edge cases and a
// fuzz sweep proving no NaN / Infinity reaches the UI. Expected values are worked out by hand in the comments,
// not by calling the code under test.
import { describe, expect, it } from "vitest";
import { FOODS } from "../supabase/seed-data/foods.mjs";
import { macrosFor, toGrams } from "./foods/units";
import { batchPortionByGrams, batchPortionByServings, remaining } from "./log/engine";
import { afterTake, planDeduction, type PantryLike } from "./pantry/engine";
import { divideMacros, recipeTotals, scaleFactor, scaleIngredient, scaledTotals, yieldRatio, type EngineFood } from "./recipes/engine";
import { movingAverage, projectGoal, trendSlope } from "./progress/engine";
import { stepTimers } from "./cooking/engine";

type Seed = (typeof FOODS)[number] & { kcal?: number; p?: number; c?: number; f?: number; units?: [string, number, boolean?][]; density?: number; macro?: boolean };
const seed = (slug: string) => FOODS.find((f) => f.slug === slug) as Seed;
const food = (slug: string): EngineFood & { units: { unit: string; grams: number }[] } => {
  const s = seed(slug);
  return {
    name: s.name,
    kcal: s.kcal ?? 0,
    protein_g: s.p ?? 0,
    carbs_g: s.c ?? 0,
    fat_g: s.f ?? 0,
    fiber_g: 0,
    macro_relevant: s.macro !== false,
    density_g_per_ml: s.density ?? null,
    food_units: (s.units ?? []).map(([unit, grams]) => ({ unit, grams })),
    units: (s.units ?? []).map(([unit, grams]) => ({ unit, grams })),
  } as never;
};
const close = (a: number, b: number, d = 2) => expect(a).toBeCloseTo(b, d);

describe("raw → cooked batch → weighed share (hand-calculated)", () => {
  // chicken 500 g @ 120 kcal / 22.5 P / 0 C / 3 F per 100 g   → 600 kcal, 112.5 P, 0 C, 15 F
  // ghee 1 tbsp = 12.8 g @ 876 / 0.28 / 0 / 99.48              → 112.128 kcal, 0.03584 P, 0 C, 12.73344 F
  // onion 150 g @ 40 / 1.1 / 9.3 / 0.1                          → 60 kcal, 1.65 P, 13.95 C, 0.15 F
  // stevia 2 g (spice, zero)                                    → 0
  // batch = 772.128 kcal, 114.18584 P, 13.95 C, 27.88344 F; raw 662.8 g (stevia counts toward raw weight)
  const chicken = { name: "Chicken", kcal: 120, protein_g: 22.5, carbs_g: 0, fat_g: 3, fiber_g: 0, macro_relevant: true, density_g_per_ml: null } as EngineFood;
  const onion = { name: "Onion", kcal: 40, protein_g: 1.1, carbs_g: 9.3, fat_g: 0.1, fiber_g: 1.7, macro_relevant: true, density_g_per_ml: null } as EngineFood;
  const ghee = food("ghee");
  const stevia = food("stevia");
  const gheeG = toGrams(1, "tbsp", ghee, ghee.units)!.grams;
  const ings = [
    { name: "Chicken", raw_grams: 500, food: chicken },
    { name: "Ghee", raw_grams: gheeG, food: ghee },
    { name: "Onion", raw_grams: 150, food: onion },
    { name: "Stevia", raw_grams: 2, food: stevia },
  ];

  it("uses the food's own tbsp for ghee (12.8 g, not 15 ml × 0.91)", () => expect(gheeG).toBe(12.8));

  it("sums the batch", () => {
    const { totals, rawGrams, unmatched } = recipeTotals(ings);
    close(totals.kcal, 772.128);
    close(totals.protein_g, 114.18584);
    close(totals.carbs_g, 13.95);
    close(totals.fat_g, 27.88344);
    close(rawGrams, 664.8);
    expect(unmatched).toEqual([]);
  });

  it("a 180 g share of a 450 g cooked pot is exactly 40% of the batch", () => {
    const { totals } = recipeTotals(ings);
    const batch = { total_kcal: totals.kcal, total_protein_g: totals.protein_g, total_carbs_g: totals.carbs_g, total_fat_g: totals.fat_g, cooked_yield_g: 450, servings: 3 };
    const share = batchPortionByGrams(batch, 180)!;
    close(share.kcal, 308.8512);
    close(share.protein_g, 45.674336);
    close(share.carbs_g, 5.58);
    close(share.fat_g, 11.153376);
    // by servings: 1 of 3 = 33.3%
    close(batchPortionByServings(batch, 1)!.kcal, 257.376);
    // learned yield: 450 / 664.8
    close(yieldRatio(450, 664.8)!, 0.6769, 3);
  });

  it("guards zero / missing yields and portions", () => {
    const b = { total_kcal: 500, total_protein_g: 40, total_carbs_g: 10, total_fat_g: 20, cooked_yield_g: 0, servings: 0 };
    expect(batchPortionByGrams(b, 100)).toBeNull();
    expect(batchPortionByServings(b, 1)).toBeNull();
    expect(batchPortionByGrams({ ...b, cooked_yield_g: 400 }, 0)).toBeNull();
    expect(batchPortionByGrams({ ...b, cooked_yield_g: 400 }, Number.NaN)).toBeNull();
    expect(batchPortionByGrams({ ...b, cooked_yield_g: 400 }, Infinity)).toBeNull(); // QA fix: was Infinity kcal
    expect(batchPortionByServings({ ...b, servings: 4 }, Infinity)).toBeNull();
    expect(yieldRatio(0, 500)).toBeNull();
    expect(yieldRatio(400, 0)).toBeNull();
  });
});

describe("unit → gram conversions on the real seed foods", () => {
  it("eggs, egg whites, whey scoop, ghee/oil spoons", () => {
    const egg = food("egg-whole");
    expect(toGrams(3, "egg (large)", egg, egg.units)!.grams).toBe(150);
    const white = food("egg-white");
    expect(toGrams(4, "egg white (large)", white, white.units)!.grams).toBe(132);
    const whey = food("whey-on-gold-standard");
    const scoop = toGrams(1, "scoop", whey, whey.units)!.grams;
    expect(scoop).toBe(31);
    // label check: 1 scoop = 120 kcal, 24 P
    close(macrosFor(whey, scoop).kcal, 120, 0);
    close(macrosFor(whey, scoop).protein_g, 24, 0);
    const oil = food("oil-vegetable");
    expect(toGrams(2, "tsp", oil, oil.units)!.grams).toBe(9);
  });
  it("milk by the cup uses density; ml passes straight through", () => {
    const milk = food("milk-2");
    const cup = toGrams(1, "cup", milk, milk.units)!;
    expect(cup.grams).toBeGreaterThan(230);
    expect(cup.grams).toBeLessThan(260);
    const r = toGrams(250, "ml", { density_g_per_ml: null });
    expect(r).toEqual({ grams: 250, approximate: true });
  });
  it("rejects nonsense quantities instead of returning NaN", () => {
    expect(toGrams(Number.NaN, "g", { density_g_per_ml: null })).toBeNull();
    expect(toGrams(-5, "g", { density_g_per_ml: null })).toBeNull();
    expect(toGrams(1, "handful", { density_g_per_ml: null })).toBeNull();
  });
  it("zero-calorie sweeteners and spices are 0, never NaN, with or without grams", () => {
    for (const slug of ["stevia", "monk-fruit"]) {
      const f = food(slug);
      expect(macrosFor(f, 5)).toEqual({ kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fiber_g: 0 });
      const { totals, unmatched } = recipeTotals([{ name: slug, raw_grams: null, food: f }]);
      expect(totals.kcal).toBe(0);
      expect(unmatched).toEqual([]); // "to taste" spice isn't flagged
    }
  });
});

describe("scaler modes (hand-calculated)", () => {
  it("1×, 2×, custom servings, target cooked weight, protein on hand", () => {
    expect(scaleFactor({ mode: "servings", target: 4, base: 4 })).toBe(1);
    expect(scaleFactor({ mode: "servings", target: 8, base: 4 })).toBe(2);
    expect(scaleFactor({ mode: "servings", target: 3, base: 4 })).toBe(0.75);
    // 1200 g cooked wanted, recipe is 1000 g raw cooking down to 80% → 1200 / 800 = 1.5
    expect(scaleFactor({ mode: "yield", targetCookedG: 1200, rawTotalG: 1000, yieldRatio: 0.8 })).toBe(1.5);
    // 450 g chicken on hand, recipe calls for 500 g → 0.9
    expect(scaleFactor({ mode: "anchor", haveG: 450, recipeG: 500 })).toBe(0.9);
  });
  it("invalid specs fall back to 1× (never 0, NaN or Infinity)", () => {
    expect(scaleFactor({ mode: "yield", targetCookedG: 1200, rawTotalG: 1000, yieldRatio: 0 })).toBe(1);
    expect(scaleFactor({ mode: "anchor", haveG: 450, recipeG: 0 })).toBe(1);
    expect(scaleFactor({ mode: "servings", target: 0, base: 4 })).toBe(1);
    expect(scaleFactor({ mode: "servings", target: Number.NaN, base: 4 })).toBe(1);
  });
  it("3 eggs at 1.5× round to 5 eggs and report the difference", () => {
    const egg = food("egg-whole");
    const s = scaleIngredient({ name: "Egg", raw_grams: 150, display_qty: 3, display_unit: "egg (large)", food: egg }, 1.5);
    // 225 g exact → 4.5 eggs → rounds to 5 (JS Math.round(4.5) = 5) → 250 g, +25 g
    expect(s.displayQty).toBe(5);
    expect(s.grams).toBe(250);
    expect(s.roundingDiffG).toBe(25);
  });
  it("divideMacros never divides by zero", () => {
    expect(divideMacros({ kcal: 100, protein_g: 10, carbs_g: 0, fat_g: 0, fiber_g: 0 }, 0).kcal).toBe(100);
  });
});

describe("pantry deduction", () => {
  const lot = (id: string, qty: number | null, expires: string | null, food_id = "chicken"): PantryLike =>
    ({ id, food_id, name: "Chicken", location: "fridge", qty_g: qty, status: qty == null ? "have" : null, expires_on: expires }) as unknown as PantryLike;

  it("soonest expiry first, spills to the next lot, clamps at 0 with a shortfall", () => {
    const pantry = [lot("late", 400, "2026-12-09"), lot("soon", 300, "2026-12-03")];
    const [line] = planDeduction([{ name: "Chicken", food_id: "chicken", grams: 900 }], pantry);
    expect(line.sources.map((s) => [s.itemId, s.take, s.after])).toEqual([
      ["soon", 300, 0],
      ["late", 400, 0],
    ]);
    expect(line.shortfall).toBe(200);
    expect(afterTake(300, 450)).toEqual({ qty_g: 0, status: "low", depleted: true });
  });
  it("status-only items (spices) and unlinked ingredients are left alone", () => {
    const pantry = [lot("salt", null, null, "salt")];
    expect(planDeduction([{ name: "Salt", food_id: "salt", grams: 5 }, { name: "Mystery", food_id: null, grams: 50 }], pantry)).toEqual([]);
  });
});

describe("targets and progress", () => {
  it("remaining never reports negative calories as 'left' incorrectly", () => {
    const left = remaining({ kcal: 1900, protein_g: 165, carbs_g: 186, fat_g: 55 }, { kcal: 2100, protein_g: 170, carbs_g: 200, fat_g: 70 });
    expect(left.kcal).toBe(-200); // over is shown as over, not hidden
    expect(Number.isFinite(left.protein_g)).toBe(true);
  });
  it("a realistic cut: 87 → 80 kg at ~0.5 kg/week lands ~14 weeks out", () => {
    const pts = Array.from({ length: 28 }, (_, i) => ({ date: `2026-11-${String(i + 1).padStart(2, "0")}`, kg: 89 - (i * 0.5) / 7 + (i % 2 ? 0.3 : -0.3) }));
    const trend = movingAverage(pts);
    // QA finding: fitting the moving average gave −0.44 kg/wk here (warm-up lag); raw points give the true rate
    expect(trendSlope(trend, "2026-11-28")! * 7).toBeGreaterThan(-0.47);
    const slope = trendSlope(pts, "2026-11-28")!;
    close(slope * 7, -0.5, 1);
    const p = projectGoal(trend.at(-1)!.kg, slope, 80, "2026-11-28");
    expect(p.kind).toBe("date");
    if (p.kind === "date") expect(p.weeks).toBeGreaterThan(10);
  });
});

// ── Fuzz: random but plausible inputs never produce NaN / Infinity ──
function rng(seed: number) {
  return () => ((seed = (seed * 1664525 + 1013904223) % 2 ** 32) / 2 ** 32);
}

describe("fuzz: no NaN or Infinity", () => {
  const r = rng(42);
  const pick = <T,>(xs: T[]) => xs[Math.floor(r() * xs.length)];
  const finite = (o: Record<string, number>) => Object.values(o).every(Number.isFinite);
  const weird = [0, -1, Number.NaN, Infinity, 1e-9, 1e7, null as unknown as number, undefined as unknown as number];

  it("recipe totals, scaling and batch shares", () => {
    const foods = FOODS.slice(0, 60).map((f) => food(f.slug));
    for (let i = 0; i < 500; i++) {
      const ings = Array.from({ length: 1 + Math.floor(r() * 10) }, () => ({
        name: "x",
        raw_grams: r() < 0.15 ? pick(weird) : Math.round(r() * 800),
        display_qty: r() < 0.3 ? Math.round(r() * 6) : null,
        display_unit: r() < 0.3 ? pick(["tbsp", "egg (large)", "cup", "g", "scoop"]) : null,
        food: r() < 0.1 ? null : pick(foods),
      }));
      const f = r() < 0.2 ? pick(weird) : r() * 4;
      const t = scaledTotals(ings, scaleFactor({ mode: "servings", target: f, base: pick([1, 2, 4, 0]) }));
      expect(finite(t.totals as never)).toBe(true);
      const batch = { total_kcal: t.totals.kcal, total_protein_g: t.totals.protein_g, total_carbs_g: t.totals.carbs_g, total_fat_g: t.totals.fat_g, cooked_yield_g: pick([0, null, 350, 1200]), servings: pick([0, null, 2, 4]) };
      const g = batchPortionByGrams(batch as never, pick([...weird, 180]));
      if (g) expect(finite(g as never)).toBe(true);
    }
  });

  it("pantry deduction", () => {
    for (let i = 0; i < 300; i++) {
      const pantry = Array.from({ length: Math.floor(r() * 5) }, (_, k) => ({ id: `p${k}`, food_id: pick(["a", "b", "c"]), name: "x", location: "fridge", qty_g: r() < 0.2 ? null : r() < 0.1 ? -5 : r() * 1000, status: null, expires_on: r() < 0.3 ? null : `2026-12-${String(1 + Math.floor(r() * 28)).padStart(2, "0")}` })) as unknown as PantryLike[];
      const lines = planDeduction([{ name: "x", food_id: pick(["a", "b", "c", null]) as string | null, grams: r() < 0.1 ? Number.NaN : r() * 1500 }], pantry);
      for (const l of lines) {
        expect(Number.isFinite(l.shortfall)).toBe(true);
        for (const s of l.sources) {
          expect(s.after).toBeGreaterThanOrEqual(0);
          expect(Number.isFinite(s.take)).toBe(true);
        }
      }
    }
  });

  it("timers parsed from any step text are positive and bounded", () => {
    const words = ["cook", "for", "10", "min", "2-3", "hours", "half", "an", "hour", "30", "seconds", "1.5", "hrs", "a", "minute", "to", "15", "mins", "°C", "200"];
    for (let i = 0; i < 500; i++) {
      const text = Array.from({ length: 8 }, () => pick(words)).join(" ");
      for (const t of stepTimers({ text })) {
        expect(t.sec).toBeGreaterThanOrEqual(5);
        expect(t.sec).toBeLessThanOrEqual(86400);
      }
    }
  });
});
