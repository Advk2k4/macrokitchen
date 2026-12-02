"use client";

import { useRef, useState } from "react";
import { Camera, ImageIcon, Loader2, Trash2, X } from "lucide-react";
import { Sheet } from "@/components/sheet";
import { AmountInput, defaultAmount, gramsOf } from "@/components/foods/amount-input";
import { round } from "@/lib/foods/units";
import { GROCERY_CATEGORIES, qtyText } from "@/lib/grocery/engine";
import type { GroceryWithFood, Store } from "@/lib/grocery/client";
import type { Photo } from "@/lib/recipes/types";

/** Edit an item: amount, store, aisle, note, restock, and reference photos ("this exact brand"). */
export function GroceryItemSheet({
  item,
  stores,
  photos,
  urls,
  onClose,
  onSave,
  onDelete,
  onUpload,
  onDeletePhoto,
  onView,
}: {
  item: GroceryWithFood | null;
  stores: Store[];
  photos: Photo[];
  urls: Record<string, string>;
  onClose: () => void;
  onSave: (item: GroceryWithFood, patch: Partial<GroceryWithFood>) => Promise<void>;
  onDelete: (item: GroceryWithFood) => Promise<void>;
  onUpload: (item: GroceryWithFood, file: File) => Promise<void>;
  onDeletePhoto: (p: Photo) => Promise<void>;
  onView: (p: Photo) => void;
}) {
  return (
    <Sheet open={!!item} onClose={onClose} title={item?.name ?? ""}>
      {item && <Body key={item.id} item={item} stores={stores} photos={photos} urls={urls} onSave={onSave} onDelete={onDelete} onUpload={onUpload} onDeletePhoto={onDeletePhoto} onView={onView} />}
    </Sheet>
  );
}

function Body({
  item,
  stores,
  photos,
  urls,
  onSave,
  onDelete,
  onUpload,
  onDeletePhoto,
  onView,
}: {
  item: GroceryWithFood;
  stores: Store[];
  photos: Photo[];
  urls: Record<string, string>;
  onSave: (item: GroceryWithFood, patch: Partial<GroceryWithFood>) => Promise<void>;
  onDelete: (item: GroceryWithFood) => Promise<void>;
  onUpload: (item: GroceryWithFood, file: File) => Promise<void>;
  onDeletePhoto: (p: Photo) => Promise<void>;
  onView: (p: Photo) => void;
}) {
  const food = item.food;
  const start = food
    ? item.display_qty && item.display_unit
      ? { qty: String(item.display_qty), unit: item.display_unit }
      : item.qty_g
        ? defaultAmount(food, item.qty_g, null)
        : { qty: "", unit: food.food_units?.find((u) => u.is_purchase_unit)?.unit ?? "g" }
    : { qty: item.qty_g ? String(item.qty_g) : "", unit: "g" };
  const [name, setName] = useState(item.name);
  const [qty, setQty] = useState(start.qty);
  const [unit, setUnit] = useState(start.unit);
  const [store, setStore] = useState(storeValue(item.store, stores));
  const [category, setCategory] = useState(item.category || "Other");
  const [note, setNote] = useState(item.note ?? "");
  const [restock, setRestock] = useState(item.restock_on_check);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const grams = food ? gramsOf(food, qty, unit) : parseFloat(qty) || 0;
  const purchase = food?.food_units?.find((u) => u.unit === unit && u.is_purchase_unit);

  async function save() {
    setBusy("save");
    try {
      await onSave(item, {
        name: food ? item.name : name.trim() || item.name,
        qty_g: grams > 0 ? round(grams, 1) : null,
        display_qty: purchase && grams > 0 ? parseFloat(qty) : null,
        display_unit: purchase && grams > 0 ? unit : null,
        store,
        category,
        note: note.trim() || null,
        restock_on_check: restock,
      });
    } finally {
      setBusy(null);
    }
  }

  async function upload(files: FileList | null) {
    if (!files?.length) return;
    setBusy("photo");
    setError(null);
    try {
      for (const f of Array.from(files).slice(0, 3)) await onUpload(item, f);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Upload failed (photos need a connection)");
    } finally {
      setBusy(null);
      if (input.current) input.current.value = "";
    }
  }

  return (
    <div className="space-y-5">
      {!food && (
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-muted">Item</span>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
      )}

      <div>
        <p className="mb-2 text-xs font-medium text-muted">How much {item.qty_g ? `(now ${qtyText(item)})` : "(optional)"}</p>
        {food ? (
          <AmountInput food={food} qty={qty} unit={unit} onQty={setQty} onUnit={setUnit} />
        ) : (
          <div className="flex items-center gap-2">
            <input aria-label="Grams" className="input w-28 text-center tabular-nums" inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value.replace(/[^\d.]/g, ""))} />
            <span className="text-sm text-muted">g</span>
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3">
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-muted">Store</span>
          <select className="input" value={store} onChange={(e) => setStore(e.target.value)}>
            {stores.map((s) => (
              <option key={s.id} value={s.kind === "custom" ? s.id : s.kind}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-muted">Aisle</span>
          <select className="input" value={category} onChange={(e) => setCategory(e.target.value)}>
            {GROCERY_CATEGORIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
      </div>

      <label className="block">
        <span className="mb-1 block text-xs font-medium text-muted">Note</span>
        <input className="input" placeholder="e.g. the red MDH box, not the green one" value={note} onChange={(e) => setNote(e.target.value)} />
      </label>

      <section>
        <p className="mb-2 text-xs font-medium text-muted">Reference photos {food && <span className="font-normal">(kept with the food, so they show up next time too)</span>}</p>
        <div className="flex gap-2 overflow-x-auto pb-1">
          {photos.map((p) => {
            const src = urls[p.thumb_path ?? p.storage_path];
            return (
              <div key={p.id} className="relative size-20 shrink-0">
                <button className="size-full overflow-hidden rounded-xl bg-foreground/5" onClick={() => onView(p)} aria-label="View photo">
                  {src ? (
                    // eslint-disable-next-line @next/next/no-img-element -- signed Supabase URL
                    <img src={src} alt="" className="size-full object-cover" loading="lazy" />
                  ) : (
                    <ImageIcon className="m-auto size-5 text-muted" />
                  )}
                </button>
                <button className="absolute -right-1.5 -top-1.5 flex size-6 items-center justify-center rounded-full bg-foreground text-background" aria-label="Remove photo" onClick={() => onDeletePhoto(p)}>
                  <X className="size-3.5" />
                </button>
              </div>
            );
          })}
          <button onClick={() => input.current?.click()} disabled={busy === "photo"} className="flex size-20 shrink-0 flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-border text-[11px] text-muted">
            {busy === "photo" ? <Loader2 className="size-5 animate-spin" /> : <Camera className="size-5" />}
            {busy === "photo" ? "Uploading" : "Add photo"}
          </button>
          <input ref={input} type="file" accept="image/*" capture="environment" hidden onChange={(e) => upload(e.target.files)} />
        </div>
        {error && <p className="mt-1 text-sm text-red-600">{error}</p>}
      </section>

      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-0.5 size-4 accent-[var(--color-brand)]" checked={restock && !!food} disabled={!food} onChange={(e) => setRestock(e.target.checked)} />
        <span>
          Add to the pantry when checked off
          {!food && <span className="block text-xs text-muted">Only for items linked to a food</span>}
        </span>
      </label>

      <div className="flex gap-2">
        <button className="btn-secondary px-3 text-red-600" aria-label="Remove from list" onClick={() => onDelete(item)}>
          <Trash2 className="size-4" />
        </button>
        <button className="btn-primary flex-1" disabled={busy === "save"} onClick={save}>
          {busy === "save" && <Loader2 className="size-4 animate-spin" />} Save
        </button>
      </div>
    </div>
  );
}

/** Items store the default kind ("indian"/"regular") or a custom store id; the select uses the same values. */
function storeValue(v: string, stores: Store[]) {
  const s = stores.find((x) => x.id === v) ?? stores.find((x) => x.kind === v);
  return s ? (s.kind === "custom" ? s.id : s.kind) : v;
}
