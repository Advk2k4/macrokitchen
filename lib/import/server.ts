import "server-only";
import { lookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";
import { z } from "zod";
import type { ModelMessage } from "ai";
import { HttpError } from "@/lib/server/auth";
import { aiObject, imagePart } from "@/lib/ai/structured";
import { geminiVideoModel } from "@/lib/ai/providers";
import { findFoods, type ToolCtx } from "@/lib/ai/db";
import { bestMatch } from "@/lib/ai/match";
import { unitOptions, round } from "@/lib/foods/units";
import type { FoodWithUnits } from "@/lib/foods/types";
import { CUISINES, type RecipeDraft, type RecipeIngredient } from "@/lib/recipes/types";
import { extractJsonLdRecipe, heuristicRecipe, heuristicSplit, htmlToText, pageTitle, youtubeId, youtubeInfo, type ExtractedRecipe } from "./extract";
import { gramsForLine, parseIngredientLine } from "./ingredients";
import type { ImportResult, SplitChunk } from "./types";

// ── Fetching pages safely ────────────────────────────────────

const MAX_BYTES = 3_000_000;
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";

function privateIp(ip: string): boolean {
  if (isIP(ip) === 6) {
    const v = ip.toLowerCase();
    if (v === "::1" || v === "::" || v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe80")) return true;
    const mapped = v.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    return mapped ? privateIp(mapped[1]) : false;
  }
  const [a, b] = ip.split(".").map(Number);
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
}

/** Only public http(s) hosts: the server must not be pointed at itself or the local network. */
async function assertPublic(u: URL) {
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new HttpError(400, "Paste an http or https link");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) throw new HttpError(400, "That link isn't on the public web");
  const addrs = isIP(host) ? [{ address: host }] : await lookup(host, { all: true }).catch(() => []);
  if (!addrs.length) throw new HttpError(400, "Couldn't find that website");
  if (addrs.some((a) => privateIp(a.address))) throw new HttpError(400, "That link isn't on the public web");
}

interface RawResponse {
  status: number;
  location: string | null;
  type: string;
  body: Buffer;
}

/** GET with a size cap and a timeout. node:https rather than fetch, because some sites (YouTube) send headers
 *  bigger than fetch's 16 KB limit. */
function rawGet(url: URL, headers: Record<string, string>): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const lib = url.protocol === "https:" ? https : http;
    const req = lib.get(url, { headers, maxHeaderSize: 256 * 1024, timeout: 12_000 }, (res) => {
      const chunks: Buffer[] = [];
      let size = 0;
      res.on("data", (c: Buffer) => {
        size += c.byteLength;
        if (size > MAX_BYTES) {
          res.destroy();
          return;
        }
        chunks.push(c);
      });
      const done = () => resolve({ status: res.statusCode ?? 0, location: (res.headers.location as string | undefined) ?? null, type: String(res.headers["content-type"] ?? ""), body: Buffer.concat(chunks) });
      res.on("end", done);
      res.on("close", done);
      res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
  });
}

export async function fetchPage(raw: string, extraHeaders: Record<string, string> = {}): Promise<{ html: string; url: string }> {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new HttpError(400, "That doesn't look like a link");
  }
  for (let hop = 0; hop < 5; hop++) {
    await assertPublic(url);
    const res = await rawGet(url, { "User-Agent": UA, Accept: "text/html,application/xhtml+xml", "Accept-Language": "en", ...extraHeaders }).catch(() => {
      throw new HttpError(502, "Couldn't reach that website");
    });
    if (res.status >= 300 && res.status < 400 && res.location) {
      url = new URL(res.location, url);
      continue;
    }
    if (res.status < 200 || res.status >= 300) throw new HttpError(502, res.status === 403 || res.status === 401 ? "That site blocks automatic reading. Copy the recipe text and paste it instead." : `That page answered ${res.status}`);
    if (!/html|xml|text/.test(res.type)) throw new HttpError(415, "That link isn't a web page");
    return { html: res.body.toString("utf8"), url: url.toString() };
  }
  throw new HttpError(502, "Too many redirects");
}

// ── AI extraction ────────────────────────────────────────────

const Extract = z.object({
  title: z.string(),
  description: z.string().nullable(),
  servings: z.number().nullable(),
  prep_min: z.number().nullable(),
  cook_min: z.number().nullable(),
  cuisine: z.string().nullable(),
  ingredients: z.array(z.string()).describe('one line per ingredient as written, e.g. "2 tbsp ghee" or "500 g chicken thighs, cubed"'),
  steps: z.array(z.string()),
});

const EXTRACT_RULES = `Extract the recipe. Copy ingredient lines with their amounts exactly as written; never invent ingredients or amounts. If an amount isn't given, write just the ingredient. Keep metric units when present. Steps are short imperative sentences, one per step, without numbering. Servings is a number or null. If there is no recipe, return an empty ingredients list.`;

async function aiExtract(messages: ModelMessage[], opts: { vision?: boolean; chain?: Parameters<typeof aiObject>[0]["chain"] } = {}): Promise<{ recipe: ExtractedRecipe; provider: string }> {
  const { output, provider } = await aiObject({ task: "recipe", schema: Extract, system: EXTRACT_RULES, messages, ...opts });
  return { recipe: output, provider };
}

const textMessage = (intro: string, body: string): ModelMessage[] => [{ role: "user", content: `${intro}\nTEXT:\n${body}` }];

/** AI if it's available, the rough line-by-line reader if not. */
async function extractText(text: string, fallbackTitle: string, intro: string): Promise<{ recipe: ExtractedRecipe; via: ImportResult["via"]; provider?: string; flags: string[] }> {
  try {
    const { recipe, provider } = await aiExtract(textMessage(intro, text.slice(0, 14000)));
    return { recipe, via: "ai", provider, flags: [] };
  } catch (e) {
    if (!(e instanceof HttpError) || e.status !== 503) throw e;
    const recipe = heuristicRecipe(text, fallbackTitle);
    return { recipe, via: "notes", flags: ["Read without AI (it's resting or not set up), so check every line"] };
  }
}

// ── Building the editor draft ────────────────────────────────

const NOISE = /\b(?:fresh(?:ly)?|finely|roughly|thinly|chopped|sliced|diced|minced|grated|crushed|ground|large|medium|small|big|ripe|whole|heaped|level|good quality|organic|optional|to taste|about|approx(?:imately)?|cut into [\w ]+|pieces?)\b/gi;
const matchName = (s: string) => s.replace(NOISE, " ").replace(/\s{2,}/g, " ").trim() || s;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export async function buildDraft(ctx: ToolCtx, ex: ExtractedRecipe, base: Omit<ImportResult, "draft">): Promise<ImportResult> {
  const lines = ex.ingredients.map((l) => l.trim()).filter(Boolean).slice(0, 60);
  let group: string | null = null;
  const ingredients: RecipeIngredient[] = [];
  let needAmount = 0;
  let unlinked = 0;
  let approx = 0;

  for (const line of lines) {
    // "For the gravy:" starts a group
    if (/:$/.test(line) && !/\d/.test(line) && line.length < 50) {
      group = line.replace(/:$/, "").replace(/^for (?:the )?/i, "").trim() || null;
      group &&= cap(group);
      continue;
    }
    const p = parseIngredientLine(line);
    const candidates = (await findFoods(ctx, matchName(p.name))) as unknown as FoodWithUnits[];
    const hit = bestMatch(matchName(p.name), candidates, 0.55);
    const food = hit ? (({ score: _s, ...f }) => (void _s, f as FoodWithUnits))(hit) : null;
    const units = food?.food_units ?? [];
    let g = gramsForLine(p, food, units);
    let shownQty = p.qty;
    // "1 cup (3 medium) onions": a count in brackets beats a cup guessed at 1 g/ml
    const count = p.note?.match(/(?:^|[;(]\s*)(\d+(?:\.\d+)?)\s+(?:small|medium|large|whole)\b/i);
    const byCount = count && (!g || g.approximate) ? gramsForLine({ qty: Number(count[1]), unit: null }, food, units) : null;
    if (byCount) {
      g = byCount;
      shownQty = Number(count![1]);
    }
    const options = food ? unitOptions(food, units) : [];
    const showUnit = g?.unit && g.unit !== "g" && options.includes(g.unit) ? g.unit : null;
    if (!food) unlinked++;
    if (!g && !p.toTaste && !p.optional) needAmount++;
    if (g?.approximate) approx++;
    const written = p.qty != null || p.unit ? line : null;
    ingredients.push({
      food_id: food?.id ?? null,
      food: food ?? null,
      name: food ? food.name : cap(p.name),
      raw_grams: g ? round(g.grams, 1) : null,
      display_qty: showUnit ? shownQty : null,
      display_unit: showUnit,
      ingredient_group: group,
      optional: p.optional,
      // keep the original wording when the amount couldn't be converted exactly
      note: (!g || g.approximate) && written ? `as written: ${written}` : p.note,
    });
  }

  const flags = [...base.flags];
  if (!ingredients.length) throw new HttpError(422, "Couldn't find a recipe there. Try pasting the ingredients and steps as text.");
  if (needAmount) flags.push(`${needAmount} ingredient${needAmount === 1 ? " needs" : "s need"} an amount`);
  if (unlinked) flags.push(`${unlinked} ${unlinked === 1 ? "isn't" : "aren't"} linked to a food yet, so not counted in macros. Tap to pick one`);
  if (approx) flags.push(`${approx} amount${approx === 1 ? " is" : "s are"} estimated from cups, spoons or cloves. Weigh if it matters`);
  if (!ex.servings) flags.push("Servings weren't stated. Set them so per-serving macros are right");

  // "Indian Cuisine", "North Indian" → Indian; longest names first so "Indo-Chinese" wins over "Chinese"
  const said = ex.cuisine?.toLowerCase() ?? "";
  const cuisine = said ? ([...CUISINES].sort((a, b) => b.length - a.length).find((c) => said.includes(c.toLowerCase())) ?? "Other") : "Indian";
  const draft: RecipeDraft = {
    title: cap(ex.title.trim().replace(/\s+recipe$/i, "")).slice(0, 100) || "Imported recipe",
    description: ex.description?.slice(0, 300) || null,
    cuisine,
    protein_source: null,
    equipment: [],
    prep_min: ex.prep_min ?? null,
    cook_min: ex.cook_min ?? null,
    effort: "lazy",
    tags: ["imported"],
    base_servings: ex.servings && ex.servings > 0 ? ex.servings : 1,
    typical_yield_ratio: null,
    source_url: ex.source_url ?? null,
    notes: null,
    steps: ex.steps.map((s) => s.trim()).filter(Boolean).slice(0, 40).map((text) => ({ text })),
    cover_photo_id: null,
    ingredients,
  };
  return { ...base, flags, draft };
}

// ── Entry points ─────────────────────────────────────────────

export async function importUrl(ctx: ToolCtx, raw: string): Promise<ImportResult> {
  const vid = youtubeId(raw.trim());
  if (vid) return importYouTube(ctx, vid);
  const { html, url } = await fetchPage(raw);
  const ld = extractJsonLdRecipe(html, url);
  if (ld) return buildDraft(ctx, ld, { via: "json-ld", flags: [] });
  const title = pageTitle(html) ?? "Imported recipe";
  const text = htmlToText(html);
  if (text.length < 80) throw new HttpError(422, "That page has no readable recipe. Copy the recipe text and paste it instead.");
  const r = await extractText(`${title}\n${text}`, title, "Recipe web page:");
  return buildDraft(ctx, { ...r.recipe, source_url: url }, { via: r.via, provider: r.provider, flags: r.flags });
}

async function importYouTube(ctx: ToolCtx, id: string): Promise<ImportResult> {
  const watch = `https://www.youtube.com/watch?v=${id}`;
  const { html } = await fetchPage(watch, { Cookie: "CONSENT=YES+1" });
  const info = youtubeInfo(html);
  const title = info.title ?? "YouTube recipe";
  const description = info.description ?? "";
  const listed = description.split("\n").filter((l) => /^\s*[-•*]?\s*(\d|½|¼|¾)/.test(l)).length;

  // The description usually lists the ingredients; if it doesn't, Gemini can watch the video itself.
  if (listed < 3) {
    const gemini = geminiVideoModel();
    if (gemini) {
      try {
        const { recipe, provider } = await aiExtract(
          [{ role: "user", content: [{ type: "text", text: `Cooking video "${title}". Watch it and write down the recipe. Leave out amounts you can't see or hear.` }, { type: "file", data: new URL(watch), mediaType: "video/mp4" }] }],
          { chain: [gemini] },
        );
        return buildDraft(ctx, { ...recipe, title: recipe.title || title, source_url: watch }, { via: "video", provider, flags: ["Read from the video itself, so double-check the amounts"] });
      } catch (e) {
        if (e instanceof HttpError && e.status !== 503 && e.status !== 422) throw e;
        /* fall back to the description */
      }
    }
  }
  if (!description.trim()) throw new HttpError(422, "That video has no description to read. Paste the recipe as text instead.");
  const r = await extractText(`${title}\n${description}`, title, "YouTube cooking video title and description:");
  return buildDraft(ctx, { ...r.recipe, title: r.recipe.title || title, source_url: watch }, { via: r.via === "ai" ? "video" : r.via, provider: r.provider, flags: [...r.flags, ...(listed < 3 ? ["The description had few amounts, so some are missing"] : [])] });
}

export async function importText(ctx: ToolCtx, text: string): Promise<ImportResult> {
  if (text.trim().length < 10) throw new HttpError(400, "Paste a recipe first");
  const r = await extractText(text, "Imported recipe", "Recipe notes:");
  return buildDraft(ctx, r.recipe, { via: r.via, provider: r.provider, flags: r.flags });
}

export async function importImage(ctx: ToolCtx, dataUrl: string): Promise<ImportResult> {
  const { recipe, provider } = await aiExtract([{ role: "user", content: [{ type: "text", text: "Screenshot or photo of a recipe:" }, imagePart(dataUrl)] }], { vision: true });
  return buildDraft(ctx, recipe, { via: "ai", provider, flags: ["Read from a photo, so double-check the amounts"] });
}

// ── Bulk: split notes into recipes ───────────────────────────

const Split = z.object({ recipes: z.array(z.object({ title: z.string(), start_line: z.number().int() })) });

/** The model only returns where each recipe starts (tiny output, fits free-tier limits); the text is sliced here. */
export async function splitNotes(text: string): Promise<{ chunks: SplitChunk[]; via: "ai" | "notes" }> {
  const clipped = text.slice(0, 40000);
  const lines = clipped.split(/\r?\n/);
  if (lines.length < 4) return { chunks: heuristicSplit(clipped), via: "notes" };
  try {
    const numbered = lines.map((l, i) => `${i + 1}: ${l}`).join("\n");
    const { output } = await aiObject({
      task: "split",
      schema: Split,
      system: "These are pasted notes holding one or more recipes. Return each recipe's title and the 1-based line number where it starts, in order. Ignore lines that aren't recipes.",
      messages: [{ role: "user", content: `TEXT:\n${numbered}` }],
    });
    const starts = output.recipes.filter((r) => r.start_line >= 1 && r.start_line <= lines.length).sort((a, b) => a.start_line - b.start_line);
    if (!starts.length) return { chunks: heuristicSplit(clipped), via: "notes" };
    const chunks = starts
      .map((r, k) => ({ title: r.title.trim().slice(0, 100), text: lines.slice(r.start_line - 1, (starts[k + 1]?.start_line ?? lines.length + 1) - 1).join("\n").trim() }))
      .filter((c) => c.text.length > 10);
    return { chunks, via: "ai" };
  } catch (e) {
    if (e instanceof HttpError && e.status === 503) return { chunks: heuristicSplit(clipped), via: "notes" };
    throw e;
  }
}
