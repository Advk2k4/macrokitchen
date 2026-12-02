"use client";

import { useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { CalendarRange, ChefHat, Loader2 } from "lucide-react";
import { Sheet } from "@/components/sheet";
import { addDays, isoDate } from "@/lib/dates";
import { round } from "@/lib/foods/units";
import { getDB } from "@/lib/sync/schema";
import type { RecipeWithIngredients } from "@/lib/recipes/types";

/** Build the list from planned meals (next 7 days by default), or add one recipe's ingredients. */
export function GenerateSheet({
  open,
  onClose,
  recipes,
  onGenerate,
  onAddRecipe,
}: {
  open: boolean;
  onClose: () => void;
  recipes: RecipeWithIngredients[];
  onGenerate: (from: string, to: string) => Promise<void>;
  onAddRecipe: (recipeId: string, servings: number) => Promise<void>;
}) {
  return (
    <Sheet open={open} onClose={onClose} title="Fill the list">
      {open && <Body recipes={recipes} onGenerate={onGenerate} onAddRecipe={onAddRecipe} />}
    </Sheet>
  );
}

function Body({ recipes, onGenerate, onAddRecipe }: { recipes: RecipeWithIngredients[]; onGenerate: (from: string, to: string) => Promise<void>; onAddRecipe: (recipeId: string, servings: number) => Promise<void> }) {
  const today = isoDate(new Date());
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(addDays(today, 6));
  const [recipeId, setRecipeId] = useState(recipes[0]?.id ?? "");
  const recipe = recipes.find((r) => r.id === recipeId);
  const [servText, setServText] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const planned = useLiveQuery(
    async () => (await getDB().t("meal_plan_entries").where("date").between(from, to, true, true).toArray()).filter((e) => e.status === "planned" && e.recipe_id && !e.batch_id).length,
    [from, to],
    0,
  );
  const servings = parseFloat(servText) || recipe?.base_servings || 1;

  return (
    <div className="space-y-6">
      <section className="space-y-3">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <CalendarRange className="size-4 text-brand" /> From the meal plan
        </h3>
        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="mb-1 block text-xs text-muted">From</span>
            <input type="date" className="input" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs text-muted">To</span>
            <input type="date" className="input" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} />
          </label>
        </div>
        <p className="text-xs text-muted">
          {planned
            ? `${planned} planned meal${planned === 1 ? "" : "s"} in this range. Amounts are scaled by servings, what's in the pantry is subtracted, and packs are rounded up.`
            : "No meals planned in this range yet (the weekly planner arrives in M7). You can add a recipe below."}
        </p>
        <button
          className="btn-primary w-full"
          disabled={!planned || !!busy}
          onClick={async () => {
            setBusy("plan");
            try {
              await onGenerate(from, to);
            } finally {
              setBusy(null);
            }
          }}
        >
          {busy === "plan" && <Loader2 className="size-4 animate-spin" />} Generate list
        </button>
      </section>

      <section className="space-y-3 border-t border-border pt-5">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <ChefHat className="size-4 text-brand" /> Add a recipe
        </h3>
        {recipes.length === 0 ? (
          <p className="text-sm text-muted">No recipes saved yet.</p>
        ) : (
          <>
            <div className="flex gap-2">
              <select aria-label="Recipe" className="input min-w-0 flex-1" value={recipeId} onChange={(e) => setRecipeId(e.target.value)}>
                {recipes.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.title}
                  </option>
                ))}
              </select>
              <input aria-label="Servings" className="input w-20 text-center tabular-nums" inputMode="decimal" placeholder={String(recipe?.base_servings ?? 1)} value={servText} onChange={(e) => setServText(e.target.value.replace(/[^\d.]/g, ""))} />
            </div>
            <p className="text-xs text-muted">
              {round(servings, 1)} serving{servings === 1 ? "" : "s"}
              {recipe && servings !== recipe.base_servings ? ` (${round(servings / recipe.base_servings, 2)}× the recipe)` : ""}. Only what you don&apos;t already have goes on the list.
            </p>
            <button
              className="btn-secondary w-full"
              disabled={!recipeId || !!busy}
              onClick={async () => {
                setBusy("recipe");
                try {
                  await onAddRecipe(recipeId, servings);
                } finally {
                  setBusy(null);
                }
              }}
            >
              {busy === "recipe" && <Loader2 className="size-4 animate-spin" />} Add ingredients
            </button>
          </>
        )}
      </section>
    </div>
  );
}
