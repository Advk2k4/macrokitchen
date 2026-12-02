// Ingredient lines from recipe sites, notes and videos ("1 ½ cups basmati rice, rinsed", "2 tbsp ghee",
// "500g boneless chicken thighs", "salt to taste") → quantity, unit and name. Pure and unit-tested; turning
// the result into grams needs the matched food (its own units and density), see gramsForLine.

import { toGrams, type GramResult } from "../foods/units";
import type { Food, FoodUnit } from "../foods/types";

export interface ParsedLine {
  raw: string;
  qty: number | null;
  /** canonical unit ("g", "tbsp", "cup", "clove", …) or null for a bare count ("2 onions") */
  unit: string | null;
  name: string;
  note: string | null;
  optional: boolean;
  /** "to taste", "a pinch": no amount needed */
  toTaste: boolean;
}

const FRACTIONS: Record<string, number> = { "½": 0.5, "⅓": 1 / 3, "⅔": 2 / 3, "¼": 0.25, "¾": 0.75, "⅕": 0.2, "⅛": 0.125, "⅜": 0.375, "⅝": 0.625, "⅞": 0.875, "⅙": 1 / 6, "⅚": 5 / 6 };

const UNIT_ALIASES: [RegExp, string][] = [
  [/^(?:kilo(?:gram)?s?|kgs?)$/, "kg"],
  [/^(?:grams?|grammes?|gms?|gr|g)$/, "g"],
  [/^(?:milli(?:litre|liter)s?|mls?)$/, "ml"],
  [/^(?:litres?|liters?|ltrs?|l)$/, "l"],
  [/^(?:tablespoons?|tbsps?|tbls?|tbs|tb)$/, "tbsp"],
  [/^(?:teaspoons?|tsps?)$/, "tsp"],
  [/^(?:cups?|c)$/, "cup"],
  [/^(?:ounces?|oz)$/, "oz"],
  [/^(?:fl\.? ?oz|fluid ounces?)$/, "fl oz"],
  [/^(?:pounds?|lbs?)$/, "lb"],
  [/^(?:cloves?)$/, "clove"],
  [/^(?:pinch(?:es)?)$/, "pinch"],
  [/^(?:cans?|tins?)$/, "can"],
  [/^(?:pieces?|pcs?)$/, "piece"],
  [/^(?:inch(?:es)?|in)$/, "inch"],
  [/^(?:sprigs?)$/, "sprig"],
  [/^(?:bunch(?:es)?)$/, "bunch"],
  [/^(?:handfuls?)$/, "handful"],
  [/^(?:sticks?)$/, "stick"],
  [/^(?:scoops?)$/, "scoop"],
  [/^(?:slices?)$/, "slice"],
  [/^(?:packets?|packs?|pkts?)$/, "packet"],
  [/^(?:dash(?:es)?)$/, "dash"],
];

function canonicalUnit(word: string): string | null {
  const w = word.replace(/\.$/, "");
  // recipe shorthand: capital T is a tablespoon, small t a teaspoon
  if (w === "T") return "tbsp";
  if (w === "t") return "tsp";
  const lower = w.toLowerCase();
  for (const [re, unit] of UNIT_ALIASES) if (re.test(lower)) return unit;
  return null;
}

/** "1", "1.5", "1,5", "1/2", "1 1/2", "1½", "½", "2-3" (→ 2.5), "2 to 3" */
function readNumber(s: string): { value: number; rest: string } | null {
  const str = s.replace(/^\s+/, "");
  // a leading unicode fraction, alone or after a whole number ("½", "1½", "1 ½")
  const frac = str.match(new RegExp(`^(\\d+)?\\s*([${Object.keys(FRACTIONS).join("")}])`));
  if (frac) return withRange(Number(frac[1] ?? 0) + FRACTIONS[frac[2]], str.slice(frac[0].length));
  const one = /^(\d+(?:[.,]\d+)?)(?:\s+(\d+)\/(\d+)|\s*\/\s*(\d+))?/;
  const m = str.match(one);
  if (!m) return null;
  let v = parseFloat(m[1].replace(",", "."));
  if (m[2]) v += Number(m[2]) / Number(m[3]);
  else if (m[4]) v = v / Number(m[4]);
  return withRange(v, str.slice(m[0].length));
}

/** ranges: "2-3", "2 – 3", "½ to ¾": use the middle */
function withRange(v: number, rest: string): { value: number; rest: string } {
  const range = rest.match(new RegExp(`^\\s*(?:-|–|—|to|or)\\s*(?=[\\d${Object.keys(FRACTIONS).join("")}])`));
  if (range) {
    const hi = readNumber(rest.slice(range[0].length));
    if (hi) return { value: (v + hi.value) / 2, rest: hi.rest };
  }
  return { value: v, rest };
}

/** Words that describe an ingredient rather than name it ("boneless, skinless chicken"). */
const DESCRIPTOR = /^(?:boneless|skinless|bone-in|fresh|large|medium|small|ripe|whole|raw|cooked|frozen|dried|organic|lean|extra|virgin|unsalted|salted|plain|full-fat|low-fat|thick|thin|hot|cold|warm|good|quality|and|or)$/i;
const PREP = /\s+(?:(?:finely|roughly|thinly|freshly|lightly)\s+)?(?:deseeded|seeded|chopped|sliced|diced|minced|grated|crushed|cut|peeled|halved|quartered|rinsed|drained|soaked|beaten|melted|softened|trimmed|pureed|puréed|shredded|torn|julienned|cubed|washed|to serve)\b.*$/i;

/** Pull every bracketed group (nested too) out of a string. */
function takeBrackets(s: string): { text: string; notes: string[] } {
  const notes: string[] = [];
  let text = s;
  for (let i = 0; i < 6; i++) {
    const m = text.match(/\(([^()]*)\)/);
    if (!m) break;
    const inner = m[1].trim();
    if (inner) notes.push(inner);
    text = text.slice(0, m.index) + " " + text.slice(m.index! + m[0].length);
  }
  // stray brackets left by sloppy markup
  return { text: text.replace(/[()]/g, " ").replace(/\s{2,}/g, " ").trim(), notes: notes.reverse() };
}

const WORD_NUMBERS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, half: 0.5, dozen: 12 };

export function parseIngredientLine(line: string): ParsedLine {
  const raw = line.replace(/\s+/g, " ").trim();
  let s = raw.replace(/^[-•*▢☐□◦·]\s*/, "").replace(/^\d+[.)]\s+(?=\D)/, "");
  let optional = /\(optional\)|\boptional\b/i.test(s);
  s = s.replace(/\(optional\)|,?\s*optional\b/gi, "").trim();
  const toTaste = /\bto taste\b|\bas (?:needed|required)\b|\bfor (?:garnish|serving|frying)\b|^a pinch\b|^pinch\b/i.test(s);

  let qty: number | null = null;
  let unit: string | null = null;
  const num = readNumber(s);
  if (num) {
    qty = num.value;
    s = num.rest;
  } else {
    const w = s.match(/^(a|an|one|two|three|four|five|six|half|dozen)\b\s*/i);
    if (w) {
      qty = WORD_NUMBERS[w[1].toLowerCase()];
      s = s.slice(w[0].length);
    }
  }

  // "1 (400 g) can tomatoes" / "2 x 200g packs": the weight in brackets wins
  const inner = s.match(/^\s*(?:x\s*)?\(?\s*(\d+(?:[.,]\d+)?)\s*(g|kg|ml|l|oz|lb)\b\)?\s*/i);
  if (inner && qty != null) {
    const per = parseFloat(inner[1].replace(",", "."));
    unit = canonicalUnit(inner[2])!;
    qty = qty * per;
    s = s.slice(inner[0].length).replace(/^(?:cans?|tins?|packs?|packets?|jars?|bottles?)\b\s*/i, "");
  } else {
    const u = s.match(/^\s*([A-Za-z]+\.?(?:\s?oz)?)\b\.?\s*/);
    if (u) {
      const cu = canonicalUnit(u[1].trim()) ?? (u[1].trim().toLowerCase() === "fl oz" ? "fl oz" : null);
      // "1 t" is a teaspoon, but "1 tomato" isn't, so a one-letter unit must stand alone
      if (cu && (u[1].length > 1 || /^\s*[A-Za-z]\.?\s/.test(u[0] + " "))) {
        unit = cu;
        s = s.slice(u[0].length);
      }
    }
    if (!unit && qty == null) {
      const p = s.match(/^(a\s+)?(pinch|dash|handful|sprig|bunch)\s+(?:of\s+)?/i);
      if (p) {
        qty = 1;
        unit = canonicalUnit(p[2])!;
        s = s.slice(p[0].length);
      }
    }
  }
  s = s.replace(/^of\s+/i, "").trim();

  // name, then anything in brackets, after a comma or after a prep word is a note ("onion, finely chopped")
  const { text, notes } = takeBrackets(s);
  s = text;
  const parts = s.split(",").map((x) => x.trim());
  let head = parts.shift() ?? "";
  // "boneless, skinless chicken breasts": the first part is only describing words
  while (parts.length && head.split(/\s+/).every((w) => DESCRIPTOR.test(w))) head = `${head} ${parts.shift()}`;
  const tail = parts.join(", ").trim();
  if (tail) notes.unshift(tail);
  // a second, converted amount trailing the name ("chicken 1.1 lbs.")
  const alt = head.match(/\s+\d[\d.,/]*\s*(?:lbs?|oz|g|kg|ml|cups?)\.?$/i);
  if (alt && alt.index! > 0) {
    notes.push(alt[0].trim());
    head = head.slice(0, alt.index).trim();
  }
  const prep = head.match(PREP);
  if (prep && prep.index! > 0) {
    notes.unshift(prep[0].trim());
    head = head.slice(0, prep.index).trim();
  }
  s = head
    .replace(/\bto taste\b|\bas (?:needed|required)\b|\bfor (?:garnish|serving|frying)\b/gi, "")
    .replace(/\s{2,}/g, " ")
    .replace(/^[\s,;:.-]+|[\s,;:.-]+$/g, "")
    .trim();
  // "4 cloves" (the spice): the "unit" was the ingredient
  if (!s && unit && qty != null) {
    s = raw.replace(/^[^A-Za-z]*/, "").replace(/\s*\(.*$/, "").trim();
    unit = null;
  }
  if (!s) s = raw;
  const note = notes.map((n) => n.replace(/^[;,\s]+|[;,\s]+$/g, "")).filter(Boolean).join("; ") || null;
  optional ||= toTaste && qty == null;
  return { raw, qty: qty != null ? Math.round(qty * 1000) / 1000 : null, unit, name: s, note, optional, toTaste };
}

// ── Grams ────────────────────────────────────────────────────

/** Rough grams for the household units that have no food-specific entry. */
const LOOSE_GRAMS: Record<string, number> = { pinch: 0.4, dash: 0.6, clove: 4, inch: 5, sprig: 1, handful: 30, bunch: 80 };

const COUNT_HINT = /\b(?:medium|large|small|whole|piece|each|egg|clove|unit|item|fruit|head|bulb|fillet|breast|thigh)\b/i;

/**
 * Grams for a parsed line using the matched food. Food-specific units win ("egg (large)", "scoop"); a bare
 * count ("3 eggs", "2 onions") uses the food's count-like unit. Null when it can't be worked out, so the
 * import preview can ask for it.
 */
export function gramsForLine(p: Pick<ParsedLine, "qty" | "unit">, food: Pick<Food, "density_g_per_ml"> | null, units: Pick<FoodUnit, "unit" | "grams" | "is_purchase_unit">[] = []): (GramResult & { unit: string | null }) | null {
  if (p.qty == null || p.qty <= 0) return null;
  const f = food ?? { density_g_per_ml: null };
  if (p.unit) {
    const own = units.find((u) => u.unit.toLowerCase() === p.unit || u.unit.toLowerCase().startsWith(`${p.unit} `) || u.unit.toLowerCase().startsWith(`${p.unit}(`));
    if (own) return { grams: p.qty * Number(own.grams), approximate: false, unit: own.unit };
    const g = toGrams(p.qty, p.unit, f, units);
    if (g) return { ...g, unit: p.unit };
    if (p.unit in LOOSE_GRAMS) return { grams: p.qty * LOOSE_GRAMS[p.unit], approximate: true, unit: null };
    return null;
  }
  const count = units.find((u) => !u.is_purchase_unit && COUNT_HINT.test(u.unit)) ?? units.find((u) => !u.is_purchase_unit);
  if (count) return { grams: p.qty * Number(count.grams), approximate: false, unit: count.unit };
  return null;
}

// ── Times and yields ─────────────────────────────────────────

/** ISO 8601 durations from schema.org ("PT1H20M", "P0DT0H45M") → minutes. */
export function isoMinutes(v: unknown): number | null {
  if (typeof v !== "string") return null;
  const m = v.match(/^P(?:(\d+)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/i);
  if (!m) {
    const loose = v.match(/(\d+)\s*(?:min|minutes)/i);
    return loose ? Number(loose[1]) : null;
  }
  const mins = Number(m[1] ?? 0) * 1440 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0) + Number(m[4] ?? 0) / 60;
  return mins > 0 ? Math.round(mins) : null;
}

/** recipeYield: 4, "4", "4 servings", ["4", "4 servings"], "Serves 4-6" → 4 (or 5) */
export function parseYield(v: unknown): number | null {
  const first = Array.isArray(v) ? v.find((x) => /\d/.test(String(x))) : v;
  if (first == null) return null;
  const n = readNumber(String(first).replace(/^\D+/, ""));
  return n && n.value > 0 && n.value <= 100 ? Math.round(n.value * 2) / 2 : null;
}
