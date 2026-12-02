"use client";

import { useMemo, useState } from "react";
import { Check, ChefHat, Clock, Flame, ListPlus, Loader2 } from "lucide-react";
import { Sheet } from "@/components/sheet";
import { MacroLine } from "@/components/foods/macro-line";
import { fmtG, round } from "@/lib/foods/units";
import { rankRecipes, type Match, type MatchFilters, type PantryLike } from "@/lib/pantry/engine";
import { fmtFactor } from "@/lib/recipes/engine";
import { EQUIPMENT, totalMinutes, type RecipeWithIngredients } from "@/lib/recipes/types";
import { cn } from "@/lib/utils";

/**
 * "Cook With What I Have": saved recipes ranked by what's in stock, with a bonus for using up what expires soon
 * and a check against today's remaining kcal / protein. No AI involved.
 */
export function CookWithSheet({
  open,
  onClose,
  recipes,
  pantry,
  left,
  today,
  onCook,
  onAddMissing,
}: {
  open: boolean;
  onClose: () => void;
  recipes: RecipeWithIngredients[];
  pantry: PantryLike[];
  left: { kcal: number; protein_g: number } | null;
  today: string;
  onCook: (r: RecipeWithIngredients, factor: number) => void;
  onAddMissing: (m: Match<RecipeWithIngredients>) => Promise<void>;
}) {
  const [filters, setFilters] = useState<MatchFilters>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [added, setAdded] = useState<Set<string>>(new Set());
  const ranked = useMemo(() => (open ? rankRecipes(recipes, pantry, left, today, filters) : []), [open, recipes, pantry, left, today, filters]);
  const toggle = <K extends keyof MatchFilters>(k: K, v: MatchFilters[K]) => setFilters((f) => ({ ...f, [k]: f[k] === v ? null : v }));
  const equipment = EQUIPMENT.filter((e) => recipes.some((r) => r.equipment.includes(e.id)));

  return (
    <Sheet open={open} onClose={onClose} title="Cook with what I have" size="lg">
      <div className="-mx-1 mb-3 flex gap-2 overflow-x-auto px-1 pb-1 text-sm">
        <Chip on={filters.effort === "lazy"} onClick={() => toggle("effort", "lazy")}>😴 Lazy</Chip>
        <Chip on={filters.effort === "chef"} onClick={() => toggle("effort", "chef")}>👨‍🍳 Chef</Chip>
        <Chip on={filters.maxMin === 30} onClick={() => toggle("maxMin", 30)}>≤ 30 min</Chip>
        {equipment.map((e) => (
          <Chip key={e.id} on={filters.equipment === e.id} onClick={() => toggle("equipment", e.id)}>
            {e.label}
          </Chip>
        ))}
      </div>
      {left && (
        <p className="mb-3 text-xs text-muted">
          Today you have {Math.max(0, Math.round(left.kcal))} kcal and {Math.max(0, Math.round(left.protein_g))} g protein left.
        </p>
      )}

      {recipes.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted">Save a few recipes first; this ranks them by what&apos;s in your pantry.</p>
      ) : ranked.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted">No recipes match those filters.</p>
      ) : (
        <ul className="space-y-3">
          {ranked.map((m) => {
            const r = m.recipe;
            const pct = Math.round(m.coverage * 100);
            return (
              <li key={r.id} className="rounded-2xl border border-border p-3">
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold leading-tight">{r.title}</p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted">
                      <span>{r.effort === "chef" ? "👨‍🍳 Chef" : "😴 Lazy"}</span>
                      {totalMinutes(r) > 0 && (
                        <span className="flex items-center gap-0.5">
                          <Clock className="size-3" /> {totalMinutes(r)} min
                        </span>
                      )}
                      {m.factor !== 1 && (
                        <span className="font-medium text-brand">
                          {fmtFactor(m.factor)} for the {m.anchorName?.split(",")[0].toLowerCase()} you have
                        </span>
                      )}
                    </p>
                  </div>
                  <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-xs font-bold tabular-nums", pct === 100 ? "bg-emerald-600/15 text-emerald-700 dark:text-emerald-300" : pct >= 60 ? "bg-amber-500/15 text-amber-700 dark:text-amber-300" : "bg-foreground/10 text-muted")}>
                    {pct === 100 ? "Have it all" : `${pct}% in stock`}
                  </span>
                </div>

                {m.expiring.length > 0 && (
                  <p className="mt-2 flex items-center gap-1.5 text-xs font-medium text-red-600 dark:text-red-400">
                    <Flame className="size-3.5" /> Uses up {m.expiring.map((n) => n.split(",")[0].toLowerCase()).join(", ")} before it expires
                  </p>
                )}

                <p className="mt-2 text-xs">
                  Per serving: <MacroLine m={m.perServing} />
                  {left && (
                    <span className={cn("ml-1.5 font-semibold", m.fits ? "text-protein" : "text-amber-600")}>
                      {m.fits ? `fits · ${fmtG(m.perServing.protein_g)} P` : `over by ${m.overKcal} kcal`}
                    </span>
                  )}
                </p>

                {m.missing.length > 0 && (
                  <p className="mt-2 text-xs text-muted">
                    Missing:{" "}
                    {m.missing.map((x, i) => (
                      <span key={x.name}>
                        {i > 0 && ", "}
                        <span className="text-foreground">{x.name.split(",")[0]}</span>
                        {x.needG > 0 && ` ${x.haveG > 0 ? `${round(x.haveG)}/` : ""}${round(x.needG)} g`}
                      </span>
                    ))}
                  </p>
                )}

                <div className="mt-3 flex gap-2">
                  {m.missing.length > 0 && (
                    <button
                      className="btn-secondary flex-1 text-sm"
                      disabled={busy === r.id || added.has(r.id)}
                      onClick={async () => {
                        setBusy(r.id);
                        try {
                          await onAddMissing(m);
                          setAdded((s) => new Set(s).add(r.id));
                        } finally {
                          setBusy(null);
                        }
                      }}
                    >
                      {busy === r.id ? <Loader2 className="size-4 animate-spin" /> : added.has(r.id) ? <Check className="size-4" /> : <ListPlus className="size-4" />}
                      {added.has(r.id) ? "On the list" : "Add missing to list"}
                    </button>
                  )}
                  <button className="btn-primary flex-1 text-sm" onClick={() => onCook(r, m.factor)}>
                    <ChefHat className="size-4" /> Cook{m.factor !== 1 ? ` ${fmtFactor(m.factor)}` : ""}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Sheet>
  );
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button aria-pressed={on} onClick={onClick} className={cn("shrink-0 rounded-full border px-3 py-1.5", on ? "border-brand bg-brand/10 font-semibold text-brand" : "border-border bg-surface text-muted")}>
      {children}
    </button>
  );
}
