"use client";

import { useEffect, useState } from "react";
import { ChefHat, Clock, Copy, ExternalLink, Flame, History, Loader2, MoreHorizontal, Pencil, RotateCcw, Timer, Trash2 } from "lucide-react";
import { Sheet } from "@/components/sheet";
import { MacroGrid, MacroLine } from "@/components/foods/macro-line";
import { RecipePhotos } from "./recipe-photos";
import { cooking } from "@/lib/cooking/store";
import { listVersions } from "@/lib/recipes/client";
import {
  defaultAnchorIndex,
  divideMacros,
  fmtFactor,
  proteinPct,
  recipeTotals,
  scaleFactor,
  scaleIngredient,
  scaledTotals,
  type ScaleSpec,
} from "@/lib/recipes/engine";
import { EQUIPMENT, totalMinutes, type Photo, type PhotoKind, type RecipeVersion, type RecipeWithIngredients } from "@/lib/recipes/types";
import { round } from "@/lib/foods/units";
import { cn } from "@/lib/utils";

export interface RecipeSheetProps {
  recipe: RecipeWithIngredients | null;
  photos: Photo[];
  urls: Record<string, string>;
  onClose: () => void;
  onEdit: (r: RecipeWithIngredients) => void;
  onDuplicate: (r: RecipeWithIngredients) => Promise<void>;
  onDelete: (r: RecipeWithIngredients) => Promise<void>;
  onRestore: (r: RecipeWithIngredients, v: RecipeVersion) => Promise<void>;
  onUpload: (r: RecipeWithIngredients, file: File, kind: PhotoKind) => Promise<void>;
  onDeletePhoto: (p: Photo) => Promise<void>;
  onSetCover: (r: RecipeWithIngredients, p: Photo) => Promise<void>;
  onCook: (r: RecipeWithIngredients, factor: number) => void;
}

export function RecipeSheet(props: RecipeSheetProps) {
  const [menu, setMenu] = useState(false);
  const r = props.recipe;
  return (
    <Sheet
      open={!!r}
      onClose={() => {
        setMenu(false);
        props.onClose();
      }}
      title={r?.title ?? "Recipe"}
      size="lg"
      headerAction={
        r && (
          <div className="relative">
            <button className="flex size-10 items-center justify-center rounded-full text-muted hover:bg-foreground/5" aria-label="More actions" aria-expanded={menu} onClick={() => setMenu((m) => !m)}>
              <MoreHorizontal className="size-5" />
            </button>
            {menu && (
              <div className="absolute right-0 top-11 z-10 w-48 overflow-hidden rounded-2xl border border-border bg-surface py-1 shadow-xl" role="menu">
                <MenuItem icon={Pencil} label="Edit" onClick={() => (setMenu(false), props.onEdit(r))} />
                <MenuItem icon={Copy} label="Duplicate" onClick={() => (setMenu(false), void props.onDuplicate(r))} />
                <MenuItem
                  icon={Trash2}
                  label="Delete"
                  danger
                  onClick={() => {
                    setMenu(false);
                    if (confirm(`Delete “${r.title}”? You can undo right after.`)) void props.onDelete(r);
                  }}
                />
              </div>
            )}
          </div>
        )
      }
    >
      {r && <Detail key={r.id + r.updated_at} {...props} recipe={r} />}
    </Sheet>
  );
}

function MenuItem({ icon: Icon, label, onClick, danger }: { icon: typeof Pencil; label: string; onClick: () => void; danger?: boolean }) {
  return (
    <button role="menuitem" onClick={onClick} className={cn("flex w-full items-center gap-3 px-4 py-3 text-left text-sm hover:bg-foreground/5", danger && "text-red-600")}>
      <Icon className="size-4" /> {label}
    </button>
  );
}

type Mode = "servings" | "yield" | "anchor";

function Detail({ recipe: r, photos, urls, onClose, onEdit, onRestore, onUpload, onDeletePhoto, onSetCover, onCook }: RecipeSheetProps & { recipe: RecipeWithIngredients }) {
  const ings = r.recipe_ingredients;
  const base = recipeTotals(ings);
  const anchorDefault = defaultAnchorIndex(ings);
  const [mode, setMode] = useState<Mode>("servings");
  const [servings, setServings] = useState(r.base_servings);
  const [customServ, setCustomServ] = useState("");
  const [cookedText, setCookedText] = useState("");
  const [anchorIdx, setAnchorIdx] = useState(anchorDefault);
  const [haveText, setHaveText] = useState("");

  const anchor = ings[anchorIdx];
  const spec: ScaleSpec =
    mode === "servings"
      ? { mode, target: servings, base: r.base_servings }
      : mode === "yield"
        ? { mode, targetCookedG: parseFloat(cookedText), rawTotalG: base.rawGrams, yieldRatio: r.typical_yield_ratio ?? 0 }
        : { mode, haveG: parseFloat(haveText), recipeG: Number(anchor?.raw_grams ?? 0) };
  const factor = scaleFactor(spec);
  const scaled = scaledTotals(ings, factor);
  const servingsAtFactor = r.base_servings * factor;
  const perServing = divideMacros(scaled.totals, servingsAtFactor);
  const cookedEst = r.typical_yield_ratio ? scaled.rawGrams * r.typical_yield_ratio : null;
  const per100Cooked = cookedEst ? divideMacros(scaled.totals, cookedEst / 100) : null;

  const groups = new Map<string, typeof ings>();
  ings.forEach((i) => {
    const g = i.ingredient_group ?? "";
    groups.set(g, [...(groups.get(g) ?? []), i]);
  });

  return (
    <div className="space-y-6">
      {r.description && <p className="text-sm text-muted">{r.description}</p>}
      <div className="flex flex-wrap gap-1.5 text-xs">
        <Chip>{r.effort === "lazy" ? "😴 Lazy" : "👨‍🍳 Chef"}</Chip>
        {totalMinutes(r) > 0 && (
          <Chip>
            <Clock className="size-3" /> {r.prep_min ? `${r.prep_min} prep · ` : ""}
            {r.cook_min ? `${r.cook_min} cook` : `${totalMinutes(r)} min`}
          </Chip>
        )}
        {r.cuisine && <Chip>{r.cuisine}</Chip>}
        {r.protein_source && <Chip>{r.protein_source}</Chip>}
        {r.equipment.map((e) => (
          <Chip key={e}>{EQUIPMENT.find((x) => x.id === e)?.label ?? e}</Chip>
        ))}
        {r.tags.map((t) => (
          <Chip key={t}>#{t}</Chip>
        ))}
      </div>

      {/* ── Macros ── */}
      <section>
        <div className="mb-2 flex items-baseline justify-between">
          <h3 className="font-semibold">
            Per serving <span className="text-sm font-normal text-muted">of {round(servingsAtFactor, 1)}</span>
          </h3>
          <span className="text-xs text-muted">{round(proteinPct(perServing))}% kcal from protein</span>
        </div>
        <MacroGrid m={perServing} />
        <p className="mt-2 text-xs text-muted">
          Whole batch{factor !== 1 && ` at ${fmtFactor(factor)}`}: <MacroLine m={scaled.totals} />
        </p>
        {per100Cooked && (
          <p className="mt-1 text-xs text-muted">
            Per 100 g cooked (≈{Math.round(cookedEst!)} g batch): <MacroLine m={per100Cooked} />
          </p>
        )}
        {base.unmatched.length > 0 && (
          <p className="mt-2 rounded-xl bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
            Not counted (no nutrition data or no amount): {base.unmatched.join(", ")}. Edit the recipe to match them.
          </p>
        )}
      </section>

      {/* ── Scaler ── */}
      <section className="rounded-2xl border border-border p-3">
        <div className="mb-3 grid grid-cols-3 gap-1 rounded-xl bg-foreground/[0.04] p-1 text-sm" role="tablist" aria-label="Scale by">
          {(
            [
              ["servings", "Servings"],
              ["yield", "Cooked wt"],
              ["anchor", "I have…"],
            ] as const
          ).map(([m, label]) => (
            <button key={m} role="tab" aria-selected={mode === m} onClick={() => setMode(m)} className={cn("rounded-lg py-2 font-medium", mode === m ? "bg-surface shadow-sm" : "text-muted")}>
              {label}
            </button>
          ))}
        </div>
        {mode === "servings" && (
          <div className="flex flex-wrap items-center gap-2">
            {[0.5, 1, 2, 3].map((k) => {
              const target = r.base_servings * k;
              return (
                <button
                  key={k}
                  onClick={() => {
                    setServings(target);
                    setCustomServ("");
                  }}
                  className={cn("h-10 min-w-12 rounded-xl border px-3 text-sm font-semibold", servings === target && !customServ ? "border-brand bg-brand/10 text-brand" : "border-border")}
                >
                  {k}×
                </button>
              );
            })}
            <input
              className="input h-10 w-28 text-sm"
              inputMode="decimal"
              placeholder="servings"
              aria-label="Custom servings"
              value={customServ}
              onChange={(e) => {
                const t = e.target.value.replace(/[^\d.]/g, "");
                setCustomServ(t);
                const n = parseFloat(t);
                if (n > 0) setServings(n);
              }}
            />
          </div>
        )}
        {mode === "yield" &&
          (r.typical_yield_ratio ? (
            <div className="flex items-center gap-2 text-sm">
              <input className="input h-10 w-32" inputMode="decimal" placeholder="e.g. 1200" aria-label="Target cooked grams" value={cookedText} onChange={(e) => setCookedText(e.target.value.replace(/[^\d.]/g, ""))} />
              <span className="text-muted">g cooked (cooks to {round(r.typical_yield_ratio * 100)}% of raw)</span>
            </div>
          ) : (
            <p className="text-sm text-muted">Needs a known cooked weight. Edit the recipe and enter what the batch weighed once cooked (logging a cook in M3 learns it automatically).</p>
          ))}
        {mode === "anchor" &&
          (anchor ? (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <input className="input h-10 w-24" inputMode="decimal" placeholder={String(round(Number(anchor.raw_grams ?? 0)))} aria-label="Grams you have" value={haveText} onChange={(e) => setHaveText(e.target.value.replace(/[^\d.]/g, ""))} />
              <span className="text-muted">g of</span>
              <select className="input h-10 min-w-0 flex-1" value={anchorIdx} onChange={(e) => setAnchorIdx(Number(e.target.value))} aria-label="Anchor ingredient">
                {ings.map((i, idx) =>
                  i.food && Number(i.raw_grams) > 0 ? (
                    <option key={idx} value={idx}>
                      {i.name}
                    </option>
                  ) : null,
                )}
              </select>
            </div>
          ) : (
            <p className="text-sm text-muted">Add weighed ingredients to scale by what you have.</p>
          ))}
        {factor !== 1 && (
          <p className="mt-3 flex items-center justify-between text-sm">
            <span>
              Scaled <strong>{fmtFactor(factor)}</strong> · makes {round(servingsAtFactor, 1)} servings
              {cookedEst ? ` · ≈${Math.round(cookedEst)} g cooked` : ""}
            </span>
            <button
              className="text-brand"
              onClick={() => {
                setMode("servings");
                setServings(r.base_servings);
                setCustomServ("");
              }}
            >
              <RotateCcw className="size-4" aria-label="Reset scale" />
            </button>
          </p>
        )}
      </section>

      {/* ── Ingredients ── */}
      <section>
        <h3 className="mb-2 font-semibold">
          Ingredients <span className="text-sm font-normal text-muted">raw · {Math.round(scaled.rawGrams)} g total</span>
        </h3>
        <div className="space-y-4">
          {[...groups.entries()].map(([g, list]) => (
            <div key={g}>
              {g && <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">{g}</p>}
              <ul className="divide-y divide-border rounded-2xl border border-border">
                {list.map((i) => {
                  const s = scaleIngredient(i, factor);
                  const spice = i.food && !i.food.macro_relevant;
                  const toTaste = !(Number(i.raw_grams) > 0);
                  return (
                    <li key={i.id ?? i.name} className="flex items-baseline justify-between gap-3 px-3.5 py-2.5 text-sm">
                      <span className="min-w-0">
                        <span className={cn(!i.food && "text-amber-700 dark:text-amber-300")}>{i.name}</span>
                        {i.optional && <span className="ml-1.5 text-xs text-muted">optional</span>}
                        {i.note && <span className="block text-xs text-muted">{i.note}</span>}
                        {s.roundingDiffG !== 0 && (
                          <span className="block text-xs text-muted">
                            rounded to whole: {s.roundingDiffG > 0 ? "+" : ""}
                            {s.roundingDiffG} g vs exact
                          </span>
                        )}
                      </span>
                      <span className="shrink-0 text-right tabular-nums">
                        {toTaste ? (
                          <span className="text-muted">to taste</span>
                        ) : (
                          <>
                            <span className="font-semibold">{s.grams} g</span>
                            {s.displayQty != null && s.displayUnit && (
                              <span className="block text-xs text-muted">
                                {s.displayQty} {s.displayUnit}
                              </span>
                            )}
                            {spice && <span className="block text-xs text-muted">0 kcal</span>}
                          </>
                        )}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      </section>

      {/* ── Steps ── */}
      {r.steps.length > 0 && (
        <section>
          <h3 className="mb-2 font-semibold">Steps</h3>
          <ol className="space-y-3">
            {r.steps.map((s, i) => (
              <li key={i} className="flex gap-3 text-sm">
                <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-brand/10 text-xs font-bold text-brand">{i + 1}</span>
                <p className="flex-1 whitespace-pre-line leading-relaxed">
                  {s.text}
                  {s.timer_sec ? (
                    <span className="ml-2 inline-flex items-center gap-1 rounded-full bg-foreground/[0.06] px-2 py-0.5 text-xs text-muted">
                      <Timer className="size-3" /> {Math.round(s.timer_sec / 60)} min
                    </span>
                  ) : null}
                </p>
              </li>
            ))}
          </ol>
        </section>
      )}

      {r.notes && (
        <section className="rounded-2xl bg-foreground/[0.04] p-4 text-sm">
          <h3 className="mb-1 font-semibold">Notes</h3>
          <p className="whitespace-pre-line text-muted">{r.notes}</p>
        </section>
      )}
      {r.source_url && (
        <a href={r.source_url} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 text-sm text-brand">
          <ExternalLink className="size-4" /> Original recipe
        </a>
      )}

      <RecipePhotos photos={photos} urls={urls} coverId={r.cover_photo_id} onUpload={(f, k) => onUpload(r, f, k)} onDelete={onDeletePhoto} onSetCover={(p) => onSetCover(r, p)} />

      <Versions recipe={r} onRestore={(v) => onRestore(r, v)} />

      <div className="space-y-2">
        <button
          className="btn-primary min-h-12 w-full"
          onClick={() => {
            cooking.start(r, factor);
            onClose();
          }}
        >
          <Flame className="size-5" /> Start cooking{factor !== 1 ? ` (${fmtFactor(factor)})` : ""}
        </button>
        <div className="grid grid-cols-2 gap-2">
          <button className="btn-secondary" onClick={() => onEdit(r)}>
            <Pencil className="size-4" /> Edit
          </button>
          <button className="btn-secondary" onClick={() => onCook(r, factor)} disabled={base.rawGrams <= 0}>
            <ChefHat className="size-4" /> Log a cook
          </button>
        </div>
      </div>
    </div>
  );
}

function Chip({ children }: { children: React.ReactNode }) {
  return <span className="inline-flex items-center gap-1 rounded-full bg-foreground/[0.06] px-2.5 py-1 text-muted">{children}</span>;
}

function Versions({ recipe, onRestore }: { recipe: RecipeWithIngredients; onRestore: (v: RecipeVersion) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [versions, setVersions] = useState<RecipeVersion[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    listVersions(recipe.id)
      .then((v) => !cancelled && setVersions(v))
      .catch(() => !cancelled && setVersions([]));
    return () => {
      cancelled = true;
    };
  }, [open, recipe.id]);

  return (
    <section>
      <button className="flex items-center gap-2 text-sm font-medium text-muted" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <History className="size-4" /> Version history
      </button>
      {open && (
        <ul className="mt-2 divide-y divide-border rounded-2xl border border-border text-sm">
          {versions === null ? (
            <li className="flex justify-center p-4">
              <Loader2 className="size-4 animate-spin text-muted" />
            </li>
          ) : (
            versions.map((v, i) => {
              const t = recipeTotals(v.snapshot.ingredients.map((x) => ({ ...x, food: recipe.recipe_ingredients.find((ri) => ri.food_id === x.food_id)?.food ?? null })));
              const serv = Number(v.snapshot.recipe.base_servings) || 1;
              return (
                <li key={v.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                  <span className="min-w-0">
                    <span className="block">{v.reason ?? "Edited"}</span>
                    <span className="block text-xs text-muted">
                      {new Date(v.created_at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })} · {v.snapshot.ingredients.length} ingredients · ≈{Math.round(t.totals.kcal / serv)} kcal/serving
                    </span>
                  </span>
                  {i === 0 ? (
                    <span className="shrink-0 text-xs text-muted">current</span>
                  ) : (
                    <button
                      className="shrink-0 text-xs font-semibold text-brand disabled:opacity-50"
                      disabled={!!busy}
                      onClick={async () => {
                        setBusy(v.id);
                        try {
                          await onRestore(v);
                        } finally {
                          setBusy(null);
                        }
                      }}
                    >
                      {busy === v.id ? <Loader2 className="size-3.5 animate-spin" /> : "Restore"}
                    </button>
                  )}
                </li>
              );
            })
          )}
        </ul>
      )}
    </section>
  );
}
