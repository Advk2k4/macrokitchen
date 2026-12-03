// Matching free text from the model ("kasuri methi", "450g chicken breast") to foods / pantry rows.
// Pure (see match.test.ts). The model never invents macros: names are matched to the foods database.

import { recipeTotals, divideMacros, type EngineIngredient } from "../recipes/engine";
import { round, type Macros } from "../foods/units";

const STOP = new Set(["raw", "fresh", "the", "a", "of", "and", "or", "with", "boneless", "skinless", "large", "small", "medium", "whole", "chopped", "sliced", "dried", "plain", "natural", "hot", "cold", "warm"]);

/** Indian / common aliases → the word the foods table uses. */
const ALIASES: Record<string, string> = {
  methi: "fenugreek",
  jeera: "cumin",
  haldi: "turmeric",
  dhania: "coriander",
  elaichi: "cardamom",
  kaju: "cashew",
  cashews: "cashew",
  dahi: "yogurt",
  curd: "yogurt",
  paneer: "paneer",
  atta: "wheat flour",
  maida: "all-purpose flour",
  besan: "chickpea flour",
  ghee: "ghee",
  eggs: "egg",
  breasts: "breast",
  thighs: "thigh",
  onions: "onion",
  tomatoes: "tomato",
  chillies: "chili",
  chilli: "chili",
  chilies: "chili",
  peppers: "pepper",
  capsicum: "bell pepper",
  double: "heavy",
  aubergine: "eggplant",
  courgette: "zucchini",
  prawns: "shrimp",
  mince: "ground",
  yoghurt: "yogurt",
  purée: "puree",
};

/** Multi-word names rewritten before splitting into words. */
const PHRASES: [RegExp, string][] = [
  // "red peppers" / "green bell pepper" are bell peppers; "red pepper flakes / powder" are chilli, so left alone.
  [/\b(?:red|green|yellow|orange)(?: bell)? peppers?\b(?! (?:flakes?|powder|paste|sauce))/g, "bell pepper"],
  [/\bsweet peppers?\b/g, "bell pepper"],
];

export function normalize(s: string): string {
  let t = s.toLowerCase().replace(/[()[\],.;:/]/g, " ").replace(/\s+/g, " ").trim();
  for (const [re, to] of PHRASES) t = t.replace(re, to);
  return t;
}

/** Crude plural stripping: "dishes" → "dish", "cashews" → "cashew"; "glass" stays. */
const stem = (w: string) => (/(sh|ch|x|ss)es$/.test(w) ? w.slice(0, -2) : w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);

/** Each meaningful word with its alias words, e.g. "jeera" → ["jeera", "cumin"]. Numbers and filler words are dropped. */
export function wordGroups(s: string): string[][] {
  return normalize(s)
    .split(" ")
    .filter((w) => w.length > 1 && !STOP.has(w) && !/\d/.test(w))
    .map((w) => [...new Set([stem(w), ...(ALIASES[w] ?? "").split(" ").filter(Boolean).map(stem)])]);
}

export function tokens(s: string): string[] {
  return [...new Set(wordGroups(s).flat())];
}

/**
 * 0..1. Mostly "how many of the query's words does the candidate have" (squared, so one shared word out of
 * two isn't a match), plus a little for a short, same-first-word candidate.
 */
export function matchScore(query: string, candidate: string): number {
  const q = wordGroups(query);
  const c = wordGroups(candidate);
  if (!q.length || !c.length) return 0;
  const cset = new Set(c.flat());
  const qset = new Set(q.flat());
  const coverage = q.filter((g) => g.some((w) => cset.has(w))).length / q.length;
  if (!coverage) return 0;
  const precision = c.filter((g) => g.some((w) => qset.has(w))).length / c.length;
  const lead = q[0].some((w) => c[0].includes(w)) ? 0.1 : 0;
  return round(Math.min(1, coverage * coverage * 0.8 + precision * 0.1 + lead), 3);
}

/** Best candidate above `min` (default 0.5), else null. */
export function bestMatch<T extends { name: string }>(query: string, candidates: T[], min = 0.5): (T & { score: number }) | null {
  let best: (T & { score: number }) | null = null;
  for (const c of candidates) {
    const score = matchScore(query, c.name);
    if (score >= min && (!best || score > best.score)) best = { ...c, score };
  }
  return best;
}

/**
 * The saved food a short typed name clearly means, or null when it's unclear. Used where linking is a guess the
 * user doesn't see (Enter in the grocery box): "onions" → Onion, "paneer" → Paneer, but "chicken" stays plain
 * text because breast and thigh tie. Needs every typed word matched and a clear lead over the runner-up.
 */
export function clearMatch<T extends { name: string }>(query: string, candidates: T[]): T | null {
  const q = wordGroups(query);
  if (!q.length) return null;
  const scored = candidates
    .map((c) => ({ c, s: matchScore(query, c.name) }))
    .filter(({ c }) => {
      const cset = new Set(wordGroups(c.name).flat());
      return q.every((g) => g.some((w) => cset.has(w)));
    })
    .sort((a, b) => b.s - a.s);
  const [best, next] = scored;
  if (!best || best.s < 0.85) return null;
  if (next && best.s - next.s < 0.05) return null;
  return best.c;
}

/** Search terms for a SQL ilike prefilter: the most specific words first. */
export function searchTerms(query: string): string[] {
  return tokens(query)
    .sort((a, b) => b.length - a.length)
    .slice(0, 4);
}

// ── Recipe proposals ─────────────────────────────────────────

export interface ProposedIngredient {
  name: string;
  grams: number | null;
  optional?: boolean;
  note?: string | null;
}

export interface MatchedIngredient extends ProposedIngredient {
  food_id: string | null;
  food_name: string | null;
}

/**
 * Totals and per-serving macros for proposed ingredients, using only matched foods. Unmatched ingredients
 * (and ones with no grams that matter) are listed so the card can flag them.
 */
export function proposalMacros(ings: (MatchedIngredient & { food: EngineIngredient["food"] })[], servings: number): { total: Macros; perServing: Macros; unmatched: string[]; rawGrams: number } {
  const { totals, unmatched, rawGrams } = recipeTotals(
    ings.map((i) => ({ food_id: i.food_id, name: i.name, raw_grams: i.grams, optional: !!i.optional, food: i.food })) as EngineIngredient[],
  );
  const r = (m: Macros) => ({ kcal: round(m.kcal), protein_g: round(m.protein_g, 1), carbs_g: round(m.carbs_g, 1), fat_g: round(m.fat_g, 1), fiber_g: round(m.fiber_g, 1) });
  return { total: r(totals), perServing: r(divideMacros(totals, servings)), unmatched, rawGrams: round(rawGrams) };
}
