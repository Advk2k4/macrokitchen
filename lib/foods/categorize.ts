import type { ShelfLife } from "./types";

/** Default shelf life (days) per category. Individual foods can override. */
export const CATEGORY_SHELF_LIFE: Record<string, ShelfLife> = {
  "Meat & Seafood": { fridge: 2, freezer: 270 },
  "Eggs & Dairy": { fridge: 14, opened: 7 },
  Produce: { fridge: 7, pantry: 5 },
  "Grains & Dal": { pantry: 365 },
  "Spices & Masalas": { pantry: 365 },
  "Sauces & Condiments": { pantry: 365, opened: 90 },
  "Oils & Fats": { pantry: 365 },
  "Nuts & Seeds": { pantry: 180, freezer: 365 },
  "Protein & Supplements": { pantry: 365 },
  Frozen: { freezer: 240 },
  Snacks: { pantry: 120 },
  Beverages: { pantry: 180, opened: 3 },
  Baking: { pantry: 365 },
  Other: { pantry: 180 },
};

const RULES: [RegExp, string][] = [
  [/\b(whey|protein powder|casein|core power|protein shake|premier protein|isolate|creatine)\b/i, "Protein & Supplements"],
  [/\b(frozen)\b/i, "Frozen"],
  // sauces and spice mixes before meat, so "Hot Chicken Flavor Sauce" / "Chicken 65 Masala" aren't filed as meat
  [/\b(sauce|ketchup|chutney|schezwan|buldak|mayo|mayonnaise|mustard sauce|vinegar|paste|dressing|salsa|pickle|achaar)\b/i, "Sauces & Condiments"],
  [/\b(masala|turmeric|haldi|cumin|jeera|coriander powder|chil+i powder|cardamom|clove|cinnamon|black pepper|peppercorns?|methi|hing|asafoetida|ajwain|spice|seasoning)\b/i, "Spices & Masalas"],
  [/\b(chicken|beef|steak|pork|lamb|mutton|goat|turkey|fish|salmon|tuna|shrimp|prawn|bacon|sausage|ground meat)\b/i, "Meat & Seafood"],
  [/\b(egg|milk|yogurt|yoghurt|curd|dahi|paneer|cheese|cream|butter|kefir|skyr|cottage)\b/i, "Eggs & Dairy"],
  [/\b(ghee|oil)\b/i, "Oils & Fats"],
  [/\b(rice|dal|daal|lentil|chickpea|chana|toor|moong|masoor|urad|rajma|bean|oats|flour|atta|besan|maida|poha|pasta|noodle|spaghetti|bread|tortilla|roti|quinoa)\b/i, "Grains & Dal"],
  [/\b(cashew|almond|peanut|walnut|pistachio|seeds?|nut butter)\b/i, "Nuts & Seeds"],
  [/\b(chips|cookie|cracker|bar|namkeen|bhujia|popcorn|chocolate)\b/i, "Snacks"],
  [/\b(juice|soda|water|tea|coffee|drink|beverage|kombucha)\b/i, "Beverages"],
  [/\b(sugar|baking|yeast|cocoa|stevia|monk fruit|sweetener|vanilla|honey|cornstarch)\b/i, "Baking"],
  [/\b(onion|garlic|ginger|tomato|potato|spinach|pepper|capsicum|carrot|cabbage|cilantro|lettuce|cucumber|banana|apple|berry|berries|lemon|lime|avocado|broccoli|cauliflower|mushroom|vegetable|fruit)\b/i, "Produce"],
];

// Words that usually mean an Indian grocery run
const INDIAN = /\b(masala|dal|daal|toor|moong|masoor|urad|chana|atta|besan|poha|paneer|ghee|methi|hing|ajwain|haldi|jeera|garam|chaat|tandoori|kashmiri|curry leaves|basmati|byadgi|kala namak|amul|mdh|everest|shan|ching|haldiram|deep|swad|laxmi|gits|parle|britannia)\b/i;

export function guessCategory(name: string, hint?: string | null): string {
  const text = `${name} ${hint ?? ""}`;
  for (const [re, cat] of RULES) if (re.test(text)) return cat;
  return "Other";
}

export function guessStore(name: string, brand?: string | null): "indian" | "regular" {
  return INDIAN.test(`${name} ${brand ?? ""}`) ? "indian" : "regular";
}

export function shelfLifeFor(category: string): ShelfLife {
  return CATEGORY_SHELF_LIFE[category] ?? CATEGORY_SHELF_LIFE.Other;
}

/** USDA/OFF names are often SHOUTING or "Chicken, breast, raw" style. Make them readable. */
export function tidyName(raw: string): string {
  let s = raw.trim().replace(/\s+/g, " ");
  if (s === s.toUpperCase() && /[A-Z]/.test(s)) {
    s = s.toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase());
  }
  return s;
}
