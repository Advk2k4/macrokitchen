import { describe, expect, it } from "vitest";
import { DEFAULT_STAPLES, FOODS } from "../../supabase/seed-data/foods.mjs";
import { atwaterCheck } from "./units";
import { CATEGORIES } from "./types";

describe("seed foods", () => {
  it("has unique slugs", () => {
    const slugs = FOODS.map((f) => f.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
  });

  it.each(FOODS.filter((f) => f.macro !== false).map((f) => [f.slug, f] as const))("%s passes the Atwater sanity check", (_, f) => {
    const r = atwaterCheck({ kcal: f.kcal, protein_g: f.p, carbs_g: f.c, fat_g: f.f, fiber_g: f.fiber });
    expect(r.ok, `${f.slug}: stated ${f.kcal} vs computed ${r.computed.toFixed(0)}`).toBe(true);
  });

  it("uses known categories and positive unit weights", () => {
    for (const f of FOODS) {
      expect(CATEGORIES as readonly string[]).toContain(f.category);
      for (const [, g] of f.units ?? []) expect(g).toBeGreaterThan(0);
    }
  });

  it("marks calorie-dense fats and nuts as must-weigh", () => {
    for (const slug of ["ghee", "oil-vegetable", "olive-oil", "butter", "cashews", "almonds", "sugar", "heavy-cream"]) {
      expect(FOODS.find((f) => f.slug === slug)?.weigh, slug).toBe(true);
    }
  });

  it("default staples reference real foods and units", () => {
    for (const [slug, , unit] of DEFAULT_STAPLES) {
      const f = FOODS.find((x) => x.slug === slug);
      expect(f, slug).toBeDefined();
      if (unit) expect(f!.units?.map((u) => u[0]), `${slug} unit`).toContain(unit);
    }
  });
});
