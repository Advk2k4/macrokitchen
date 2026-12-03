"use client";

import { useEffect, useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Check, ChevronDown, ImageIcon, Loader2, PackageX, Plus, ShoppingCart, Sparkles, Wand2 } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { SkeletonList } from "@/components/foods/food-row";
import { Sheet } from "@/components/sheet";
import { GroceryItemSheet } from "@/components/grocery/grocery-item-sheet";
import { GenerateSheet } from "@/components/grocery/generate-sheet";
import { useToast } from "@/components/toast";
import { useSession } from "@/lib/auth/session-provider";
import { clearMatch, wordGroups } from "@/lib/ai/match";
import { searchSavedFoods } from "@/lib/foods/client";
import type { FoodWithUnits } from "@/lib/foods/types";
import {
  addRecipeToList,
  addToGrocery,
  checkItem,
  deleteGroceryItems,
  generateFromPlan,
  listGrocery,
  listStores,
  uncheckItem,
  updateGroceryItem,
  type GroceryWithFood,
  type Store,
} from "@/lib/grocery/client";
import { groupList, qtyText, storeFor } from "@/lib/grocery/engine";
import { deletePhoto, listPhotos, signedUrls, uploadPhoto } from "@/lib/photos/client";
import { listRecipes } from "@/lib/recipes/client";
import type { Photo, RecipeWithIngredients } from "@/lib/recipes/types";
import { restoreRows } from "@/lib/sync/mutate";
import { cn } from "@/lib/utils";

/** Reference photos live on the food when there is one (so they come back next time), else on the item. */
const photoEntity = (i: Pick<GroceryWithFood, "id" | "food_id">) => (i.food_id ? { type: "food", id: i.food_id } : { type: "grocery_item", id: i.id });

export default function GroceryPage() {
  const { session, household, members } = useSession();
  const items = useLiveQuery(listGrocery, []) ?? null;
  const stores = useLiveQuery(listStores, [], [] as Store[]);
  const recipes = useLiveQuery(listRecipes, [], [] as RecipeWithIngredients[]);
  const photos = useLiveQuery(
    async () => {
      const list = await listGrocery();
      const [byFood, byItem] = await Promise.all([
        listPhotos("food", list.map((i) => i.food_id).filter(Boolean) as string[]),
        listPhotos("grocery_item", list.map((i) => i.id)),
      ]);
      return [...byFood, ...byItem];
    },
    [],
    [] as Photo[],
  );
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [storeFilter, setStoreFilter] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [viewing, setViewing] = useState<Photo | null>(null);
  const [generating, setGenerating] = useState(false);
  const [showCart, setShowCart] = useState(false);
  const { flash, node: toastNode } = useToast();

  const paths = useMemo(() => photos.flatMap((p) => [p.storage_path, p.thumb_path].filter(Boolean) as string[]), [photos]);
  useEffect(() => {
    if (!paths.length) return;
    let cancelled = false;
    signedUrls(paths)
      .then((u) => !cancelled && setUrls((prev) => ({ ...prev, ...u })))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [paths]);

  const open = useMemo(() => (items ?? []).filter((i) => !i.checked), [items]);
  const cart = useMemo(() => (items ?? []).filter((i) => i.checked).sort((a, b) => (b.checked_at ?? "").localeCompare(a.checked_at ?? "")), [items]);
  const storeKey = (v: string) => storeFor(v, stores)?.id ?? v;
  const shown = storeFilter ? open.filter((i) => storeKey(i.store) === storeFilter) : open;
  const groups = useMemo(() => groupList(shown, stores), [shown, stores]);
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const i of open) m.set(storeKey(i.store), (m.get(storeKey(i.store)) ?? 0) + 1);
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- storeKey only depends on stores
  }, [open, stores]);
  const photosFor = (i: GroceryWithFood) => {
    const e = photoEntity(i);
    return photos.filter((p) => p.entity_type === e.type && p.entity_id === e.id);
  };
  const editingItem = items?.find((i) => i.id === editing) ?? null;
  const whoChecked = (id: string | null) => (id && id !== session?.user.id ? (members.find((m) => m.user_id === id)?.display_name ?? "someone") : null);

  async function toggle(i: GroceryWithFood) {
    if (!session) return;
    if (i.checked) {
      await uncheckItem(i.id);
      return;
    }
    const undo = await checkItem(i, session.user.id);
    const restocked = undo.pantryInserted || undo.pantryBefore;
    flash(`Got ${i.name.split(",")[0]}${restocked ? " · added to pantry" : ""}`, () => uncheckItem(i.id, undo));
  }

  async function remove(ids: string[], label: string) {
    const rows = await deleteGroceryItems(ids);
    flash(label, () => restoreRows("grocery_items", rows));
  }

  return (
    <>
      <PageHeader
        title="Grocery list"
        subtitle={items ? `${open.length} to buy${cart.length ? ` · ${cart.length} in the cart` : ""}` : "Split by store, works offline"}
        action={
          <button className="btn-primary px-3.5" onClick={() => setGenerating(true)}>
            <Wand2 className="size-5" /> <span>Fill</span>
          </button>
        }
      />

      <QuickAdd
        onAdd={async (name, food) => {
          if (!household) return;
          const n = await addToGrocery(household.id, [{ name, food_id: food?.id ?? null }], "manual");
          flash(n ? `Added ${name.split(",")[0]}` : `${name.split(",")[0]} is already on the list`);
        }}
      />

      {counts.size > 1 && (
        <div className="-mx-4 mb-3 flex gap-2 overflow-x-auto px-4 pb-1 text-sm md:mx-0 md:px-0">
          <Chip on={!storeFilter} onClick={() => setStoreFilter(null)}>
            All <span className="text-muted">{open.length}</span>
          </Chip>
          {stores
            .filter((s) => counts.get(s.id))
            .map((s) => (
              <Chip key={s.id} on={storeFilter === s.id} onClick={() => setStoreFilter(storeFilter === s.id ? null : s.id)}>
                {s.name} <span className="text-muted">{counts.get(s.id)}</span>
              </Chip>
            ))}
        </div>
      )}

      {items === null ? (
        <SkeletonList rows={5} />
      ) : open.length === 0 && cart.length === 0 ? (
        <div className="card flex flex-col items-center gap-2 p-8 text-center">
          <ShoppingCart className="size-9 text-brand" />
          <p className="font-semibold">The list is empty</p>
          <p className="max-w-xs text-sm text-muted">Type above to add something, or fill it from your meal plan or a recipe. Things that run out in the pantry land here too.</p>
          <button className="btn-primary mt-1" onClick={() => setGenerating(true)}>
            <Wand2 className="size-4" /> Fill from plan or recipe
          </button>
        </div>
      ) : (
        <div className="space-y-5">
          {open.length === 0 && (
            <p className="card flex items-center gap-2 p-4 text-sm">
              <Sparkles className="size-4 text-brand" /> Everything&apos;s in the cart.
            </p>
          )}
          {groups.map((g) => (
            <section key={g.key}>
              <h2 className="mb-2 flex items-baseline gap-2 text-base font-bold">
                {g.label} <span className="text-xs font-normal text-muted">{g.count}</span>
              </h2>
              <div className="space-y-3">
                {g.categories.map((c) => (
                  <div key={c.category}>
                    <h3 className="mb-1 px-1 text-xs font-semibold uppercase tracking-wide text-muted">{c.category}</h3>
                    <ul className="card divide-y divide-border overflow-hidden">
                      {c.items.map((i) => (
                        <ItemRow key={i.id} item={i} photos={photosFor(i)} urls={urls} onToggle={() => toggle(i)} onOpen={() => setEditing(i.id)} onView={setViewing} />
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </section>
          ))}

          {cart.length > 0 && (
            <section>
              <div className="mb-2 flex items-center gap-2">
                <button className="flex flex-1 items-center gap-1.5 text-left text-sm font-semibold" onClick={() => setShowCart((s) => !s)} aria-expanded={showCart}>
                  <ChevronDown className={cn("size-4 transition-transform", !showCart && "-rotate-90")} /> In the cart <span className="font-normal text-muted">{cart.length}</span>
                </button>
                <button className="text-sm font-medium text-brand" onClick={() => remove(cart.map((i) => i.id), `Cleared ${cart.length} item${cart.length === 1 ? "" : "s"}`)}>
                  Clear
                </button>
              </div>
              {showCart && (
                <ul className="card divide-y divide-border overflow-hidden">
                  {cart.map((i) => (
                    <li key={i.id}>
                      <button className="flex min-h-12 w-full items-center gap-3 px-4 py-2 text-left" onClick={() => toggle(i)} aria-label={`Uncheck ${i.name}`}>
                        <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-brand text-white">
                          <Check className="size-4" strokeWidth={3} />
                        </span>
                        <span className="min-w-0 flex-1 truncate text-sm text-muted line-through">{i.name}</span>
                        {whoChecked(i.checked_by) && <span className="shrink-0 text-[11px] text-muted">by {whoChecked(i.checked_by)}</span>}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </div>
      )}

      <GroceryItemSheet
        item={editingItem}
        stores={stores}
        photos={editingItem ? photosFor(editingItem) : []}
        urls={urls}
        onClose={() => setEditing(null)}
        onSave={async (i, patch) => {
          await updateGroceryItem(i.id, patch);
          setEditing(null);
        }}
        onDelete={async (i) => {
          setEditing(null);
          await remove([i.id], `Removed ${i.name.split(",")[0]}`);
        }}
        onUpload={async (i, file) => {
          if (!household || !session) return;
          const e = photoEntity(i);
          await uploadPhoto({ file, householdId: household.id, userId: session.user.id, entityType: e.type, entityId: e.id, kind: "grocery_ref" });
        }}
        onDeletePhoto={async (p) => {
          if (confirm("Remove this photo?")) await deletePhoto(p);
        }}
        onView={setViewing}
      />
      <GenerateSheet
        open={generating}
        onClose={() => setGenerating(false)}
        recipes={recipes}
        onGenerate={async (from, to) => {
          if (!household) return;
          const r = await generateFromPlan(household.id, from, to);
          setGenerating(false);
          const parts = [r.added && `${r.added} added`, r.updated && `${r.updated} topped up`].filter(Boolean).join(", ");
          flash(parts ? `From ${r.planned} planned meal${r.planned === 1 ? "" : "s"}: ${parts}` : "You already have everything for those meals");
        }}
        onAddRecipe={async (id, servings) => {
          if (!household) return;
          const n = await addRecipeToList(household.id, id, servings);
          setGenerating(false);
          flash(n ? `${n} ingredient${n === 1 ? "" : "s"} added` : "You already have everything for that");
        }}
      />
      <Sheet open={!!viewing} onClose={() => setViewing(null)} title="Reference photo" size="lg">
        {viewing &&
          (urls[viewing.storage_path] ? (
            // eslint-disable-next-line @next/next/no-img-element -- signed Supabase URL
            <img src={urls[viewing.storage_path]} alt="" className="max-h-[70dvh] w-full rounded-2xl object-contain" />
          ) : (
            <div className="flex h-60 flex-col items-center justify-center gap-2 text-sm text-muted">
              <ImageIcon className="size-6" /> Photos need a connection to load
            </div>
          ))}
      </Sheet>
      {toastNode}
    </>
  );
}

function ItemRow({ item, photos, urls, onToggle, onOpen, onView }: { item: GroceryWithFood; photos: Photo[]; urls: Record<string, string>; onToggle: () => void; onOpen: () => void; onView: (p: Photo) => void }) {
  const q = qtyText(item);
  const thumb = photos[0];
  const src = thumb ? urls[thumb.thumb_path ?? thumb.storage_path] : undefined;
  return (
    <li className="flex items-center gap-1 pr-2">
      <button className="flex size-14 shrink-0 items-center justify-center" onClick={onToggle} aria-label={`Check off ${item.name}`}>
        <span className="size-6 rounded-full border-2 border-border" />
      </button>
      <button className="flex min-h-14 min-w-0 flex-1 flex-col justify-center py-2 text-left" onClick={onOpen}>
        <span className="truncate text-[15px] font-medium leading-tight">{item.name}</span>
        {(q || item.note || item.source !== "manual") && (
          <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted">
            {q && <span className="tabular-nums">{q}</span>}
            {item.source === "out_of_stock" && (
              <span className="flex items-center gap-0.5 text-amber-600">
                <PackageX className="size-3" /> ran out
              </span>
            )}
            {item.source === "plan" && <span>from plan</span>}
            {item.note && <span className="truncate italic">{item.note}</span>}
          </span>
        )}
      </button>
      {thumb && (
        <button className="size-11 shrink-0 overflow-hidden rounded-lg bg-foreground/5" onClick={() => onView(thumb)} aria-label={`Reference photo for ${item.name}`}>
          {src ? (
            // eslint-disable-next-line @next/next/no-img-element -- signed Supabase URL
            <img src={src} alt="" className="size-full object-cover" loading="lazy" />
          ) : (
            <ImageIcon className="m-auto size-4 text-muted" />
          )}
        </button>
      )}
    </li>
  );
}

async function foodCandidates(q: string, shown: FoodWithUnits[]): Promise<FoodWithUnits[]> {
  const groups = wordGroups(q);
  const variants = [...new Set([groups.map((g) => g[0]).join(" "), ...groups.flatMap((g) => g.slice(1))].filter((v) => v.length >= 2))];
  const found = (await Promise.all(variants.map((v) => searchSavedFoods(v)))).flat();
  return [...new Map([...shown, ...found].map((f) => [f.id, f])).values()];
}

/** Type to add. Saved foods are suggested so items get a store, aisle and pantry restock; plain text works too. */
function QuickAdd({ onAdd }: { onAdd: (name: string, food: FoodWithUnits | null) => Promise<void> }) {
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const suggestions = useLiveQuery(() => (q.trim().length >= 2 ? searchSavedFoods(q).then((r) => r.slice(0, 5)) : Promise.resolve([] as FoodWithUnits[])), [q], [] as FoodWithUnits[]);

  async function add(name: string, food: FoodWithUnits | null) {
    if (!name.trim()) return;
    setBusy(true);
    try {
      await onAdd(name.trim(), food);
      setQ("");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="relative mb-4">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void (async () => {
            // Link to a saved food when the typed name clearly means one ("onions" → Onion), so it gets a store,
            // aisle and pantry restock. Search the singular / alias words too, since saved search wants every word.
            const exact = suggestions.find((f) => f.name.toLowerCase() === q.trim().toLowerCase());
            const food = exact ?? clearMatch(q, await foodCandidates(q, suggestions));
            await add(q, food);
          })();
        }}
      >
        <Plus className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-muted" />
        <input className="input pl-11 pr-10" placeholder="Add an item: paneer, onions, dish soap…" value={q} onChange={(e) => setQ(e.target.value)} enterKeyHint="done" autoComplete="off" aria-label="Add an item" />
        {busy && <Loader2 className="absolute right-3 top-1/2 size-4 -translate-y-1/2 animate-spin text-muted" />}
      </form>
      {q.trim().length >= 2 && (
        <ul className="absolute inset-x-0 top-full z-30 mt-1 overflow-hidden rounded-2xl border border-border bg-surface shadow-lg">
          {suggestions.map((f) => (
            <li key={f.id}>
              <button className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-sm active:bg-foreground/5" onClick={() => add(f.name, f)}>
                <span className="min-w-0 flex-1 truncate">{f.name}</span>
                <span className="shrink-0 text-[11px] text-muted">{f.category}</span>
              </button>
            </li>
          ))}
          <li>
            <button className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-sm text-brand active:bg-foreground/5" onClick={() => add(q, null)}>
              <Plus className="size-4" /> Add &ldquo;{q.trim()}&rdquo;
            </button>
          </li>
        </ul>
      )}
    </div>
  );
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button aria-pressed={on} onClick={onClick} className={cn("flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5", on ? "border-brand bg-brand/10 font-semibold text-brand" : "border-border bg-surface text-muted")}>
      {children}
    </button>
  );
}
