import { describe, expect, it } from "vitest";
import { gramsForLine, isoMinutes, parseIngredientLine as p, parseYield } from "./ingredients";
import { extractJsonLdRecipe, heuristicRecipe, heuristicSplit, htmlToText, youtubeId, youtubeInfo } from "./extract";

describe("parseIngredientLine", () => {
  it("reads amounts, units and names", () => {
    expect(p("2 tbsp ghee")).toMatchObject({ qty: 2, unit: "tbsp", name: "ghee" });
    expect(p("500g boneless chicken thighs")).toMatchObject({ qty: 500, unit: "g", name: "boneless chicken thighs" });
    expect(p("1 ½ cups basmati rice, rinsed")).toMatchObject({ qty: 1.5, unit: "cup", name: "basmati rice", note: "rinsed" });
    expect(p("1½ Tbsp. olive oil")).toMatchObject({ qty: 1.5, unit: "tbsp", name: "olive oil" });
    expect(p("1/2 tsp turmeric")).toMatchObject({ qty: 0.5, unit: "tsp", name: "turmeric" });
    expect(p("¾ cup thick yogurt (dahi)")).toMatchObject({ qty: 0.75, unit: "cup", name: "thick yogurt", note: "dahi" });
    expect(p("1 T sugar")).toMatchObject({ qty: 1, unit: "tbsp" });
    expect(p("1 t salt")).toMatchObject({ qty: 1, unit: "tsp" });
  });

  it("handles counts, ranges, packs and bullets", () => {
    expect(p("2 large onions, finely sliced")).toMatchObject({ qty: 2, unit: null, name: "large onions", note: "finely sliced" });
    expect(p("1 tomato")).toMatchObject({ qty: 1, unit: null, name: "tomato" });
    expect(p("2-3 green chillies")).toMatchObject({ qty: 2.5, unit: null, name: "green chillies" });
    expect(p("1 (400 g) can chickpeas, drained")).toMatchObject({ qty: 400, unit: "g", name: "chickpeas" });
    expect(p("2 x 200g packs paneer")).toMatchObject({ qty: 400, unit: "g", name: "paneer" });
    expect(p("- 4 cloves garlic")).toMatchObject({ qty: 4, unit: "clove", name: "garlic" });
    expect(p("• 1 kg chicken")).toMatchObject({ qty: 1, unit: "kg", name: "chicken" });
  });

  it("marks to-taste and optional items", () => {
    expect(p("Salt to taste")).toMatchObject({ qty: null, name: "Salt", toTaste: true, optional: true });
    expect(p("a pinch of hing")).toMatchObject({ qty: 1, unit: "pinch", name: "hing" });
    expect(p("10 g kasuri methi (optional)")).toMatchObject({ qty: 10, unit: "g", name: "kasuri methi", optional: true });
    expect(p("Fresh coriander, for garnish")).toMatchObject({ qty: null, toTaste: true });
  });
});

describe("real recipe-site lines", () => {
  it("cleans up nested brackets, descriptors and prep words", () => {
    expect(p("500 grams chicken ((preferably bone-in, boneless is okay)) 1.1 lbs.")).toMatchObject({ qty: 500, unit: "g", name: "chicken" });
    expect(p("8 boneless, skinless chicken breasts cut into 2.5cm cubes")).toMatchObject({ qty: 8, name: "boneless skinless chicken breasts", note: "cut into 2.5cm cubes" });
    expect(p("2 red peppers deseeded and cut into chunks")).toMatchObject({ qty: 2, name: "red peppers" });
    expect(p("½ cup hot water ((or light coconut milk))")).toMatchObject({ qty: 0.5, unit: "cup", name: "hot water", note: "or light coconut milk" });
    expect(p("¼ cup yogurt (or 1½ tbsp cashew butter)").note).toBe("or 1½ tbsp cashew butter");
    expect(p("½ to ¾ teaspoon salt ((adjust as needed))")).toMatchObject({ qty: 0.625, unit: "tsp", name: "salt" });
    expect(p("4 cloves")).toMatchObject({ qty: 4, unit: null, name: "cloves" });
    expect(p("1 cup (3 medium) onions ((fine chopped))")).toMatchObject({ qty: 1, unit: "cup", name: "onions" });
  });
});

describe("gramsForLine", () => {
  const egg = [{ unit: "egg (large)", grams: 50, is_purchase_unit: false }, { unit: "dozen", grams: 600, is_purchase_unit: true }];
  it("uses the food's units, density and loose fallbacks", () => {
    expect(gramsForLine(p("3 eggs"), { density_g_per_ml: null }, egg)).toMatchObject({ grams: 150, approximate: false, unit: "egg (large)" });
    expect(gramsForLine(p("2 tbsp ghee"), { density_g_per_ml: 0.91 })?.grams).toBeCloseTo(26.9, 1);
    expect(gramsForLine(p("1 cup milk"), { density_g_per_ml: null })).toMatchObject({ grams: 240, approximate: true });
    expect(gramsForLine(p("4 cloves garlic"), null)).toMatchObject({ grams: 16, approximate: true });
    expect(gramsForLine(p("2 onions"), null)).toBeNull();
    expect(gramsForLine(p("Salt to taste"), null)).toBeNull();
  });
});

describe("times and yields", () => {
  it("parses ISO durations and yields", () => {
    expect(isoMinutes("PT1H20M")).toBe(80);
    expect(isoMinutes("P0DT0H45M")).toBe(45);
    expect(isoMinutes("PT90S")).toBe(2);
    expect(isoMinutes("30 minutes")).toBe(30);
    expect(isoMinutes(undefined)).toBeNull();
    expect(parseYield(["4", "4 servings"])).toBe(4);
    expect(parseYield("Serves 4-6")).toBe(5);
    expect(parseYield(2)).toBe(2);
    expect(parseYield("a lot")).toBeNull();
  });
});

const PAGE = `<html><head><title>Butter Chicken | Some Blog</title>
<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"WebPage","name":"x"},
{"@type":["Recipe"],"name":"Easy Butter Chicken","description":"Creamy &amp; mild.","recipeYield":["4","4 servings"],
"prepTime":"PT15M","totalTime":"PT45M","recipeCuisine":["Indian"],
"recipeIngredient":["500 g chicken thighs","2 tbsp butter","1 cup tomato puree"],
"recipeInstructions":[{"@type":"HowToSection","name":"Cook","itemListElement":[{"@type":"HowToStep","text":"Brown the chicken."},{"@type":"HowToStep","text":"Add the sauce &amp; simmer."}]}]}]}</script>
</head><body><nav>Home</nav><h1>Butter chicken</h1><p>Intro text</p><script>var x=1</script></body></html>`;

describe("extract", () => {
  it("reads schema.org Recipe from @graph with sections", () => {
    const r = extractJsonLdRecipe(PAGE, "https://example.com/bc");
    expect(r).toMatchObject({ title: "Easy Butter Chicken", description: "Creamy & mild.", servings: 4, prep_min: 15, cook_min: 30, cuisine: "Indian", source_url: "https://example.com/bc" });
    expect(r?.ingredients).toEqual(["500 g chicken thighs", "2 tbsp butter", "1 cup tomato puree"]);
    expect(r?.steps).toEqual(["Brown the chicken.", "Add the sauce & simmer."]);
  });

  it("returns null without a recipe and strips pages to text", () => {
    expect(extractJsonLdRecipe("<html><body>hi</body></html>")).toBeNull();
    const t = htmlToText(PAGE);
    expect(t).toContain("Butter chicken");
    expect(t).not.toContain("var x");
    expect(t).not.toContain("Home");
  });

  it("finds YouTube ids and descriptions", () => {
    expect(youtubeId("https://www.youtube.com/watch?v=abc123XYZ_0&t=4")).toBe("abc123XYZ_0");
    expect(youtubeId("https://youtu.be/abc123XYZ_0")).toBe("abc123XYZ_0");
    expect(youtubeId("https://youtube.com/shorts/abc123XYZ_0")).toBe("abc123XYZ_0");
    expect(youtubeId("https://example.com/watch?v=1")).toBeNull();
    const html = `<script>var ytInitialPlayerResponse = {"videoDetails":{"title":"Dhaba Chicken","shortDescription":"Ingredients:\\n500g chicken\\n2 tbsp oil","author":"Chef"}}</script>`;
    expect(youtubeInfo(html)).toEqual({ title: "Dhaba Chicken", description: "Ingredients:\n500g chicken\n2 tbsp oil", channel: "Chef" });
  });

  it("splits notes into a recipe without AI", () => {
    const r = heuristicRecipe("Egg bhurji\nServes 2\nIngredients:\n4 eggs\n1 onion, chopped\nSalt to taste\nMethod:\n1. Fry the onion.\n2. Add eggs and scramble.");
    expect(r).toMatchObject({ title: "Egg bhurji", servings: 2 });
    expect(r.ingredients).toEqual(["4 eggs", "1 onion, chopped", "Salt to taste"]);
    expect(r.steps).toEqual(["Fry the onion.", "Add eggs and scramble."]);
  });

  it("splits pasted notes with several recipes", () => {
    const notes = "Egg bhurji\n4 eggs\n1 onion\n\nFry it all.\n\nChicken tikka\nIngredients\n500 g chicken\n100 g yogurt\nAir fry 12 min.\n";
    const parts = heuristicSplit(notes);
    expect(parts.map((x) => x.title)).toEqual(["Egg bhurji", "Chicken tikka"]);
    expect(parts[1].text).toContain("100 g yogurt");
    expect(heuristicSplit("4 eggs\n1 onion")).toHaveLength(1);
  });
});
