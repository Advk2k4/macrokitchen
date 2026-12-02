import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { tool } from "ai";
import { z } from "zod";
import { addDays } from "@/lib/dates";
import { macrosFor, round } from "@/lib/foods/units";
import { restockFor, type GFood } from "@/lib/grocery/engine";
import { daysLeft, defaultLocation, type PantryLike } from "@/lib/pantry/engine";
import { divideMacros, recipeTotals, type EngineIngredient } from "@/lib/recipes/engine";
import { bestMatch, matchScore, proposalMacros, searchTerms, type MatchedIngredient } from "./match";

// Server-side tools for the sous-chef. They run with the user's own JWT (RLS applies), so the AI can only
// touch what the user can. Every write is recorded in action_log so the chat can offer Undo.

export interface ToolCtx {
  db: SupabaseClient;
  userId: string;
  householdId: string;
  today: string;
}

type FoodRow = GFood & { kcal: number; protein_g: number; carbs_g: number; fat_g: number; fiber_g: number; macro_relevant: boolean; density_g_per_ml: number | null; must_weigh?: boolean };
type Pantry = PantryLike & { household_id: string };

/** What a write tool returns: a sentence for the model and the UI, plus action ids the Undo button reverts. */
export interface WriteResult {
  ok: boolean;
  summary: string;
  actionIds: string[];
  details?: unknown;
}

const n = (v: unknown) => (v == null ? null : Number(v));

async function must<T>(p: PromiseLike<{ data: T | null; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await p;
  if (error) throw new Error(error.message);
  return data as T;
}

async function logAction(ctx: ToolCtx, action: string, table: string, rowId: string, before: unknown, after: unknown): Promise<string> {
  const row = await must(ctx.db.from("action_log").insert({ user_id: ctx.userId, actor: "ai", action, table_name: table, row_id: rowId, before, after }).select("id").single());
  return (row as unknown as { id: string }).id;
}

/** Insert / update a row and record it for Undo. */
async function insertLogged(ctx: ToolCtx, action: string, table: string, values: Record<string, unknown>) {
  const row = (await must(ctx.db.from(table).insert(values).select().single())) as Record<string, unknown> & { id: string };
  return { row, actionId: await logAction(ctx, action, table, row.id, null, row) };
}
async function updateLogged(ctx: ToolCtx, action: string, table: string, before: Record<string, unknown> & { id: string }, patch: Record<string, unknown>) {
  const row = (await must(ctx.db.from(table).update(patch).eq("id", before.id).select().single())) as Record<string, unknown> & { id: string };
  return { row, actionId: await logAction(ctx, action, table, row.id, before, row) };
}

// ── Lookups ──────────────────────────────────────────────────

const safeTerm = (t: string) => t.replace(/[^a-z0-9-]/g, "");

async function findFoods(ctx: ToolCtx, query: string): Promise<FoodRow[]> {
  const terms = searchTerms(query).map(safeTerm).filter((t) => t.length > 1);
  if (!terms.length) return [];
  const data = await must(
    ctx.db
      .from("foods")
      .select("*, food_units(unit, grams, is_purchase_unit)")
      .or(terms.map((t) => `name.ilike.%${t}%`).join(","))
      .is("deleted_at", null)
      .limit(60),
  );
  return ((data ?? []) as FoodRow[]).map((f) => ({ ...f, kcal: Number(f.kcal), protein_g: Number(f.protein_g), carbs_g: Number(f.carbs_g), fat_g: Number(f.fat_g), fiber_g: Number(f.fiber_g ?? 0) }));
}

async function matchFood(ctx: ToolCtx, name: string): Promise<FoodRow | null> {
  return bestMatch(name, await findFoods(ctx, name));
}

async function pantryRows(ctx: ToolCtx): Promise<Pantry[]> {
  const rows = (await must(ctx.db.from("pantry_items").select("*").eq("household_id", ctx.householdId).is("deleted_at", null))) as Pantry[];
  return rows.map((r) => ({ ...r, qty_g: n(r.qty_g) }));
}

async function openGrocery(ctx: ToolCtx) {
  return (await must(ctx.db.from("grocery_items").select("*").eq("household_id", ctx.householdId).eq("checked", false).is("deleted_at", null))) as (Record<string, unknown> & { id: string; name: string; food_id: string | null; qty_g: number | null })[];
}

async function recipesWithFoods(ctx: ToolCtx) {
  const rows = (await must(
    ctx.db
      .from("recipes")
      .select("*, recipe_ingredients(name, food_id, raw_grams, optional, sort, food:foods(name, kcal, protein_g, carbs_g, fat_g, fiber_g, macro_relevant, density_g_per_ml))")
      .eq("household_id", ctx.householdId)
      .is("deleted_at", null),
  )) as (Record<string, unknown> & { id: string; title: string; base_servings: number; prep_min: number | null; cook_min: number | null; effort: string; cuisine: string | null; protein_source: string | null; steps: { text: string }[]; recipe_ingredients: (EngineIngredient & { food_id: string | null; sort: number })[] })[];
  return rows.map((r) => {
    const ings = r.recipe_ingredients.map((i) => ({ ...i, raw_grams: n(i.raw_grams), food: i.food ? { ...i.food, kcal: Number(i.food.kcal), protein_g: Number(i.food.protein_g), carbs_g: Number(i.food.carbs_g), fat_g: Number(i.food.fat_g), fiber_g: Number(i.food.fiber_g ?? 0) } : null }));
    const per = divideMacros(recipeTotals(ings).totals, Number(r.base_servings) || 1);
    return { ...r, recipe_ingredients: ings.sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0)), perServing: { kcal: round(per.kcal), protein_g: round(per.protein_g, 1), carbs_g: round(per.carbs_g, 1), fat_g: round(per.fat_g, 1) } };
  });
}

// ── Grocery / pantry writes shared by several tools ──────────

async function addGrocery(ctx: ToolCtx, items: { name: string; grams?: number | null; note?: string | null }[], source: "ai" | "out_of_stock") {
  const open = await openGrocery(ctx);
  const added: string[] = [];
  const already: string[] = [];
  const actionIds: string[] = [];
  for (const it of items) {
    const food = await matchFood(ctx, it.name);
    // Same food, or a hand-typed line that reads as the same thing ("Kasuri methi" vs the linked food).
    const dup = open.find((o) => (food && o.food_id === food.id) || (!o.food_id && [it.name, food?.name].some((n) => n && sameThing(n, o.name))));
    if (dup) {
      already.push(dup.name);
      continue;
    }
    const { row, actionId } = await insertLogged(ctx, "add_grocery_item", "grocery_items", {
      household_id: ctx.householdId,
      food_id: food?.id ?? null,
      name: food?.name ?? it.name.trim(),
      qty_g: it.grams ?? null,
      store: food?.default_store ?? "regular",
      category: food?.category ?? "Other",
      source,
      restock_on_check: !!food,
      note: it.note ?? null,
    });
    open.push(row as (typeof open)[number]);
    added.push(String(row.name));
    actionIds.push(actionId);
  }
  return { added, already, actionIds };
}

/** Both names cover each other ("kasuri methi" = "Kasuri Methi", but "chicken" ≠ "chicken stock"). */
const sameThing = (a: string, b: string) => Math.min(matchScore(a, b), matchScore(b, a)) >= 0.6;

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const short = (s: string) => s.split(",")[0];

// ── The tools ────────────────────────────────────────────────

export function buildTools(ctx: ToolCtx) {
  return {
    get_today_summary: tool({
      description: "Today's logged meals with macros, the day's target and what's left. Use when the user asks what they've eaten or how much is left.",
      inputSchema: z.object({}),
      execute: async () => {
        const logs = (await must(ctx.db.from("food_logs").select("meal_slot, name, grams, kcal, protein_g, carbs_g, fat_g").eq("user_id", ctx.userId).eq("log_date", ctx.today).is("deleted_at", null))) as Record<string, unknown>[];
        const eaten = logs.reduce<Record<string, number>>((s, l) => ({ kcal: s.kcal + Number(l.kcal), protein_g: s.protein_g + Number(l.protein_g), carbs_g: s.carbs_g + Number(l.carbs_g), fat_g: s.fat_g + Number(l.fat_g) }), { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 });
        return { date: ctx.today, meals: logs.map((l) => ({ slot: l.meal_slot, name: l.name, grams: n(l.grams), kcal: Math.round(Number(l.kcal)), protein_g: round(Number(l.protein_g), 1) })), eaten: Object.fromEntries(Object.entries(eaten).map(([k, v]) => [k, round(v)])) };
      },
    }),

    get_pantry: tool({
      description: "Everything in the pantry, fridge and freezer: grams (or have/low/out for spices) and days until expiry. Items in stock come first, soonest-expiring first.",
      inputSchema: z.object({ location: z.enum(["fridge", "freezer", "pantry"]).optional() }),
      execute: async ({ location }) => {
        const rows = (await pantryRows(ctx)).filter((r) => !location || r.location === location);
        return rows
          .map((r) => ({ name: short(r.name), location: r.location, grams: r.qty_g, status: r.status, days_left: daysLeft(r.expires_on, ctx.today) }))
          .sort((a, b) => Number((a.grams ?? 1) <= 0 || a.status === "out") - Number((b.grams ?? 1) <= 0 || b.status === "out") || (a.days_left ?? 999) - (b.days_left ?? 999));
      },
    }),

    search_recipes: tool({
      description: "Search the user's saved recipes by words, effort (lazy/chef) and max total minutes. Returns per-serving macros. Empty query lists everything.",
      inputSchema: z.object({ query: z.string().optional(), effort: z.enum(["lazy", "chef"]).optional(), max_minutes: z.number().optional() }),
      execute: async ({ query, effort, max_minutes }) => {
        const q = query?.toLowerCase().trim();
        return (await recipesWithFoods(ctx))
          .filter((r) => !effort || r.effort === effort)
          .filter((r) => !max_minutes || (r.prep_min ?? 0) + (r.cook_min ?? 0) <= max_minutes)
          .filter((r) => !q || [r.title, r.cuisine, r.protein_source, ...r.recipe_ingredients.map((i) => i.name)].some((s) => s?.toLowerCase().includes(q)))
          .slice(0, 10)
          .map((r) => ({ id: r.id, title: r.title, effort: r.effort, minutes: (r.prep_min ?? 0) + (r.cook_min ?? 0) || null, servings: Number(r.base_servings), per_serving: r.perServing, main_ingredients: r.recipe_ingredients.slice(0, 6).map((i) => i.name) }));
      },
    }),

    get_recipe: tool({
      description: "A saved recipe in full: ingredients in raw grams, steps and per-serving macros. Pass its id or title.",
      inputSchema: z.object({ id: z.string().optional(), title: z.string().optional() }),
      execute: async ({ id, title }) => {
        const all = await recipesWithFoods(ctx);
        const r = (id && all.find((x) => x.id === id)) || (title ? bestMatch(title, all.map((x) => ({ ...x, name: x.title })), 0.4) : null);
        if (!r) return { found: false };
        return { found: true, id: r.id, title: r.title, servings: Number(r.base_servings), effort: r.effort, per_serving: r.perServing, ingredients: r.recipe_ingredients.map((i) => ({ name: i.name, grams: i.raw_grams, optional: i.optional })), steps: (r.steps ?? []).map((s) => s.text) };
      },
    }),

    get_grocery_list: tool({
      description: "The open (unchecked) grocery list.",
      inputSchema: z.object({}),
      execute: async () => (await openGrocery(ctx)).map((g) => ({ name: short(g.name), grams: n(g.qty_g), store: g.store, note: g.note })),
    }),

    get_week_plan: tool({
      description: "Planned meals for 7 days starting at `from` (default today).",
      inputSchema: z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }),
      execute: async ({ from }) => {
        const start = from ?? ctx.today;
        const rows = (await must(ctx.db.from("meal_plan_entries").select("date, slot, servings, status, title, recipe:recipes(title)").eq("household_id", ctx.householdId).gte("date", start).lte("date", addDays(start, 6)).is("deleted_at", null).order("date"))) as unknown as { date: string; slot: string; servings: number; status: string; title: string | null; recipe: { title: string } | null }[];
        return rows.map((r) => ({ date: r.date, slot: r.slot, meal: r.recipe?.title ?? r.title, servings: Number(r.servings), status: r.status }));
      },
    }),

    search_foods: tool({
      description: "Look up foods in the database (per 100 g macros). Use to check what a food is called or its macros.",
      inputSchema: z.object({ query: z.string() }),
      execute: async ({ query }) => {
        const foods = await findFoods(ctx, query);
        return foods
          .map((f) => ({ f, s: bestMatch(query, [f], 0)?.score ?? 0 }))
          .sort((a, b) => b.s - a.s)
          .slice(0, 8)
          .map(({ f }) => ({ id: f.id, name: f.name, per_100g: { kcal: round(f.kcal), protein_g: round(f.protein_g, 1), carbs_g: round(f.carbs_g, 1), fat_g: round(f.fat_g, 1) } }));
      },
    }),

    compute_macros: tool({
      description: "Exact macros for ingredients in grams, from the foods database. Use instead of estimating. Lists any ingredient it couldn't match.",
      inputSchema: z.object({ ingredients: z.array(z.object({ name: z.string(), grams: z.number() })).min(1).max(40), servings: z.number().positive().default(1) }),
      execute: async ({ ingredients, servings }) => {
        const matched = await Promise.all(ingredients.map(async (i) => ({ i, f: await matchFood(ctx, i.name) })));
        const m = proposalMacros(
          matched.map(({ i, f }) => ({ name: i.name, grams: i.grams, food_id: f?.id ?? null, food_name: f?.name ?? null, food: f })),
          servings,
        );
        return { ...m, matched: matched.map(({ i, f }) => ({ name: i.name, food: f?.name ?? null })) };
      },
    }),

    // ── immediate writes (Undo in the chat) ──

    mark_out_of_stock: tool({
      description: "The user is out of (or low on) these: set them to 0 g / Out in the pantry and add them to the grocery list.",
      inputSchema: z.object({ items: z.array(z.string()).min(1).max(15), low_only: z.boolean().default(false).describe("true when the user is low rather than completely out"), add_to_grocery: z.boolean().default(true) }),
      execute: async ({ items, low_only, add_to_grocery }): Promise<WriteResult> => {
        const pantry = await pantryRows(ctx);
        const actionIds: string[] = [];
        const updated: string[] = [];
        for (const name of items) {
          const food = await matchFood(ctx, name);
          const rows = pantry.filter((p) => (food ? p.food_id === food.id : bestMatch(name, [p]) != null));
          for (const p of rows) {
            const patch = p.qty_g == null ? { status: low_only ? "low" : "out" } : low_only ? { status: "low" } : { qty_g: 0, status: "low" };
            const { actionId } = await updateLogged(ctx, "mark_out_of_stock", "pantry_items", p as unknown as Record<string, unknown> & { id: string }, patch);
            actionIds.push(actionId);
            updated.push(short(p.name));
          }
        }
        const g = add_to_grocery ? await addGrocery(ctx, items.map((name) => ({ name })), "out_of_stock") : { added: [], already: [], actionIds: [] };
        actionIds.push(...g.actionIds);
        const parts = [g.added.length && `added ${g.added.map(short).join(", ")} to the grocery list`, g.already.length && `${g.already.map(short).join(", ")} already on it`, updated.length && `marked ${[...new Set(updated)].join(", ")} ${low_only ? "low" : "out"} in the pantry`].filter(Boolean);
        return { ok: true, summary: parts.length ? cap(`${parts.join("; ")}.`) : "Nothing to change.", actionIds };
      },
    }),

    add_grocery_items: tool({
      description: "Add items to the grocery list (grams optional). Skips items already on it.",
      inputSchema: z.object({ items: z.array(z.object({ name: z.string(), grams: z.number().positive().optional(), note: z.string().optional() })).min(1).max(30) }),
      execute: async ({ items }): Promise<WriteResult> => {
        const g = await addGrocery(ctx, items, "ai");
        const parts = [g.added.length && `Added ${g.added.map(short).join(", ")}`, g.already.length && `${g.already.map(short).join(", ")} already on the list`].filter(Boolean);
        return { ok: true, summary: `${parts.join("; ")}.`, actionIds: g.actionIds };
      },
    }),

    check_grocery_item: tool({
      description: "Check an item off the grocery list (bought). Restocks the pantry like tapping it in the app.",
      inputSchema: z.object({ name: z.string() }),
      execute: async ({ name }): Promise<WriteResult> => {
        const open = await openGrocery(ctx);
        const item = bestMatch(name, open, 0.4);
        if (!item) return { ok: false, summary: `"${name}" isn't on the open list.`, actionIds: [] };
        const actionIds = [(await updateLogged(ctx, "check_grocery_item", "grocery_items", item, { checked: true, checked_by: ctx.userId, checked_at: new Date().toISOString() })).actionId];
        let restocked = false;
        if (item.food_id && item.restock_on_check) {
          const [food] = (await must(ctx.db.from("foods").select("*, food_units(unit, grams, is_purchase_unit)").eq("id", item.food_id))) as FoodRow[];
          const r = food ? restockFor({ food_id: item.food_id, name: item.name, qty_g: n(item.qty_g), restock_on_check: true }, food, await pantryRows(ctx), ctx.today, defaultLocation(food)) : null;
          if (r?.kind === "insert") actionIds.push((await insertLogged(ctx, "restock", "pantry_items", { ...r.values, household_id: ctx.householdId })).actionId);
          if (r?.kind === "update") {
            const [before] = (await pantryRows(ctx)).filter((p) => p.id === r.id);
            if (before) actionIds.push((await updateLogged(ctx, "restock", "pantry_items", before as unknown as Record<string, unknown> & { id: string }, r.patch)).actionId);
          }
          restocked = !!r;
        }
        return { ok: true, summary: `Checked off ${short(item.name)}${restocked ? " and added it to the pantry" : ""}.`, actionIds };
      },
    }),

    update_pantry_item: tool({
      description: "Set how much of something is in the pantry (grams, or have/low/out for spices), or where it is. Adds it if it isn't there.",
      inputSchema: z.object({ name: z.string(), grams: z.number().min(0).optional(), status: z.enum(["have", "low", "out"]).optional(), location: z.enum(["fridge", "freezer", "pantry"]).optional() }),
      execute: async ({ name, grams, status, location }): Promise<WriteResult> => {
        const food = await matchFood(ctx, name);
        const pantry = await pantryRows(ctx);
        const row = food ? pantry.find((p) => p.food_id === food.id) : bestMatch(name, pantry);
        const label = short(row?.name ?? food?.name ?? name);
        if (row) {
          const patch: Record<string, unknown> = {};
          if (grams != null) patch.qty_g = grams;
          if (status) patch.status = status;
          if (location) patch.location = location;
          if (!Object.keys(patch).length) return { ok: false, summary: "Nothing to change.", actionIds: [] };
          const { actionId } = await updateLogged(ctx, "update_pantry_item", "pantry_items", row as unknown as Record<string, unknown> & { id: string }, patch);
          return { ok: true, summary: `Updated ${label}${grams != null ? ` to ${round(grams)} g` : ""}${status ? ` (${status})` : ""}.`, actionIds: [actionId] };
        }
        const loc = location ?? (food ? defaultLocation(food) : "pantry");
        const { actionId } = await insertLogged(ctx, "update_pantry_item", "pantry_items", {
          household_id: ctx.householdId,
          food_id: food?.id ?? null,
          name: food?.name ?? name,
          location: loc,
          qty_g: grams ?? null,
          status: grams == null ? (status ?? "have") : null,
          purchased_on: ctx.today,
        });
        return { ok: true, summary: `Added ${label} to the ${loc}${grams != null ? ` (${round(grams)} g)` : ""}.`, actionIds: [actionId] };
      },
    }),

    log_food: tool({
      description: "Log something the user ate today, by food name and grams. Macros come from the foods database.",
      inputSchema: z.object({ name: z.string(), grams: z.number().positive(), slot: z.enum(["breakfast", "lunch", "dinner", "snack", "pre_workout", "post_workout"]) }),
      execute: async ({ name, grams, slot }): Promise<WriteResult> => {
        const food = await matchFood(ctx, name);
        if (!food) return { ok: false, summary: `I couldn't find "${name}" in the foods database. Add it under Foods first, or log it from Today.`, actionIds: [] };
        const m = macrosFor(food, grams);
        const { actionId } = await insertLogged(ctx, "log_food", "food_logs", {
          user_id: ctx.userId,
          log_date: ctx.today,
          meal_slot: slot,
          kind: "food",
          food_id: food.id,
          name: food.name,
          grams,
          kcal: round(m.kcal, 1),
          protein_g: round(m.protein_g, 1),
          carbs_g: round(m.carbs_g, 1),
          fat_g: round(m.fat_g, 1),
        });
        return { ok: true, summary: `Logged ${round(grams)} g ${short(food.name)} (${Math.round(m.kcal)} kcal, ${round(m.protein_g, 1)} g protein) to ${slot.replace("_", "-")}.`, actionIds: [actionId] };
      },
    }),

    remember: tool({
      description: "Save a durable preference about the user's cooking or eating (e.g. 'likes extra garlic in pasta'). Shown in every future chat.",
      inputSchema: z.object({ fact: z.string().min(3).max(200) }),
      execute: async ({ fact }): Promise<WriteResult> => {
        const { actionId } = await insertLogged(ctx, "remember", "ai_memories", { user_id: ctx.userId, fact: fact.trim() });
        return { ok: true, summary: `Remembered: ${fact.trim()}`, actionIds: [actionId] };
      },
    }),

    // ── preview cards (saved only when the user confirms) ──

    propose_recipe: tool({
      description:
        "Propose a new recipe to save to the user's recipe book. Give every ingredient in raw grams. Macros are computed from the foods database (never estimated). The user sees a card and taps Save.",
      inputSchema: RecipeProposal,
      execute: async (p) => proposal(ctx, p, null),
    }),

    propose_recipe_edit: tool({
      description: "Propose changes to one of the user's saved recipes (full new ingredient list in raw grams, and steps). The user sees a card and saves it as a new version.",
      inputSchema: RecipeProposal.extend({ recipe_id: z.string(), reason: z.string().max(120).describe("what changed, e.g. 'less oil, more chicken'") }),
      execute: async ({ recipe_id, reason, ...p }) => proposal(ctx, p, { recipe_id, reason }),
    }),
  };
}

export const RecipeProposal = z.object({
  title: z.string().min(2).max(100),
  description: z.string().max(300).optional(),
  servings: z.number().positive().max(50),
  effort: z.enum(["lazy", "chef"]).default("lazy"),
  cuisine: z.string().optional(),
  protein_source: z.string().optional(),
  prep_min: z.number().int().min(0).optional(),
  cook_min: z.number().int().min(0).optional(),
  equipment: z.array(z.string()).max(6).optional(),
  ingredients: z.array(z.object({ name: z.string(), grams: z.number().min(0).nullable(), optional: z.boolean().optional(), note: z.string().optional() })).min(1).max(40),
  steps: z.array(z.string()).max(30),
});
export type RecipeProposal = z.infer<typeof RecipeProposal>;

export interface ProposalCard {
  kind: "recipe";
  edit: { recipe_id: string; reason: string } | null;
  recipe: Omit<RecipeProposal, "ingredients">;
  ingredients: MatchedIngredient[];
  perServing: { kcal: number; protein_g: number; carbs_g: number; fat_g: number };
  total: { kcal: number; protein_g: number; carbs_g: number; fat_g: number };
  unmatched: string[];
}

async function proposal(ctx: ToolCtx, p: RecipeProposal, edit: ProposalCard["edit"]): Promise<ProposalCard> {
  const { ingredients, ...recipe } = p;
  const matched = await Promise.all(ingredients.map(async (i) => ({ i, f: await matchFood(ctx, i.name) })));
  const ings = matched.map(({ i, f }) => ({ name: i.name, grams: i.grams, optional: i.optional, note: i.note ?? null, food_id: f?.id ?? null, food_name: f?.name ?? null, food: f }));
  const m = proposalMacros(ings, p.servings);
  return { kind: "recipe", edit, recipe, ingredients: ings.map(({ food: _f, ...rest }) => (void _f, rest)), perServing: m.perServing, total: m.total, unmatched: m.unmatched };
}

export type Tools = ReturnType<typeof buildTools>;
