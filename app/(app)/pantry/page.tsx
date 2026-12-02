"use client";

import { useCallback, useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Camera, ChefHat, Flame, ListPlus, Plus, Refrigerator, ScanBarcode, Snowflake, Soup, Warehouse } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { SkeletonList } from "@/components/foods/food-row";
import { FoodPicker } from "@/components/recipes/food-picker";
import { BarcodeScanner } from "@/components/foods/barcode-scanner";
import { CookSheet } from "@/components/recipes/cook-sheet";
import { CookWithSheet } from "@/components/pantry/cook-with-sheet";
import { FridgePhotoSheet } from "@/components/pantry/fridge-photo-sheet";
import { PantryItemSheet, STATUSES, qtyLabel } from "@/components/pantry/pantry-item-sheet";
import { useToast } from "@/components/toast";
import { useSession } from "@/lib/auth/session-provider";
import { api } from "@/lib/api";
import { cacheFood, getFoodByBarcode } from "@/lib/foods/client";
import type { FoodWithUnits } from "@/lib/foods/types";
import { round } from "@/lib/foods/units";
import { addToGrocery, listOpenGrocery } from "@/lib/grocery/client";
import { listActiveBatches, type Batch } from "@/lib/log/client";
import { useDayBudget } from "@/lib/log/use-day-budget";
import { addPantryItem, listPantry, removePantryItem, todayIso, updatePantryItem, type PantryItem } from "@/lib/pantry/client";
import { byExpiry, daysLeft, expiryLabel, inStock, type Location } from "@/lib/pantry/engine";
import { listRecipes } from "@/lib/recipes/client";
import type { RecipeWithIngredients } from "@/lib/recipes/types";
import { restoreRows } from "@/lib/sync/mutate";
import type { Row } from "@/lib/sync/schema";
import { cn } from "@/lib/utils";

const TABS: { id: Location; label: string; icon: typeof Refrigerator }[] = [
  { id: "fridge", label: "Fridge", icon: Refrigerator },
  { id: "freezer", label: "Freezer", icon: Snowflake },
  { id: "pantry", label: "Pantry", icon: Warehouse },
];

/** Soonest-expiring things you still have: pantry items and cooked batches. */
type Urgent = { key: string; name: string; days: number; location: Location; item?: PantryItem; batch?: Batch };

export default function PantryPage() {
  const { household } = useSession();
  const items = useLiveQuery(listPantry, []) ?? null;
  const batches = useLiveQuery(listActiveBatches, [], [] as Batch[]);
  const recipes = useLiveQuery(listRecipes, [], [] as RecipeWithIngredients[]);
  const groceryCount = useLiveQuery(async () => (await listOpenGrocery()).length, [], 0);
  const budget = useDayBudget();
  const today = todayIso();

  const [tab, setTab] = useState<Location>("fridge");
  const [picking, setPicking] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [photo, setPhoto] = useState(false);
  const [scanBusy, setScanBusy] = useState(false);
  const [sheet, setSheet] = useState<{ kind: "add"; food: FoodWithUnits } | { kind: "edit"; item: PantryItem } | null>(null);
  const [matching, setMatching] = useState(false);
  const [cook, setCook] = useState<{ recipe: RecipeWithIngredients; factor: number } | null>(null);
  const { flash, node: toastNode } = useToast();

  const urgent = useMemo<Urgent[]>(() => {
    const out: Urgent[] = [];
    for (const i of items ?? []) {
      const d = daysLeft(i.expires_on, today);
      if (d != null && d <= 3 && inStock(i)) out.push({ key: i.id, name: i.name, days: d, location: i.location, item: i });
    }
    for (const b of batches) {
      const d = daysLeft(b.expires_on, today);
      if (d != null && d <= 3) out.push({ key: b.id, name: b.name, days: d, location: b.location, batch: b });
    }
    return out.sort((a, b) => a.days - b.days);
  }, [items, batches, today]);

  const inTab = useMemo(() => {
    const list = (items ?? []).filter((i) => i.location === tab).sort(byExpiry);
    const groups = new Map<string, PantryItem[]>();
    for (const i of list) {
      const cat = i.food?.category ?? "Other";
      groups.set(cat, [...(groups.get(cat) ?? []), i]);
    }
    return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [items, tab]);
  const tabBatches = batches.filter((b) => b.location === tab);
  const count = (l: Location) => (items ?? []).filter((i) => i.location === l).length + batches.filter((b) => b.location === l).length;

  const handleDetected = useCallback(
    async (code: string) => {
      setScanBusy(true);
      try {
        const local = await getFoodByBarcode(code);
        const food = local ?? (await api<{ food: FoodWithUnits | null }>(`/api/foods/barcode?code=${code}`)).food;
        setScanning(false);
        if (!food) {
          flash(`No food has barcode ${code} yet. Add it from the label on Foods first.`);
          return;
        }
        if (!local) await cacheFood(food);
        setSheet({ kind: "add", food });
      } catch (e) {
        setScanning(false);
        flash(e instanceof Error ? e.message : "Lookup failed");
      } finally {
        setScanBusy(false);
      }
    },
    [flash],
  );

  async function addToList(i: PantryItem) {
    if (!household) return;
    await addToGrocery(household.id, [{ name: i.name, food_id: i.food_id }], "out_of_stock");
    flash(`${i.name.split(",")[0]} added to the grocery list`);
  }

  async function setStatus(i: PantryItem, status: PantryItem["status"]) {
    await updatePantryItem(i, { status });
    if (status === "out" && household) {
      await addToGrocery(household.id, [{ name: i.name, food_id: i.food_id }], "out_of_stock");
      flash(`${i.name.split(",")[0]} is out: added to the grocery list`);
    }
  }

  return (
    <>
      <PageHeader
        title="What's at home"
        subtitle={items ? `${items.length} item${items.length === 1 ? "" : "s"}${batches.length ? ` · ${batches.length} leftover batch${batches.length === 1 ? "" : "es"}` : ""}${groceryCount ? ` · ${groceryCount} on the grocery list` : ""}` : "Fridge, freezer & pantry"}
        action={
          <div className="flex gap-2">
            <button className="btn-secondary px-3.5" onClick={() => setPhoto(true)} aria-label="Update from a photo" title="Update from a photo">
              <Camera className="size-5" />
            </button>
            <button className="btn-secondary px-3.5" onClick={() => setScanning(true)} aria-label="Scan to add">
              <ScanBarcode className="size-5" />
            </button>
            <button className="btn-primary px-3.5" onClick={() => setPicking(true)}>
              <Plus className="size-5" /> <span>Add</span>
            </button>
          </div>
        }
      />

      <button className="card mb-4 flex w-full items-center gap-3 p-4 text-left active:scale-[0.99]" onClick={() => setMatching(true)}>
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand/10 text-brand">
          <ChefHat className="size-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">Cook with what I have</span>
          <span className="block text-xs text-muted">Your recipes ranked by what&apos;s in stock{urgent.length ? ", using up what expires first" : ""}</span>
        </span>
      </button>

      {urgent.length > 0 && (
        <section className="mb-4" aria-label="Use it up first">
          <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold">
            <Flame className="size-4 text-red-500" /> Use it up first
          </h2>
          <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 md:mx-0 md:px-0">
            {urgent.map((u) => (
              <button
                key={u.key}
                onClick={() => (u.item ? setSheet({ kind: "edit", item: u.item }) : setTab(u.location))}
                className={cn("shrink-0 rounded-2xl border px-3 py-2 text-left text-sm", u.days < 0 ? "border-red-500/60 bg-red-500/10" : u.days <= 1 ? "border-amber-500/60 bg-amber-500/10" : "border-border bg-surface")}
              >
                <span className="block max-w-40 truncate font-medium">{u.name.split(",")[0]}</span>
                <span className={cn("block text-[11px]", u.days <= 1 ? "font-semibold text-red-600 dark:text-red-400" : "text-muted")}>
                  {u.batch ? "leftovers · " : ""}
                  {expiryLabel(u.days)}
                </span>
              </button>
            ))}
          </div>
        </section>
      )}

      <div role="tablist" aria-label="Storage" className="mb-3 grid grid-cols-3 gap-1 rounded-2xl bg-foreground/5 p-1">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className={cn("flex min-h-10 items-center justify-center gap-1.5 rounded-xl text-sm font-semibold", tab === id ? "bg-surface text-brand shadow-sm" : "text-muted")}>
            <Icon className="size-4" /> {label}
            {count(id) > 0 && <span className="text-xs font-normal text-muted tabular-nums">{count(id)}</span>}
          </button>
        ))}
      </div>

      {items === null ? (
        <SkeletonList rows={4} />
      ) : inTab.length === 0 && tabBatches.length === 0 ? (
        <div className="card flex flex-col items-center gap-2 p-8 text-center">
          <Refrigerator className="size-9 text-brand" />
          <p className="font-semibold">Nothing in the {tab} yet</p>
          <p className="max-w-xs text-sm text-muted">Add what you buy with amounts; expiry is estimated for you, and cooking a recipe takes the grams off.</p>
          <button className="btn-primary mt-1" onClick={() => setPicking(true)}>
            <Plus className="size-4" /> Add food
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {tabBatches.length > 0 && (
            <section>
              <h3 className="mb-1.5 flex items-center gap-1.5 px-1 text-xs font-semibold uppercase tracking-wide text-muted">
                <Soup className="size-3.5" /> Leftovers
              </h3>
              <ul className="card divide-y divide-border overflow-hidden">
                {tabBatches.map((b) => {
                  const d = daysLeft(b.expires_on, today);
                  return (
                    <li key={b.id} className="flex items-center gap-3 px-4 py-3">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{b.name}</p>
                        <p className="text-xs text-muted tabular-nums">{b.cooked_yield_g ? `${round(b.remaining_g ?? 0)} g of ${round(b.cooked_yield_g)} g` : `${round(b.remaining_servings ?? 0, 1)} servings`} left</p>
                      </div>
                      <ExpiryBadge days={d} />
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
          {inTab.map(([cat, list]) => (
            <section key={cat}>
              <h3 className="mb-1.5 px-1 text-xs font-semibold uppercase tracking-wide text-muted">{cat}</h3>
              <ul className="card divide-y divide-border overflow-hidden">
                {list.map((i) => {
                  const d = daysLeft(i.expires_on, today);
                  const empty = !inStock(i) || i.status === "low";
                  return (
                    <li key={i.id} className="flex items-center gap-2 pr-2">
                      <button className="flex min-w-0 flex-1 items-center gap-3 py-3 pl-4 text-left active:bg-foreground/5" onClick={() => setSheet({ kind: "edit", item: i })}>
                        <div className="min-w-0 flex-1">
                          <p className={cn("truncate text-sm font-medium", !inStock(i) && "text-muted line-through")}>{i.name}</p>
                          {i.qty_g != null && (
                            <p className={cn("text-xs tabular-nums", i.qty_g <= 0.5 ? "font-semibold text-amber-600" : "text-muted")}>
                              {i.qty_g <= 0.5 ? "Ran out" : qtyLabel(i.qty_g, i.food)}
                              {i.opened_on ? " · opened" : ""}
                            </p>
                          )}
                        </div>
                        {i.qty_g != null && <ExpiryBadge days={inStock(i) ? d : null} />}
                      </button>
                      {i.qty_g == null && (
                        <div className="flex gap-1" role="radiogroup" aria-label={`${i.name} stock`}>
                          {STATUSES.map((s) => (
                            <button key={s.id} role="radio" aria-checked={i.status === s.id} onClick={() => setStatus(i, s.id)} className={cn("rounded-lg border px-2 py-1 text-xs font-semibold", i.status === s.id ? s.tone : "border-transparent text-muted")}>
                              {s.label}
                            </button>
                          ))}
                        </div>
                      )}
                      {empty && (
                        <button className="flex size-9 shrink-0 items-center justify-center rounded-lg text-brand hover:bg-brand/10" aria-label={`Add ${i.name} to grocery list`} title="Add to grocery list" onClick={() => addToList(i)}>
                          <ListPlus className="size-4" />
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      )}

      <FoodPicker
        open={picking}
        onClose={() => setPicking(false)}
        onPick={(food) => {
          setPicking(false);
          setSheet({ kind: "add", food });
        }}
      />
      <BarcodeScanner open={scanning} onClose={() => setScanning(false)} onDetected={handleDetected} busy={scanBusy} />
      <PantryItemSheet
        mode={sheet}
        onClose={() => setSheet(null)}
        onAdd={async (food, v) => {
          if (!household) return;
          await addPantryItem(household.id, food, v);
          setSheet(null);
          setTab(v.location);
          flash(`${food.name.split(",")[0]} added`);
        }}
        onSave={async (item, patch) => {
          await updatePantryItem(item, patch);
          setSheet(null);
          flash("Saved");
        }}
        onDelete={async (item) => {
          await removePantryItem(item.id);
          setSheet(null);
          const { food: _f, ...row } = item;
          void _f;
          flash(`Removed ${item.name.split(",")[0]}`, () => restoreRows("pantry_items", [row as unknown as Row]));
        }}
      />
      {household && (
        <FridgePhotoSheet
          open={photo}
          onClose={() => setPhoto(false)}
          householdId={household.id}
          items={items ?? []}
          initialPlace={tab}
          onDone={(msg, undo) => {
            setPhoto(false);
            flash(msg, undo);
          }}
        />
      )}
      <CookWithSheet
        open={matching}
        onClose={() => setMatching(false)}
        recipes={recipes}
        pantry={items ?? []}
        left={budget?.left ?? null}
        today={today}
        onCook={(recipe, factor) => {
          setMatching(false);
          setCook({ recipe, factor });
        }}
        onAddMissing={async (m) => {
          if (!household) return;
          const n = await addToGrocery(
            household.id,
            m.missing.map((x) => ({ name: x.name, food_id: x.food_id, qty_g: x.needG > x.haveG ? x.needG - x.haveG : null })),
            "manual",
          );
          flash(n ? `Added ${n} item${n === 1 ? "" : "s"} to the grocery list` : "Already on the grocery list");
        }}
      />
      <CookSheet
        recipe={cook?.recipe ?? null}
        factor={cook?.factor ?? 1}
        onClose={() => setCook(null)}
        onDone={(b, kcal) => {
          setCook(null);
          flash(kcal != null ? `Batch saved · logged ${Math.round(kcal)} kcal` : `Batch saved in the ${b.location}`);
        }}
      />
      {toastNode}
    </>
  );
}

function ExpiryBadge({ days }: { days: number | null }) {
  const label = expiryLabel(days);
  if (!label) return null;
  return (
    <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium tabular-nums", days! < 0 ? "bg-red-500/15 text-red-700 dark:text-red-300" : days! <= 2 ? "bg-amber-500/15 text-amber-700 dark:text-amber-300" : "text-muted")}>
      {label}
    </span>
  );
}
