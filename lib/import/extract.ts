// Turning web pages, YouTube pages and pasted notes into a plain recipe shape. Pure (no fetch, no AI) and
// unit-tested. JSON-LD covers most recipe sites; the AI only steps in when a page has none.

import { isoMinutes, parseYield } from "./ingredients";

export interface ExtractedRecipe {
  title: string;
  description?: string | null;
  servings?: number | null;
  prep_min?: number | null;
  cook_min?: number | null;
  /** one line per ingredient, as written ("2 tbsp ghee") */
  ingredients: string[];
  steps: string[];
  source_url?: string | null;
  cuisine?: string | null;
}

// ── HTML helpers ─────────────────────────────────────────────

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", frac12: "½", frac14: "¼", frac34: "¾", deg: "°", ndash: "–", mdash: "—", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", hellip: "…", times: "×" };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

const clean = (s: unknown): string => decodeEntities(String(s ?? "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();

/** Readable text of a page for the AI: no scripts, styles, nav or footer; block elements become new lines. */
export function htmlToText(html: string, max = 14000): string {
  const body = html
    .replace(/<(script|style|noscript|svg|nav|footer|header|aside|form|iframe)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|li|h[1-6])\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  const text = decodeEntities(body)
    .split("\n")
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter((l) => l.length > 1)
    .join("\n");
  return text.length > max ? text.slice(0, max) : text;
}

export function pageTitle(html: string): string | null {
  const og = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i) ?? html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i);
  const t = og?.[1] ?? html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1];
  return t ? clean(t) : null;
}

// ── schema.org Recipe ────────────────────────────────────────

type Json = Record<string, unknown>;

function isRecipe(node: unknown): node is Json {
  if (!node || typeof node !== "object") return false;
  const t = (node as Json)["@type"];
  return t === "Recipe" || (Array.isArray(t) && t.includes("Recipe"));
}

function findRecipe(node: unknown, depth = 0): Json | null {
  if (depth > 6 || !node || typeof node !== "object") return null;
  if (isRecipe(node)) return node;
  if (Array.isArray(node)) {
    for (const n of node) {
      const r = findRecipe(n, depth + 1);
      if (r) return r;
    }
    return null;
  }
  const o = node as Json;
  for (const key of ["@graph", "mainEntity", "mainEntityOfPage", "itemListElement", "item"]) {
    const r = findRecipe(o[key], depth + 1);
    if (r) return r;
  }
  return null;
}

/** recipeInstructions: a string, a list of strings, HowToStep objects or HowToSection groups. */
function instructions(v: unknown): string[] {
  if (!v) return [];
  if (typeof v === "string") {
    const text = decodeEntities(v.replace(/<\/(p|li)>|<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, " "));
    return text
      .split(/\n+|(?<=\.)\s+(?=\d+[.)]\s)/)
      .map((s) => s.replace(/^\s*(?:step\s*)?\d+[.):]\s*/i, "").replace(/\s+/g, " ").trim())
      .filter((s) => s.length > 2);
  }
  if (Array.isArray(v)) return v.flatMap(instructions);
  if (typeof v === "object") {
    const o = v as Json;
    if (o.itemListElement) return instructions(o.itemListElement);
    const t = clean(o.text ?? o.name ?? "");
    return t ? [t] : [];
  }
  return [];
}

export function extractJsonLdRecipe(html: string, url?: string): ExtractedRecipe | null {
  const blocks = [...html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
  for (const b of blocks) {
    let data: unknown;
    try {
      data = JSON.parse(b[1].trim().replace(/^<!--|-->$/g, ""));
    } catch {
      // some sites put raw control characters in JSON-LD
      try {
        data = JSON.parse(b[1].replace(/[\u0000-\u001f]+/g, " "));
      } catch {
        continue;
      }
    }
    const r = findRecipe(data);
    if (!r) continue;
    const ingredients = (Array.isArray(r.recipeIngredient) ? r.recipeIngredient : Array.isArray(r.ingredients) ? r.ingredients : []).map(clean).filter(Boolean);
    if (!ingredients.length) continue;
    const cuisine = Array.isArray(r.recipeCuisine) ? r.recipeCuisine.join(", ") : r.recipeCuisine;
    return {
      title: clean(r.name) || pageTitle(html) || "Imported recipe",
      description: clean(r.description).slice(0, 300) || null,
      servings: parseYield(r.recipeYield),
      prep_min: isoMinutes(r.prepTime),
      cook_min: isoMinutes(r.cookTime) ?? (isoMinutes(r.totalTime) != null && isoMinutes(r.prepTime) != null ? Math.max(0, isoMinutes(r.totalTime)! - isoMinutes(r.prepTime)!) : isoMinutes(r.totalTime)),
      ingredients,
      steps: instructions(r.recipeInstructions),
      source_url: url ?? null,
      cuisine: cuisine ? clean(cuisine) : null,
    };
  }
  return null;
}

// ── YouTube ──────────────────────────────────────────────────

export function youtubeId(url: string): string | null {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\.|^m\./, "");
    if (host === "youtu.be") return u.pathname.slice(1, 12) || null;
    if (host === "youtube.com" || host === "music.youtube.com") {
      if (u.searchParams.get("v")) return u.searchParams.get("v");
      const m = u.pathname.match(/^\/(?:shorts|embed|live)\/([\w-]{6,})/);
      return m?.[1] ?? null;
    }
  } catch {
    /* not a URL */
  }
  return null;
}

/** Title and full description from a watch page (the description in og: tags is cut short). */
export function youtubeInfo(html: string): { title: string | null; description: string | null; channel: string | null } {
  const read = (key: string) => {
    const m = html.match(new RegExp(`"${key}":"((?:[^"\\\\]|\\\\.)*)"`));
    if (!m) return null;
    try {
      return JSON.parse(`"${m[1]}"`) as string;
    } catch {
      return null;
    }
  };
  return { title: read("title") ?? pageTitle(html), description: read("shortDescription"), channel: read("author") ?? read("ownerChannelName") };
}

// ── No-AI fallback for notes and descriptions ────────────────

const ING_HEAD = /^\s*(?:#+\s*)?(ingredients?|you(?:'|’)ll need|what you need|for the [\w ]+)\s*:?\s*$/i;
const STEP_HEAD = /^\s*(?:#+\s*)?(method|instructions?|directions?|steps?|preparation|how to make( it)?|procedure)\s*:?\s*$/i;
const looksLikeIngredient = (l: string) =>
  l.length < 120 &&
  (/^\s*(?:[-•*▢]\s*)?(?:\d|[½¼¾⅓⅔])/.test(l) ||
    /^\s*(?:[-•*▢]\s*)?(?:(?:a|an|one|two|few)\s+(?:pinch|handful|cup|tbsp|tsp|teaspoons?|tablespoons?|bunch|sprigs?|cloves?|pieces?|small|medium|large|few)\b|pinch\b|handful\b|salt\b|pepper\b|oil\b|water\b)/i.test(l));

/**
 * Rough split of free text into a recipe: first line is the title, an "Ingredients" section (or lines that
 * start with an amount) are ingredients, the rest are steps. Used when no AI is available.
 */
export function heuristicRecipe(text: string, fallbackTitle = "Imported recipe"): ExtractedRecipe {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  let title = fallbackTitle;
  if (lines.length && !looksLikeIngredient(lines[0]) && !ING_HEAD.test(lines[0]) && lines[0].length < 90) title = lines.shift()!.replace(/^#+\s*/, "").replace(/[:.]$/, "");
  const ingredients: string[] = [];
  const steps: string[] = [];
  let mode: "auto" | "ing" | "step" = "auto";
  let servings: number | null = null;
  for (const l of lines) {
    if (ING_HEAD.test(l)) {
      mode = "ing";
      continue;
    }
    if (STEP_HEAD.test(l)) {
      mode = "step";
      continue;
    }
    const serves = l.match(/^(?:serves|servings|yield|makes)\s*:?\s*(\d+)/i);
    if (serves) {
      servings = Number(serves[1]);
      continue;
    }
    if (/^#\w|https?:\/\/|subscribe|instagram|facebook|follow me|music|affiliate/i.test(l)) continue;
    const isIng = mode === "ing" ? !/^\d+[.)]\s+[A-Za-z]{3,}.{40,}/.test(l) : mode === "auto" && looksLikeIngredient(l) && !/^\d+[.)]\s/.test(l);
    if (isIng) ingredients.push(l.replace(/^[-•*▢]\s*/, ""));
    else if (mode !== "ing" || l.length > 60) steps.push(l.replace(/^\s*(?:step\s*)?\d+[.):]\s*/i, ""));
  }
  return { title, servings, ingredients, steps };
}

/**
 * Split pasted notes holding several recipes. A new recipe starts at a short title-like line that follows a
 * blank line and is itself followed by an ingredients header or an ingredient line within the next 3 lines.
 */
export function heuristicSplit(text: string): { title: string; text: string }[] {
  const lines = text.split(/\r?\n/);
  const starts: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].trim();
    if (!l || l.length > 70 || looksLikeIngredient(l) || ING_HEAD.test(l) || STEP_HEAD.test(l) || /[.!?]$/.test(l)) continue;
    const prevBlank = i === 0 || !lines[i - 1].trim() || /^[-=_*]{3,}$/.test(lines[i - 1].trim());
    if (!prevBlank) continue;
    const next = lines.slice(i + 1, i + 5).map((x) => x.trim()).filter(Boolean).slice(0, 3);
    if (next.some((n) => ING_HEAD.test(n) || looksLikeIngredient(n))) starts.push(i);
  }
  if (starts.length <= 1) return text.trim() ? [{ title: heuristicRecipe(text).title, text: text.trim() }] : [];
  return starts.map((s, k) => {
    const chunk = lines.slice(s, starts[k + 1] ?? lines.length).join("\n").trim();
    return { title: lines[s].trim().replace(/^#+\s*/, "").replace(/:$/, ""), text: chunk };
  });
}
