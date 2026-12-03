import { describe, expect, it } from "vitest";
import {
  batchDeltas,
  batchExpiry,
  batchPortionByGrams,
  batchPortionByServings,
  proteinSuggestions,
  remaining,
  slotForTime,
  sumSnaps,
  updatedYieldRatio,
  weeklyAverage,
  weeklyChange,
  type BatchLike,
} from "./engine";

// Chicken 65 batch from the recipe tests: 905 kcal raw totals, weighed at 430 g cooked
const batch: BatchLike = { total_kcal: 904.9, total_protein_g: 99.28, total_carbs_g: 0.36, total_fat_g: 54.36, cooked_yield_g: 430, servings: 3 };

describe("batch portions", () => {
  it("180 g of a 430 g batch", () => {
    const m = batchPortionByGrams(batch, 180)!;
    expect(m.kcal).toBeCloseTo(378.8, 1);
    expect(m.protein_g).toBeCloseTo(41.56, 1);
  });
  it("two people eating the whole batch add up to the batch", () => {
    const a = batchPortionByGrams(batch, 250)!;
    const b = batchPortionByGrams(batch, 180)!;
    expect(sumSnaps([a, b]).kcal).toBeCloseTo(904.9, 5);
  });
  it("falls back to servings when not weighed", () => {
    const unweighed = { ...batch, cooked_yield_g: null };
    expect(batchPortionByGrams(unweighed, 180)).toBeNull();
    expect(batchPortionByServings(unweighed, 1)!.kcal).toBeCloseTo(301.63, 1);
    expect(batchPortionByServings(unweighed, 1.5)!.protein_g).toBeCloseTo(49.64, 1);
  });
  it("rejects zero portions", () => {
    expect(batchPortionByGrams(batch, 0)).toBeNull();
    expect(batchPortionByServings(batch, 0)).toBeNull();
  });
});

describe("batch expiry + yield learning", () => {
  it("4 days in the fridge, 60 frozen", () => {
    const cooked = new Date(2026, 11, 1, 19);
    expect(batchExpiry(cooked, "fridge").getDate()).toBe(5);
    expect(batchExpiry(cooked, "freezer").getMonth()).toBe(0); // January
  });
  it("blends the yield ratio toward the latest weighing", () => {
    expect(updatedYieldRatio(null, 0.768)).toBe(0.768);
    expect(updatedYieldRatio(0.7, 0.8)).toBe(0.76);
    expect(updatedYieldRatio(0.7, null)).toBe(0.7);
  });
});

describe("day budget", () => {
  const standard = { kcal: 1900, protein_g: 165, carbs_g: 186, fat_g: 55 };
  it("remaining after a day of logging", () => {
    const eaten = sumSnaps([
      { kcal: 120, protein_g: 24, carbs_g: 3, fat_g: 1.5 }, // whey
      { kcal: 378.8, protein_g: 41.6, carbs_g: 0.2, fat_g: 22.8 }, // chicken 65
      { kcal: 210, protein_g: 42, carbs_g: 6, fat_g: 4.5 }, // core power
    ]);
    const left = remaining(standard, eaten);
    expect(left.kcal).toBeCloseTo(1191.2, 1);
    expect(left.protein_g).toBeCloseTo(57.4, 1);
  });
});

describe("slotForTime", () => {
  it("guesses the meal from the clock", () => {
    expect(slotForTime(new Date(2026, 0, 1, 8))).toBe("breakfast");
    expect(slotForTime(new Date(2026, 0, 1, 13))).toBe("lunch");
    expect(slotForTime(new Date(2026, 0, 1, 16))).toBe("snack");
    expect(slotForTime(new Date(2026, 0, 1, 20))).toBe("dinner");
    expect(slotForTime(new Date(2026, 0, 1, 1))).toBe("snack");
  });
});

describe("proteinSuggestions", () => {
  const whey = { key: "whey", label: "Whey", grams: 31, macros: { kcal: 120, protein_g: 24, carbs_g: 3, fat_g: 1.5 } };
  const yogurt = { key: "yog", label: "Greek yogurt", grams: 170, macros: { kcal: 100, protein_g: 17, carbs_g: 6, fat_g: 0.7 } };
  const ghee = { key: "ghee", label: "Ghee", grams: 10, macros: { kcal: 88, protein_g: 0, carbs_g: 0, fat_g: 10 } };
  const leftovers = { key: "b1", label: "Chicken 65", grams: 100, macros: { kcal: 210, protein_g: 23, carbs_g: 0.1, fat_g: 12.6 }, scalable: true, maxGrams: 150 };

  it("no suggestions once the gap is small", () => {
    expect(proteinSuggestions({ kcal: 500, protein_g: 6, carbs_g: 0, fat_g: 0 }, [whey])).toEqual([]);
  });
  it("ranks by protein density and skips zero-protein foods", () => {
    const r = proteinSuggestions({ kcal: 600, protein_g: 40, carbs_g: 50, fat_g: 20 }, [ghee, leftovers, yogurt, whey]);
    expect(r.map((x) => x.key)).toEqual(["whey", "yog", "b1"]);
  });
  it("sizes a batch portion to the gap, capped at what's left", () => {
    const r = proteinSuggestions({ kcal: 600, protein_g: 40, carbs_g: 50, fat_g: 20 }, [leftovers]);
    expect(r[0].grams).toBe(150); // 174 g would close it, only 150 g left
    expect(r[0].macros.protein_g).toBeCloseTo(34.5, 1);
  });
  it("prefers options that fit the remaining calories", () => {
    const r = proteinSuggestions({ kcal: 90, protein_g: 30, carbs_g: 0, fat_g: 0 }, [whey, yogurt]);
    expect(r[0].key).toBe("yog");
    expect(r[1].fits).toBe(false);
  });
});

describe("weight trend", () => {
  const pts = [
    { date: "2026-11-20", kg: 87.4 },
    { date: "2026-11-22", kg: 87.0 },
    { date: "2026-11-24", kg: 86.9 },
    { date: "2026-11-27", kg: 86.6 },
    { date: "2026-11-29", kg: 86.2 },
    { date: "2026-12-01", kg: 86.3 },
  ];
  it("7-day average", () => {
    expect(weeklyAverage(pts, "2026-12-01")).toBeCloseTo(86.37, 2); // 27th, 29th, 1st
    expect(weeklyAverage(pts, "2026-11-10")).toBeNull();
  });
  it("week-over-week change", () => {
    // prev window ends 11-24: 87.4, 87.0, 86.9 → 87.1
    expect(weeklyChange(pts, "2026-12-01")).toBeCloseTo(-0.73, 2);
  });
});

describe("batchDeltas (local mirror of the leftovers trigger)", () => {
  const l = (batch_id: string | null, grams: number | null, servings: number | null = null, deleted_at: string | null = null) => ({ batch_id, grams, servings, deleted_at });
  it("draws down on insert and returns on delete / soft delete", () => {
    expect(batchDeltas(null, l("b", 200))).toEqual([{ batchId: "b", g: -200, s: 0 }]);
    expect(batchDeltas(l("b", 200), null)).toEqual([{ batchId: "b", g: 200, s: 0 }]);
    expect(batchDeltas(l("b", 200), l("b", 200, null, "now"))).toEqual([{ batchId: "b", g: 200, s: 0 }]);
    expect(batchDeltas(l("b", 200, null, "now"), l("b", 200))).toEqual([{ batchId: "b", g: -200, s: 0 }]);
  });
  it("edits move the difference; switching batch returns to the old one", () => {
    expect(batchDeltas(l("b", 180), l("b", 150))).toEqual([{ batchId: "b", g: 30, s: 0 }]);
    expect(batchDeltas(l("a", 100, 1), l("b", 50, 0.5))).toEqual([
      { batchId: "a", g: 100, s: 1 },
      { batchId: "b", g: -50, s: -0.5 },
    ]);
    expect(batchDeltas(l(null, 100), l(null, 120))).toEqual([]);
    expect(batchDeltas(l("b", 100), l("b", 100))).toEqual([]);
  });
});

describe("first-run targets", () => {
  it("fills carbs and fat from calories and protein", async () => {
    const { splitMacros } = await import("./engine");
    expect(splitMacros(2000, 150)).toEqual({ kcal: 2000, protein_g: 150, carbs_g: 199, fat_g: 67 });
    expect(splitMacros(1000, 250).carbs_g).toBe(0);
  });
});
