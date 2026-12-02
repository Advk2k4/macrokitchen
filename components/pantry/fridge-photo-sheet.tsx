"use client";

import { useRef, useState } from "react";
import { Camera, Check, Loader2, Refrigerator, Search, Snowflake, Warehouse } from "lucide-react";
import { Sheet } from "@/components/sheet";
import { FoodPicker } from "@/components/recipes/food-picker";
import { api } from "@/lib/api";
import { cacheFood } from "@/lib/foods/client";
import type { FoodWithUnits } from "@/lib/foods/types";
import type { FridgeItem } from "@/lib/import/types";
import { addPantryItem, removePantryItem, todayIso, updatePantryItem, type PantryItem } from "@/lib/pantry/client";
import type { Location } from "@/lib/pantry/engine";
import { aiImage } from "@/lib/photos/compress";
import { cn } from "@/lib/utils";

const PLACES: { id: Location; label: string; icon: typeof Refrigerator }[] = [
  { id: "fridge", label: "Fridge", icon: Refrigerator },
  { id: "freezer", label: "Freezer", icon: Snowflake },
  { id: "pantry", label: "Pantry", icon: Warehouse },
];

interface Row {
  key: string;
  name: string;
  food: FoodWithUnits | null;
  on: boolean;
  qty: string;
  status: "have" | "low";
  location: Location;
}

/**
 * Photo of the fridge (or freezer / pantry shelf) → a checklist of what the AI saw, matched to your foods.
 * Nothing changes until you confirm; items you already have are updated rather than duplicated.
 */
export function FridgePhotoSheet({ open, onClose, householdId, items, onDone, initialPlace }: { open: boolean; onClose: () => void; householdId: string; items: PantryItem[]; onDone: (msg: string, undo: () => Promise<void>) => void; initialPlace: Location }) {
  return (
    <Sheet open={open} onClose={onClose} title="Update from a photo" size="lg">
      {open && <Body key={initialPlace} householdId={householdId} items={items} onDone={onDone} initialPlace={initialPlace} />}
    </Sheet>
  );
}

function Body({ householdId, items, onDone, initialPlace }: { householdId: string; items: PantryItem[]; onDone: (msg: string, undo: () => Promise<void>) => void; initialPlace: Location }) {
  const input = useRef<HTMLInputElement>(null);
  const [place, setPlace] = useState<Location>(initialPlace);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [busy, setBusy] = useState<"read" | "save" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [via, setVia] = useState<string | null>(null);
  const [picking, setPicking] = useState<string | null>(null);

  const existing = (r: Row) => (r.food ? items.find((i) => i.food_id === r.food!.id && i.location === r.location) : undefined);
  const patch = (key: string, p: Partial<Row>) => setRows((rs) => rs?.map((r) => (r.key === key ? { ...r, ...p } : r)) ?? null);

  async function read(file: File) {
    setBusy("read");
    setError(null);
    try {
      const image = await aiImage(file, 1280);
      const res = await api<{ items: FridgeItem[]; provider: string }>("/api/ai/vision", { method: "POST", body: JSON.stringify({ kind: "fridge", image, where: place }) });
      setVia(res.provider);
      setRows(
        res.items.map((it, i) => ({
          key: `${i}-${it.name}`,
          name: it.name,
          food: it.food,
          on: !!it.food,
          qty: it.qty_g != null ? String(it.qty_g) : "",
          status: it.status === "low" ? "low" : "have",
          location: it.location ?? place,
        })),
      );
      if (!res.items.length) setError("Couldn't spot any food in that photo. Try one with better light, door open.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't read that photo");
    } finally {
      setBusy(null);
    }
  }

  async function save() {
    if (!rows) return;
    setBusy("save");
    const added: string[] = [];
    const reverted: { item: PantryItem; before: Pick<PantryItem, "qty_g" | "status"> }[] = [];
    try {
      for (const r of rows.filter((x) => x.on && x.food)) {
        const food = r.food!;
        const grams = r.qty.trim() ? Math.max(0, Number(r.qty)) : null;
        const exact = food.pantry_mode !== "status";
        const have = existing(r);
        if (have) {
          reverted.push({ item: have, before: { qty_g: have.qty_g, status: have.status } });
          await updatePantryItem(have, exact ? { qty_g: grams ?? have.qty_g } : { status: r.status });
        } else {
          await cacheFood(food);
          const item = await addPantryItem(householdId, food, { location: r.location, qty_g: exact ? grams : null, status: exact ? null : r.status, purchased_on: todayIso() });
          added.push(item.id);
        }
      }
      const n = added.length + reverted.length;
      onDone(n ? `Pantry: ${[added.length && `${added.length} added`, reverted.length && `${reverted.length} updated`].filter(Boolean).join(", ")}` : "Nothing changed", async () => {
        for (const id of added) await removePantryItem(id);
        for (const { item, before } of reverted) await updatePantryItem({ ...item }, before);
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't update the pantry");
      setBusy(null);
    }
  }

  const chosen = rows?.filter((r) => r.on && r.food).length ?? 0;

  return (
    <div className="space-y-4 pb-2">
      {!rows && (
        <>
          <p className="text-sm text-muted">Take a photo with the door open. The AI lists what it sees with rough amounts; you check it before anything changes.</p>
          <div role="radiogroup" aria-label="Where" className="grid grid-cols-3 gap-1 rounded-2xl bg-foreground/5 p-1 text-sm font-semibold">
            {PLACES.map(({ id, label, icon: Icon }) => (
              <button key={id} role="radio" aria-checked={place === id} onClick={() => setPlace(id)} className={cn("flex min-h-11 items-center justify-center gap-1.5 rounded-xl", place === id ? "bg-surface text-brand shadow-sm" : "text-muted")}>
                <Icon className="size-4" /> {label}
              </button>
            ))}
          </div>
          <button className="btn-primary w-full" disabled={!!busy} onClick={() => input.current?.click()}>
            {busy === "read" ? <Loader2 className="size-5 animate-spin" /> : <Camera className="size-5" />}
            {busy === "read" ? `Looking in your ${place}…` : "Take or choose a photo"}
          </button>
          <input
            ref={input}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) void read(f);
            }}
          />
        </>
      )}

      {rows && rows.length > 0 && (
        <>
          <p className="text-sm text-muted">
            Untick anything that&apos;s wrong and fix the amounts. Weights are guesses from pack sizes.
            {via && <span className="block text-xs">via {via}</span>}
          </p>
          <ul className="divide-y divide-border rounded-2xl border border-border">
            {rows.map((r) => {
              const have = existing(r);
              const exact = r.food?.pantry_mode !== "status";
              return (
                <li key={r.key} className={cn("space-y-2 p-3", !r.on && "opacity-60")}>
                  <div className="flex items-start gap-3">
                    <button
                      role="checkbox"
                      aria-checked={r.on}
                      aria-label={`Include ${r.name}`}
                      disabled={!r.food}
                      onClick={() => patch(r.key, { on: !r.on })}
                      className={cn("mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md border-2", r.on ? "border-brand bg-brand text-white" : "border-border")}
                    >
                      {r.on && <Check className="size-4" strokeWidth={3} />}
                    </button>
                    <div className="min-w-0 flex-1">
                      <p className="font-medium leading-tight">{r.food ? r.food.name : r.name}</p>
                      {r.food && r.food.name.toLowerCase() !== r.name.toLowerCase() && <p className="text-xs text-muted">saw &ldquo;{r.name}&rdquo;</p>}
                      {!r.food && (
                        <button className="mt-1 flex items-center gap-1 text-xs font-semibold text-brand" onClick={() => setPicking(r.key)}>
                          <Search className="size-3.5" /> Not in your foods: pick one
                        </button>
                      )}
                      {have && r.on && <p className="text-xs text-muted">Already in your {r.location}{have.qty_g != null ? ` (${Math.round(have.qty_g)} g)` : ""}: will update it</p>}
                    </div>
                  </div>
                  {r.food && r.on && (
                    <div className="flex gap-2 pl-9">
                      {exact ? (
                        <label className="relative flex-1">
                          <input className="input py-2 pr-8 text-sm" inputMode="decimal" value={r.qty} placeholder="grams?" aria-label={`Grams of ${r.name}`} onChange={(e) => patch(r.key, { qty: e.target.value })} />
                          <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted">g</span>
                        </label>
                      ) : (
                        <select className="input flex-1 py-2 text-sm" value={r.status} aria-label={`Status of ${r.name}`} onChange={(e) => patch(r.key, { status: e.target.value as Row["status"] })}>
                          <option value="have">Have</option>
                          <option value="low">Low</option>
                        </select>
                      )}
                      <select className="input w-28 py-2 text-sm" value={r.location} aria-label={`Where ${r.name} goes`} onChange={(e) => patch(r.key, { location: e.target.value as Location })}>
                        {PLACES.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          <div className="grid grid-cols-[auto_1fr] gap-2">
            <button className="btn-secondary" disabled={!!busy} onClick={() => (setRows(null), setError(null))}>
              Retake
            </button>
            <button className="btn-primary" disabled={!!busy || !chosen} onClick={save}>
              {busy === "save" && <Loader2 className="size-4 animate-spin" />} Update {chosen} item{chosen === 1 ? "" : "s"}
            </button>
          </div>
        </>
      )}

      {error && <p className="rounded-xl bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-300">{error}</p>}

      <FoodPicker
        open={!!picking}
        onClose={() => setPicking(null)}
        initialQuery={rows?.find((r) => r.key === picking)?.name ?? ""}
        onPick={(food) => {
          if (picking) patch(picking, { food, on: true });
          setPicking(null);
        }}
      />
    </div>
  );
}
