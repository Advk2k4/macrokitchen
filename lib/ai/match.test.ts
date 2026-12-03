import { describe, expect, it } from "vitest";
import { bestMatch, clearMatch, matchScore, proposalMacros, searchTerms } from "./match";

const foods = [
  { id: "cb", name: "Chicken breast, boneless skinless, raw" },
  { id: "cb2", name: "Chicken, broiler or fryers, breast, skinless, boneless, meat only, raw" },
  { id: "ct", name: "Chicken thigh, boneless skinless, raw" },
  { id: "cash", name: "Cashews, raw" },
  { id: "km", name: "Kasuri methi (dried fenugreek leaves)" },
  { id: "cs", name: "Cumin seeds (jeera)" },
  { id: "cp", name: "Cumin powder" },
  { id: "gy", name: "Greek yogurt, plain, non-fat" },
];

describe("food matching", () => {
  it("matches the obvious food", () => {
    expect(bestMatch("chicken breast", foods)?.id).toBe("cb");
    expect(bestMatch("450g boneless chicken thighs", foods)?.id).toBe("ct");
    expect(bestMatch("cashews", foods)?.id).toBe("cash");
    expect(bestMatch("kaju", foods)?.id).toBe("cash");
  });
  it("understands Indian names", () => {
    expect(bestMatch("kasuri methi", foods)?.id).toBe("km");
    expect(bestMatch("jeera", foods)?.id).toBe("cs");
    expect(bestMatch("cumin powder", foods)?.id).toBe("cp");
    expect(bestMatch("dahi", foods)?.id).toBe("gy");
  });
  it("refuses weak matches", () => {
    expect(bestMatch("saffron", foods)).toBeNull();
    expect(matchScore("chicken stock", "Chicken breast, boneless skinless, raw")).toBeLessThan(0.5);
  });
  it("reads coloured peppers as bell pepper, not chilli flakes or black pepper", () => {
    const peppers = [
      { id: "bp", name: "Bell pepper (capsicum)" },
      { id: "blk", name: "Black pepper" },
      { id: "rpf", name: "Red pepper flakes" },
    ];
    expect(bestMatch("Red peppers", peppers)?.id).toBe("bp");
    expect(bestMatch("1 green bell pepper", peppers)?.id).toBe("bp");
    expect(bestMatch("red pepper flakes", peppers)?.id).toBe("rpf");
    expect(bestMatch("black pepper", peppers)?.id).toBe("blk");
  });
  it("links a typed name only when it's clear", () => {
    const pantry = [...foods, { id: "on", name: "Onion, raw" }, { id: "ro", name: "Red onion" }, { id: "pn", name: "Paneer (Indian cottage cheese)" }];
    expect(clearMatch("onions", pantry)?.id).toBe("on");
    expect(clearMatch("paneer", pantry)?.id).toBe("pn");
    expect(clearMatch("kasuri methi", pantry)?.id).toBe("km");
    expect(clearMatch("chicken", pantry)).toBeNull(); // breast vs thigh
    expect(clearMatch("dish soap", pantry)).toBeNull();
  });
  it("builds ilike search terms", () => {
    expect(searchTerms("Kasuri methi")).toEqual(["fenugreek", "kasuri", "methi"]);
  });
});

describe("proposal macros", () => {
  const chicken = { name: "Chicken breast", kcal: 120, protein_g: 22.5, carbs_g: 0, fat_g: 2.6, fiber_g: 0, macro_relevant: true, density_g_per_ml: null };
  it("uses the foods database and flags unknown ingredients", () => {
    const r = proposalMacros(
      [
        { name: "chicken breast", grams: 450, food_id: "cb", food_name: "Chicken breast", food: chicken },
        { name: "mystery masala", grams: 10, food_id: null, food_name: null, food: null },
      ],
      2,
    );
    expect(r.total.kcal).toBe(540);
    expect(r.perServing.protein_g).toBe(50.6);
    expect(r.unmatched).toEqual(["mystery masala"]);
  });
});
