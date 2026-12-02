"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { getDB } from "@/lib/sync/schema";
import { ChefHat, Clock, Download, Plus, Search, X } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { SkeletonList } from "@/components/foods/food-row";
import { MacroLine } from "@/components/foods/macro-line";
import { RecipeEditor, emptyDraft, type EditorSeed } from "@/components/recipes/recipe-editor";
import { RecipeSheet } from "@/components/recipes/recipe-sheet";
import { CookSheet } from "@/components/recipes/cook-sheet";
import { ImportSheet } from "@/components/recipes/import-sheet";
import { importQueue, useImportQueue } from "@/lib/import/queue";
import type { ImportResult } from "@/lib/import/types";
import { useSession } from "@/lib/auth/session-provider";
import { deleteRecipe, draftFrom, duplicateRecipe, listRecipes, restoreDeletedRecipe, restoreVersion, setCoverPhoto } from "@/lib/recipes/client";
import { deletePhoto, listPhotos, signedUrls, uploadPhoto } from "@/lib/photos/client";
import { divideMacros, recipeTotals } from "@/lib/recipes/engine";
import { EQUIPMENT, totalMinutes, type Photo, type RecipeWithIngredients } from "@/lib/recipes/types";
import { cn } from "@/lib/utils";

type Filter = { effort: "all" | "lazy" | "chef"; protein: string | null; equipment: string | null; maxMin: number | null };
const NO_FILTER: Filter = { effort: "all", protein: null, equipment: null, maxMin: null };

export default function RecipesPage() {
  const { session, household } = useSession();
  const recipes = useLiveQuery(listRecipes, []) ?? null;
  const photos = useLiveQuery(async () => listPhotos("recipe", (await getDB().t("recipes").toCollection().primaryKeys()) as string[]), [], [] as Photo[]);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>(NO_FILTER);
  const [openId, setOpenId] = useState<string | null>(null);
  const [editor, setEditor] = useState<(EditorSeed & { queueId?: string; fromImport?: boolean }) | null>(null);
  const [importing, setImporting] = useState(false);
  const queue = useImportQueue();
  const toReview = queue.filter((i) => i.status === "ready").length;

  const VIA: Record<ImportResult["via"], string> = { "json-ld": "Imported from the recipe page", ai: "Read by the AI", notes: "Read line by line (no AI)", video: "Read from the video" };
  function review(r: ImportResult, queueId?: string) {
    setImporting(false);
    setEditor({ draft: r.draft, key: queueId ?? `import-${Date.now()}`, queueId, fromImport: true, notice: { title: `${VIA[r.via]}${r.provider ? ` (via ${r.provider})` : ""}. Check it, then save.`, flags: r.flags } });
  }
  const [cook, setCook] = useState<{ recipe: RecipeWithIngredients; factor: number } | null>(null);
  const [toast, setToast] = useState<{ msg: string; undo?: () => void } | null>(null);

  const flash = useCallback((msg: string, undo?: () => void) => {
    setToast({ msg, undo });
    setTimeout(() => setToast((t) => (t?.msg === msg ? null : t)), undo ? 6000 : 2500);
  }, []);

  // Signed URLs for photo thumbnails (online only; offline shows the placeholder)
  const photoPaths = useMemo(() => photos.flatMap((p) => [p.storage_path, p.thumb_path].filter(Boolean) as string[]), [photos]);
  useEffect(() => {
    if (!photoPaths.length) return;
    let cancelled = false;
    signedUrls(photoPaths)
      .then((u) => !cancelled && setUrls((prev) => ({ ...prev, ...u })))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [photoPaths]);

  const proteins = useMemo(() => [...new Set((recipes ?? []).map((r) => r.protein_source).filter(Boolean) as string[])].sort(), [recipes]);
  const shown = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return (recipes ?? []).filter((r) => {
      if (filter.effort !== "all" && r.effort !== filter.effort) return false;
      if (filter.protein && r.protein_source !== filter.protein) return false;
      if (filter.equipment && !r.equipment.includes(filter.equipment)) return false;
      if (filter.maxMin && (totalMinutes(r) === 0 || totalMinutes(r) > filter.maxMin)) return false;
      if (!words.length) return true;
      const hay = [r.title, r.description, r.cuisine, r.protein_source, ...r.tags, ...r.recipe_ingredients.map((i) => i.name)].join(" ").toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  }, [recipes, q, filter]);

  const open = recipes?.find((r) => r.id === openId) ?? null;
  const coverFor = (r: RecipeWithIngredients) => {
    const p = photos.find((x) => x.id === r.cover_photo_id) ?? photos.find((x) => x.entity_id === r.id && x.kind === "plated");
    return p ? urls[p.thumb_path ?? p.storage_path] : undefined;
  };
  const filtersOn = filter.effort !== "all" || filter.protein || filter.equipment || filter.maxMin;

  return (
    <>
      <PageHeader
        title="Recipes"
        subtitle={recipes ? `${recipes.length} recipe${recipes.length === 1 ? "" : "s"} · macros from raw weights` : "Lazy & Chef mode"}
        action={
          <div className="flex gap-2">
            <button className="btn-secondary relative px-3.5" onClick={() => setImporting(true)}>
              <Download className="size-5" /> <span>Import</span>
              {toReview > 0 && <span className="absolute -right-1 -top-1 flex size-5 items-center justify-center rounded-full bg-brand text-[11px] font-bold text-white">{toReview}</span>}
            </button>
            <button className="btn-primary px-3.5" onClick={() => setEditor({ draft: emptyDraft() })}>
              <Plus className="size-5" /> <span>New</span>
            </button>
          </div>
        }
      />

      <div className="sticky top-[env(safe-area-inset-top)] z-20 -mx-4 mb-4 space-y-2 bg-background/90 px-4 py-2 backdrop-blur md:top-0 md:-mx-8 md:px-8">
        <div className="relative">
          <Search className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-muted" />
          <input type="text" inputMode="search" autoComplete="off" className="input pl-11 pr-10" placeholder="Search recipes or ingredients" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search recipes" />
          {q && (
            <button className="absolute right-2 top-1/2 flex size-9 -translate-y-1/2 items-center justify-center text-muted" onClick={() => setQ("")} aria-label="Clear search">
              <X className="size-4" />
            </button>
          )}
        </div>
        <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 text-sm md:mx-0 md:px-0">
          <FilterChip on={filter.effort === "lazy"} onClick={() => setFilter((f) => ({ ...f, effort: f.effort === "lazy" ? "all" : "lazy" }))}>😴 Lazy</FilterChip>
          <FilterChip on={filter.effort === "chef"} onClick={() => setFilter((f) => ({ ...f, effort: f.effort === "chef" ? "all" : "chef" }))}>👨‍🍳 Chef</FilterChip>
          <FilterChip on={filter.maxMin === 30} onClick={() => setFilter((f) => ({ ...f, maxMin: f.maxMin === 30 ? null : 30 }))}>≤ 30 min</FilterChip>
          {proteins.map((p) => (
            <FilterChip key={p} on={filter.protein === p} onClick={() => setFilter((f) => ({ ...f, protein: f.protein === p ? null : p }))}>{p}</FilterChip>
          ))}
          {EQUIPMENT.filter((e) => recipes?.some((r) => r.equipment.includes(e.id))).map((e) => (
            <FilterChip key={e.id} on={filter.equipment === e.id} onClick={() => setFilter((f) => ({ ...f, equipment: f.equipment === e.id ? null : e.id }))}>{e.label}</FilterChip>
          ))}
          {filtersOn && (
            <button className="shrink-0 px-2 text-brand" onClick={() => setFilter(NO_FILTER)}>Clear</button>
          )}
        </div>
      </div>

      {recipes === null ? (
        <SkeletonList rows={4} />
      ) : recipes.length === 0 ? (
        <div className="card flex flex-col items-center gap-3 p-8 text-center">
          <ChefHat className="size-10 text-brand" />
          <p className="font-semibold">No recipes yet</p>
          <p className="max-w-sm text-sm text-muted">Add your go-tos with raw ingredient weights. Macros per serving and per batch are calculated from the foods database, and you can scale to 2×, a target cooked weight, or the chicken you have.</p>
          <button className="btn-primary mt-1" onClick={() => setEditor({ draft: emptyDraft() })}>
            <Plus className="size-4" /> Add your first recipe
          </button>
        </div>
      ) : shown.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted">No recipes match.</p>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {shown.map((r) => {
            const { totals } = recipeTotals(r.recipe_ingredients);
            const per = divideMacros(totals, r.base_servings);
            const cover = coverFor(r);
            return (
              <li key={r.id}>
                <button className="card flex w-full items-center gap-3 p-3 text-left active:scale-[0.99]" onClick={() => setOpenId(r.id)}>
                  <div className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-brand/10">
                    {cover ? (
                      // eslint-disable-next-line @next/next/no-img-element -- signed Supabase URL
                      <img src={cover} alt="" className="size-full object-cover" loading="lazy" />
                    ) : (
                      <ChefHat className="size-6 text-brand" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold">{r.title}</p>
                    <p className="mt-0.5 text-xs text-muted">
                      <MacroLine m={per} /> <span className="text-muted/70">/ serving</span>
                    </p>
                    <p className="mt-1 flex items-center gap-2 text-[11px] text-muted">
                      <span>{r.effort === "lazy" ? "😴 Lazy" : "👨‍🍳 Chef"}</span>
                      {totalMinutes(r) > 0 && (
                        <span className="flex items-center gap-0.5">
                          <Clock className="size-3" /> {totalMinutes(r)} min
                        </span>
                      )}
                      {r.base_servings !== 1 && <span>{r.base_servings} servings</span>}
                    </p>
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <RecipeSheet
        recipe={open}
        photos={photos.filter((p) => p.entity_id === openId)}
        urls={urls}
        onClose={() => setOpenId(null)}
        onEdit={(r) => {
          setOpenId(null);
          setEditor({ draft: draftFrom(r), id: r.id });
        }}
        onDuplicate={async (r) => {
          const id = await duplicateRecipe(household!.id, r);
          setOpenId(id);
          flash("Duplicated");
        }}
        onDelete={async (r) => {
          const removed = await deleteRecipe(r.id);
          setOpenId(null);
          flash(`Deleted “${r.title}”`, async () => {
            if (removed) await restoreDeletedRecipe(removed);
            setToast(null);
          });
        }}
        onRestore={async (r, v) => {
          await restoreVersion(household!.id, r, v);
          flash("Version restored");
        }}
        onUpload={async (r, file, kind) => {
          const p = await uploadPhoto({ file, householdId: household!.id, userId: session!.user.id, entityType: "recipe", entityId: r.id, kind });
          if (!r.cover_photo_id && kind === "plated") await setCoverPhoto(r.id, p.id);
        }}
        onDeletePhoto={async (p) => {
          await deletePhoto(p);
          if (open?.cover_photo_id === p.id) await setCoverPhoto(open.id, null);
        }}
        onCook={(r, factor) => {
          setOpenId(null);
          setCook({ recipe: r, factor });
        }}
        onSetCover={async (r, p) => {
          await setCoverPhoto(r.id, p.id);
        }}
      />

      <CookSheet
        recipe={cook?.recipe ?? null}
        factor={cook?.factor ?? 1}
        onClose={() => setCook(null)}
        onDone={async (b, kcal) => {
          setCook(null);
          flash(kcal != null ? `Batch saved · logged ${Math.round(kcal)} kcal` : `Batch saved: ${b.cooked_yield_g ? `${Math.round(b.cooked_yield_g)} g` : `${b.servings} servings`} in the ${b.location}`);
        }}
      />

      <RecipeEditor
        seed={editor}
        onClose={() => {
          // back to the review queue if that's where this came from
          if (editor?.queueId) setImporting(true);
          setEditor(null);
        }}
        onSaved={async (id) => {
          const wasEdit = !!editor?.id;
          const queueId = editor?.queueId;
          setEditor(null);
          if (queueId) {
            importQueue.mark(queueId, "saved");
            const more = queue.some((i) => i.id !== queueId && (i.status === "ready" || i.status === "waiting" || i.status === "reading"));
            if (more) {
              setImporting(true);
              flash("Recipe saved. Next one?");
              return;
            }
          }
          setOpenId(id);
          flash(wasEdit ? "Recipe updated" : "Recipe saved");
        }}
      />
      <ImportSheet open={importing} onClose={() => setImporting(false)} onReview={review} />

      {toast && (
        <div role="status" className="fixed inset-x-0 bottom-24 z-[60] flex justify-center px-4 md:bottom-8">
          <span className="flex items-center gap-3 rounded-full bg-foreground px-4 py-2.5 text-sm font-medium text-background shadow-lg">
            {toast.msg}
            {toast.undo && (
              <button className="font-bold text-brand" onClick={toast.undo}>
                Undo
              </button>
            )}
          </span>
        </div>
      )}
    </>
  );
}

function FilterChip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button aria-pressed={on} onClick={onClick} className={cn("min-h-10 shrink-0 rounded-full border px-3.5 py-1.5", on ? "border-brand bg-brand/10 font-semibold text-brand" : "border-border bg-surface text-muted")}>
      {children}
    </button>
  );
}
