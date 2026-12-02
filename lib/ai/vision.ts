import "server-only";
import { z } from "zod";
import type { FoodWithUnits } from "@/lib/foods/types";
import { round } from "@/lib/foods/units";
import { gramsForLine } from "@/lib/import/ingredients";
import type { FridgeItem, LabelReading } from "@/lib/import/types";
import { matchFood, type ToolCtx } from "./db";
import { aiObject, imagePart } from "./structured";

// Photos → data. Nothing is saved here: the label opens in the food form and the fridge items in a checklist,
// so the user confirms every number first.

const Label = z.object({
  name: z.string().nullable().describe("product name if visible"),
  brand: z.string().nullable(),
  basis: z.enum(["serving", "100g"]).describe("which column the numbers below come from; prefer per 100 g when the label has it"),
  serving_g: z.number().nullable().describe("serving size in grams (or ml) if shown"),
  kcal: z.number(),
  protein_g: z.number(),
  carbs_g: z.number().describe("total carbohydrate"),
  fat_g: z.number().describe("total fat"),
  fiber_g: z.number().nullable(),
  sugar_g: z.number().nullable(),
  sodium_mg: z.number().nullable().describe("sodium in mg; if only salt in g is shown, sodium = salt × 400"),
  confidence: z.enum(["high", "medium", "low"]).describe("low if the photo is blurry, cut off or not a nutrition label"),
});

export async function readLabel(dataUrl: string): Promise<LabelReading> {
  const { output, provider } = await aiObject({
    task: "label",
    schema: Label,
    vision: true,
    system: "Read the nutrition facts label in the photo. Copy numbers exactly; do not estimate. Energy in kJ only: kcal = kJ ÷ 4.184. Use null for anything not on the label.",
    messages: [{ role: "user", content: [{ type: "text", text: "Nutrition label:" }, imagePart(dataUrl)] }],
  });
  const r = (v: number | null, d = 1) => (v == null || !Number.isFinite(v) ? null : round(Math.max(0, v), d));
  return {
    name: output.name?.trim() || null,
    brand: output.brand?.trim() || null,
    basis: output.basis === "serving" && output.serving_g ? "serving" : "100g",
    serving_g: r(output.serving_g),
    kcal: r(output.kcal, 0) ?? 0,
    protein_g: r(output.protein_g) ?? 0,
    carbs_g: r(output.carbs_g) ?? 0,
    fat_g: r(output.fat_g) ?? 0,
    fiber_g: r(output.fiber_g),
    sugar_g: r(output.sugar_g),
    sodium_mg: r(output.sodium_mg, 0),
    confidence: output.confidence,
    provider,
  };
}

const Fridge = z.object({
  items: z
    .array(
      z.object({
        name: z.string().describe('generic food name, e.g. "chicken breast", "eggs", "paneer", "spinach"'),
        count: z.number().nullable().describe("how many, for countable things (eggs, onions, cans)"),
        grams: z.number().nullable().describe("estimated weight in grams if it can be judged from the pack or size"),
        location: z.enum(["fridge", "freezer", "pantry"]),
        low: z.boolean().describe("nearly finished"),
      }),
    )
    .max(40),
});

export async function readFridge(ctx: ToolCtx, dataUrl: string, where: "fridge" | "freezer" | "pantry"): Promise<{ items: FridgeItem[]; provider: string }> {
  const { output, provider } = await aiObject({
    task: "fridge",
    schema: Fridge,
    vision: true,
    system: `List the foods you can see in this ${where} photo. Skip drinks you can't identify, condiments you can't read and non-food items. Weights are rough estimates from pack sizes; use null when you can't tell.`,
    messages: [{ role: "user", content: [{ type: "text", text: `Photo of my ${where}:` }, imagePart(dataUrl)] }],
  });
  const seen = new Set<string>();
  const items: FridgeItem[] = [];
  for (const it of output.items) {
    const food = (await matchFood(ctx, it.name)) as unknown as FoodWithUnits | null;
    const key = food?.id ?? it.name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const fromCount = it.count && food ? gramsForLine({ qty: it.count, unit: null }, food, food.food_units ?? []) : null;
    const grams = it.grams ?? fromCount?.grams ?? null;
    items.push({ name: it.name, qty_g: grams != null ? round(grams) : null, location: it.location ?? where, status: it.low ? "low" : "have", food });
  }
  return { items, provider };
}
