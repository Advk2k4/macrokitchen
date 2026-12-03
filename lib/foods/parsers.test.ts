import { describe, expect, it } from "vitest";
import search from "../../tests/fixtures/usda-search.json";
import branded from "../../tests/fixtures/usda-branded.json";
import detail from "../../tests/fixtures/usda-food-171077.json";
import { parseUsdaFood, rankCandidates, sameBarcode, upcCandidates, type UsdaFood } from "./usda";
import { parseOffProduct } from "./off";
import { guessCategory, guessStore, tidyName } from "./categorize";

describe("USDA parser", () => {
  const foods = (search as { foods: UsdaFood[] }).foods;

  it("parses SR Legacy chicken breast", () => {
    const c = parseUsdaFood(foods.find((f) => f.fdcId === 171077)!)!;
    expect(c).toMatchObject({ source: "usda", source_ref: "171077", kcal: 120, protein_g: 22.5, fat_g: 2.62, verified: true });
    expect(c.category).toBe("Meat & Seafood");
  });

  it("falls back to Atwater energy for Foundation foods and clamps negative carbs", () => {
    const f = parseUsdaFood(foods.find((f) => f.fdcId === 2646170)!)!;
    expect(f.kcal).toBe(112); // specific Atwater (2048) preferred over general (2047)
    const skin = parseUsdaFood(foods.find((f) => f.fdcId === 2727569)!)!;
    expect(skin.carbs_g).toBe(0);
  });

  it("parses a branded drink with serving unit and barcode", () => {
    const c = parseUsdaFood((branded as { foods: UsdaFood[] }).foods.find((f) => f.fdcId === 2742751)!)!;
    expect(c).toMatchObject({ brand: "Core Power-KO", barcode: "00811620020633", kcal: 56, protein_g: 10.1, verified: false, density_g_per_ml: 1 });
    expect(c.units[0]).toEqual({ unit: "serving (1 bottle)", grams: 414, is_purchase_unit: false });
    expect(c.category).toBe("Protein & Supplements");
  });

  it("parses detail portions", () => {
    const c = parseUsdaFood(detail as unknown as UsdaFood)!;
    expect(c.units.map((u) => u.unit)).toEqual(["4 oz", "package", "piece"]);
    expect(c.units[0].grams).toBe(113);
  });

  it("generates barcode variants", () => {
    expect(upcCandidates("811620020633")).toContain("00811620020633");
    expect(sameBarcode("811620020633", "00811620020633")).toBe(true);
    expect(sameBarcode("123", "1234")).toBe(false);
  });
});

describe("Open Food Facts parser", () => {
  // Hand-written in the shape of an OFF v2 product (the API was down when fixtures were captured)
  const product = {
    code: "8901058000290",
    product_name: "SCHEZWAN CHUTNEY",
    brands: "Ching's Secret,Capital Foods",
    serving_size: "15 g",
    serving_quantity: 15,
    quantity: "250 g",
    product_quantity: "250",
    categories_tags: ["en:condiments", "en:sauces"],
    nutriments: { "energy-kcal_100g": 150, proteins_100g: 2, carbohydrates_100g: 20, fat_100g: 7, sodium_100g: 2.4, sugars_100g: 10 },
  };

  it("normalizes values and units", () => {
    const c = parseOffProduct(product)!;
    expect(c).toMatchObject({ source: "off", barcode: "8901058000290", name: "Schezwan Chutney", brand: "Ching's Secret", kcal: 150, sodium_mg: 2400 });
    expect(c.units).toEqual([
      { unit: "serving (15 g)", grams: 15, is_purchase_unit: false },
      { unit: "package (250 g)", grams: 250, is_purchase_unit: true },
    ]);
    expect(c.category).toBe("Sauces & Condiments");
    expect(c.default_store).toBe("indian");
  });

  it("converts kJ when kcal is missing", () => {
    const c = parseOffProduct({ ...product, nutriments: { "energy-kj_100g": 418.4, proteins_100g: 1, carbohydrates_100g: 1, fat_100g: 1 } })!;
    expect(c.kcal).toBe(100);
  });

  it("rejects products without macros", () => {
    expect(parseOffProduct({ code: "1", product_name: "x", nutriments: {} })).toBeNull();
  });
});

describe("categorize", () => {
  it("guesses categories and stores", () => {
    expect(guessCategory("Kasuri Methi")).toBe("Spices & Masalas");
    expect(guessCategory("Buldak Hot Chicken Flavor Sauce")).toBe("Sauces & Condiments");
    expect(guessStore("MDH Chana Masala")).toBe("indian");
    expect(guessStore("Kirkland chicken breast")).toBe("regular");
    expect(guessCategory("Green bell pepper")).toBe("Produce");
    expect(guessCategory("Chicken breast, raw")).toBe("Meat & Seafood");
    expect(tidyName("GREEK YOGURT, NONFAT")).toBe("Greek Yogurt, Nonfat");
  });
});

describe("USDA ranking", () => {
  it("puts the plain whole food ahead of processed variants", () => {
    const list = [
      { name: "Lunchmeat, chicken breast, sliced", verified: true },
      { name: "Chicken breast tenders, breaded, uncooked", verified: true },
      { name: "Chicken, breast, boneless, skinless, raw", verified: true },
      { name: "Chicken breast strips", verified: false },
    ];
    expect(rankCandidates("chicken breast", list)[0].name).toBe("Chicken, breast, boneless, skinless, raw");
    const yog = [
      { name: "Yogurt, Greek, Blueberry, CHOBANI", verified: true },
      { name: "Yogurt, Greek, plain, nonfat", verified: true },
    ];
    expect(rankCandidates("greek yogurt", yog)[0].name).toBe("Yogurt, Greek, plain, nonfat");
  });
});
