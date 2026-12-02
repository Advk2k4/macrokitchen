"use client";

import { useState } from "react";
import Link from "next/link";
import { AlertTriangle, BookPlus, Check, ChevronDown, Loader2 } from "lucide-react";
import { useSession } from "@/lib/auth/session-provider";
import type { ProposalCard } from "@/lib/ai/tools";
import { draftFrom, getRecipe, saveRecipe } from "@/lib/recipes/client";
import type { RecipeDraft } from "@/lib/recipes/types";
import { cn } from "@/lib/utils";

const savedKey = (id: string) => `mk-ai-saved-${id}`;

/** A recipe the sous-chef proposed. Macros come from the foods database; nothing is saved until you tap Save. */
export function RecipeCard({ card, callId }: { card: ProposalCard; callId: string }) {
  const { household } = useSession();
  const [saved, setSaved] = useState<string | null>(() => (typeof window === "undefined" ? null : localStorage.getItem(savedKey(callId))));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const r = card.recipe;

  async function save() {
    if (!household) return;
    setBusy(true);
    setError(null);
    try {
      const existing = card.edit ? await getRecipe(card.edit.recipe_id) : null;
      if (card.edit && !existing) throw new Error("That recipe isn't in your book any more");
      const base: Omit<RecipeDraft, "ingredients"> = existing
        ? (({ ingredients: _i, ...rest }) => (void _i, rest))(draftFrom(existing))
        : { title: r.title, description: null, cuisine: "Indian", protein_source: null, equipment: [], prep_min: null, cook_min: null, effort: "lazy", tags: ["ai"], base_servings: 1, typical_yield_ratio: null, source_url: null, notes: null, steps: [], cover_photo_id: null };
      const draft: RecipeDraft = {
        ...base,
        title: r.title,
        description: r.description ?? base.description,
        cuisine: r.cuisine ?? base.cuisine,
        protein_source: r.protein_source ?? base.protein_source,
        equipment: r.equipment?.length ? r.equipment : base.equipment,
        prep_min: r.prep_min ?? base.prep_min,
        cook_min: r.cook_min ?? base.cook_min,
        effort: r.effort,
        base_servings: r.servings,
        steps: r.steps.map((text) => ({ text })),
        ingredients: card.ingredients.map((i) => ({
          food_id: i.food_id,
          name: i.food_name ?? i.name,
          raw_grams: i.grams,
          display_qty: null,
          display_unit: null,
          ingredient_group: null,
          optional: !!i.optional,
          note: i.note ?? null,
          food: null,
        })),
      };
      const id = await saveRecipe(household.id, draft, card.edit?.recipe_id, card.edit ? `AI: ${card.edit.reason}` : "Saved from the sous-chef");
      localStorage.setItem(savedKey(callId), id);
      setSaved(id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card overflow-hidden">
      <div className="space-y-2 p-4">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-brand">{card.edit ? "Proposed edit" : "New recipe"}</p>
        <div>
          <p className="font-semibold leading-tight">{r.title}</p>
          {card.edit && <p className="text-xs text-muted">{card.edit.reason}</p>}
          {r.description && <p className="mt-1 text-sm text-muted">{r.description}</p>}
        </div>
        <div className="grid grid-cols-4 gap-2 rounded-xl bg-foreground/5 p-2 text-center">
          {(
            [
              ["kcal", card.perServing.kcal, ""],
              ["protein", card.perServing.protein_g, "g"],
              ["carbs", card.perServing.carbs_g, "g"],
              ["fat", card.perServing.fat_g, "g"],
            ] as const
          ).map(([l, v, u]) => (
            <div key={l}>
              <p className="text-sm font-semibold tabular-nums">
                {Math.round(v)}
                {u}
              </p>
              <p className="text-[10px] text-muted">{l}</p>
            </div>
          ))}
        </div>
        <p className="text-xs text-muted">
          Per serving · {r.servings} serving{r.servings === 1 ? "" : "s"}
          {r.prep_min || r.cook_min ? ` · ${(r.prep_min ?? 0) + (r.cook_min ?? 0)} min` : ""} · {r.effort === "chef" ? "Chef" : "Lazy"} · from your foods database
        </p>
        {card.unmatched.length > 0 && (
          <p className="flex items-start gap-1.5 rounded-xl bg-amber-500/10 p-2 text-xs text-amber-700 dark:text-amber-400">
            <AlertTriangle className="mt-px size-3.5 shrink-0" /> Not in your foods yet, so not counted: {card.unmatched.join(", ")}. Link them in the recipe editor after saving.
          </p>
        )}
      </div>

      <button className="flex w-full items-center justify-between border-t border-border px-4 py-2.5 text-sm" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <span>
          {card.ingredients.length} ingredients{r.steps.length ? ` · ${r.steps.length} steps` : ""}
        </span>
        <ChevronDown className={cn("size-4 transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div className="space-y-3 border-t border-border px-4 py-3 text-sm">
          <ul className="space-y-1">
            {card.ingredients.map((i, k) => (
              <li key={k} className="flex items-baseline gap-2">
                <span className="w-14 shrink-0 text-right tabular-nums text-muted">{i.grams != null ? `${Math.round(i.grams)} g` : ""}</span>
                <span className={cn("min-w-0 flex-1", !i.food_id && "text-amber-700 dark:text-amber-400")}>
                  {i.name}
                  {i.optional && <span className="text-muted"> (optional)</span>}
                  {i.food_name && i.food_name.toLowerCase() !== i.name.toLowerCase() && <span className="block text-[11px] text-muted">→ {i.food_name}</span>}
                </span>
              </li>
            ))}
          </ul>
          {r.steps.length > 0 && (
            <ol className="list-decimal space-y-1 pl-5">
              {r.steps.map((s, k) => (
                <li key={k}>{s}</li>
              ))}
            </ol>
          )}
        </div>
      )}

      <div className="border-t border-border p-3">
        {saved ? (
          <Link href="/recipes" className="btn-secondary w-full">
            <Check className="size-4 text-brand" /> Saved · open Recipes
          </Link>
        ) : (
          <button className="btn-primary w-full" disabled={busy || !household} onClick={save}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : <BookPlus className="size-4" />} {card.edit ? "Save as new version" : "Save to recipes"}
          </button>
        )}
        {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
      </div>
    </div>
  );
}
