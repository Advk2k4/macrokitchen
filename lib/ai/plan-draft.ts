import "server-only";
import { z } from "zod";
import { HttpError } from "@/lib/server/auth";
import { addDays } from "@/lib/dates";
import { round } from "@/lib/foods/units";
import { divideMacros, recipeTotals, type EngineIngredient } from "@/lib/recipes/engine";
import type { PlanDraft } from "@/lib/import/types";
import { must, type ToolCtx } from "./db";
import { aiObject } from "./structured";

// Drafts meals for the empty slots of a week from the household's own recipes. The model only picks recipe ids
// and servings; macros come from the recipes, and the user edits the draft before anything is planned.

export const PlanRequest = z.object({
  dates: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).min(1).max(14),
  slots: z.array(z.enum(["breakfast", "lunch", "dinner", "snack"])).min(1),
  /** "date|slot" already planned, left alone */
  taken: z.array(z.string()).max(200).default([]),
  eaters: z.number().int().min(1).max(8).default(1),
  targets: z.record(z.string(), z.object({ kcal: z.number(), protein_g: z.number() }).nullable()).default({}),
  notes: z.string().max(500).default(""),
});
export type PlanRequest = z.infer<typeof PlanRequest>;

const Draft = z.object({
  entries: z.array(z.object({ date: z.string(), slot: z.string(), recipe_id: z.string(), servings_per_person: z.number(), why: z.string().nullable() })).max(60),
  summary: z.string().describe("one or two sentences on the plan, e.g. how it hits protein and uses up what's expiring"),
});

interface RecipeRow {
  id: string;
  title: string;
  base_servings: number;
  effort: string;
  protein_source: string | null;
  tags: string[] | null;
  prep_min: number | null;
  cook_min: number | null;
  recipe_ingredients: (EngineIngredient & { food: EngineIngredient["food"] })[];
}

export async function draftPlan(ctx: ToolCtx, req: PlanRequest): Promise<PlanDraft> {
  const recipes = (await must(
    ctx.db
      .from("recipes")
      .select("id, title, base_servings, effort, protein_source, tags, prep_min, cook_min, recipe_ingredients(name, food_id, raw_grams, optional, food:foods(kcal, protein_g, carbs_g, fat_g, fiber_g, macro_relevant, density_g_per_ml))")
      .eq("household_id", ctx.householdId)
      .is("deleted_at", null)
      .limit(120),
  )) as unknown as RecipeRow[];
  if (!recipes.length) throw new HttpError(400, "Save a few recipes first; the draft only uses your own recipe book.");

  const menu = recipes.map((r) => {
    const per = divideMacros(recipeTotals(r.recipe_ingredients.map((i) => ({ ...i, raw_grams: i.raw_grams != null ? Number(i.raw_grams) : null, food: i.food ? { ...i.food, kcal: Number(i.food.kcal), protein_g: Number(i.food.protein_g), carbs_g: Number(i.food.carbs_g), fat_g: Number(i.food.fat_g), fiber_g: Number(i.food.fiber_g ?? 0) } : null })) as EngineIngredient[]).totals, Number(r.base_servings) || 1);
    return { id: r.id, title: r.title, kcal: round(per.kcal), protein: round(per.protein_g), effort: r.effort, protein_source: r.protein_source, minutes: (r.prep_min ?? 0) + (r.cook_min ?? 0) || null, tags: r.tags ?? [] };
  });
  const byId = new Map(menu.map((m) => [m.id, m]));

  const soon = addDays(ctx.today, 4);
  const [{ data: expiring }, { data: memories }, { data: kitchen }] = await Promise.all([
    ctx.db.from("pantry_items").select("name, expires_on").eq("household_id", ctx.householdId).is("deleted_at", null).not("expires_on", "is", null).lte("expires_on", soon).limit(15),
    ctx.db.from("ai_memories").select("fact").eq("user_id", ctx.userId).is("deleted_at", null).limit(30),
    ctx.db.from("profiles").select("cuisines, kitchen_rules").eq("user_id", ctx.userId).maybeSingle(),
  ]);

  const taken = new Set(req.taken);
  const open = req.dates.flatMap((d) => req.slots.filter((s) => !taken.has(`${d}|${s}`)).map((s) => `${d}|${s}`));
  if (!open.length) throw new HttpError(400, "Those meals are already planned");

  const payload = {
    open_slots: open,
    targets_per_person: req.targets,
    recipes: menu.map((m) => `${m.id} | ${m.title} | ${m.kcal} kcal, ${m.protein} g protein per serving | ${m.effort}${m.minutes ? `, ${m.minutes} min` : ""}${m.protein_source ? ` | ${m.protein_source}` : ""}`),
    expiring_soon: (expiring ?? []).map((e) => `${e.name} (${e.expires_on})`),
    preferences: [
      ...(kitchen?.cuisines?.trim() ? [`Cuisine: ${kitchen.cuisines.trim()}`] : []),
      ...(kitchen?.kitchen_rules ?? "").split(/\n+/).map((l: string) => l.trim()).filter(Boolean),
      ...(memories ?? []).map((m) => m.fact),
    ],
    notes: req.notes || null,
  };

  const { output, provider } = await aiObject({
    task: "plan",
    schema: Draft,
    system:
      "You plan meals for a high-protein home cook. Fill the open slots using ONLY recipe ids from the list. Aim each day near the per-person kcal target with as much protein as possible (lunch + dinner usually carry most of it). Repeat a recipe across 2–3 days when it suits batch cooking, but vary the week. Prefer recipes that use expiring items early in the week. servings_per_person is usually 1 (0.5 for a snack, up to 2 for a light recipe). Leave a slot out if nothing fits. Follow the user's notes.",
    messages: [{ role: "user", content: `PLAN:\n${JSON.stringify(payload)}` }],
  });

  const openSet = new Set(open);
  const used = new Set<string>();
  const entries = output.entries
    .filter((e) => {
      const key = `${e.date}|${e.slot}`;
      if (!openSet.has(key) || used.has(key) || !byId.has(e.recipe_id)) return false;
      used.add(key);
      return true;
    })
    .map((e) => ({
      date: e.date,
      slot: e.slot,
      recipe_id: e.recipe_id,
      title: byId.get(e.recipe_id)!.title,
      servings: round(Math.min(8, Math.max(0.5, e.servings_per_person || 1)) * req.eaters, 1),
      why: e.why?.slice(0, 120) || null,
    }))
    .sort((a, b) => a.date.localeCompare(b.date) || slotOrder(a.slot) - slotOrder(b.slot));
  if (!entries.length) throw new HttpError(422, "The AI couldn't put a plan together from your recipes. Try again or loosen the notes.");
  return { entries, summary: output.summary.slice(0, 400), provider };
}

const slotOrder = (s: string) => ["breakfast", "lunch", "dinner", "snack"].indexOf(s);
