"use client";

import { useState } from "react";
import { CalendarClock, Loader2, PackageOpen, Trash2 } from "lucide-react";
import { Sheet } from "@/components/sheet";
import { AmountInput, defaultAmount, gramsOf } from "@/components/foods/amount-input";
import type { FoodWithUnits } from "@/lib/foods/types";
import { round, toGrams } from "@/lib/foods/units";
import { daysLeft, estimateExpiry, expiryLabel, type Location, type StockStatus } from "@/lib/pantry/engine";
import { defaultLocation, todayIso, type NewPantryItem, type PantryItem } from "@/lib/pantry/client";
import { cn } from "@/lib/utils";

export const LOCATIONS: { id: Location; label: string }[] = [
  { id: "fridge", label: "Fridge" },
  { id: "freezer", label: "Freezer" },
  { id: "pantry", label: "Pantry" },
];

export const STATUSES: { id: StockStatus; label: string; tone: string }[] = [
  { id: "have", label: "Have", tone: "border-emerald-600 bg-emerald-600/10 text-emerald-700 dark:text-emerald-300" },
  { id: "low", label: "Low", tone: "border-amber-500 bg-amber-500/10 text-amber-700 dark:text-amber-300" },
  { id: "out", label: "Out", tone: "border-red-500 bg-red-500/10 text-red-700 dark:text-red-300" },
];

/** "6 eggs · 300 g", "1.2 kg", "450 g" */
export function qtyLabel(qty: number | null, food: FoodWithUnits | null): string {
  if (qty == null) return "";
  const own = food?.food_units?.find((u) => !u.is_purchase_unit && !/^(g|ml)$/i.test(u.unit));
  const g = qty >= 1000 ? `${round(qty / 1000, 2)} kg` : `${round(qty)} g`;
  if (own && food && /\b(egg|slice|piece|scoop|bottle|tub|can|bar)\b/i.test(own.unit)) {
    const per = toGrams(1, own.unit, food, food.food_units)?.grams;
    if (per) return `${round(qty / per, 1)} × ${own.unit} · ${g}`;
  }
  return g;
}

type Mode = { kind: "add"; food: FoodWithUnits } | { kind: "edit"; item: PantryItem };

/** Add a food to the pantry, or edit an item: amount or Have/Low/Out, where it lives, dates and expiry. */
export function PantryItemSheet({
  mode,
  onClose,
  onAdd,
  onSave,
  onDelete,
}: {
  mode: Mode | null;
  onClose: () => void;
  onAdd: (food: FoodWithUnits, v: NewPantryItem) => Promise<void>;
  onSave: (item: PantryItem, patch: Partial<PantryItem>) => Promise<void>;
  onDelete: (item: PantryItem) => Promise<void>;
}) {
  const food = mode?.kind === "add" ? mode.food : (mode?.item.food ?? null);
  const title = mode?.kind === "edit" ? mode.item.name : mode ? `Add ${mode.food.name.split(",")[0]}` : "";
  return (
    <Sheet open={!!mode} onClose={onClose} title={title}>
      {mode && <Body key={mode.kind === "add" ? mode.food.id : mode.item.id} mode={mode} food={food} onAdd={onAdd} onSave={onSave} onDelete={onDelete} />}
    </Sheet>
  );
}

function Body({
  mode,
  food,
  onAdd,
  onSave,
  onDelete,
}: {
  mode: Mode;
  food: FoodWithUnits | null;
  onAdd: (food: FoodWithUnits, v: NewPantryItem) => Promise<void>;
  onSave: (item: PantryItem, patch: Partial<PantryItem>) => Promise<void>;
  onDelete: (item: PantryItem) => Promise<void>;
}) {
  const item = mode.kind === "edit" ? mode.item : null;
  const statusMode = item ? item.qty_g == null : food?.pantry_mode === "status";
  const start = food ? (item ? defaultAmount(food, item.qty_g, null) : purchaseDefault(food)) : { qty: String(item?.qty_g ?? ""), unit: "g" };
  const [qty, setQty] = useState(start.qty);
  const [unit, setUnit] = useState(start.unit);
  const [status, setStatus] = useState<StockStatus>(item?.status ?? "have");
  const [location, setLocation] = useState<Location>(item?.location ?? (food ? defaultLocation(food) : "fridge"));
  const [purchased, setPurchased] = useState(item?.purchased_on ?? todayIso());
  const [opened, setOpened] = useState<string | null>(item?.opened_on ?? null);
  const [manualExpiry, setManualExpiry] = useState<string | null>(item?.expiry_source === "manual" ? item.expires_on : null);
  const [busy, setBusy] = useState(false);

  const grams = food ? gramsOf(food, qty, unit) : parseFloat(qty) || 0;
  const auto = estimateExpiry({ location, purchased_on: purchased, opened_on: opened }, food?.shelf_life, food?.category);
  const expiry = manualExpiry ?? auto;
  const left = daysLeft(expiry, todayIso());

  async function save() {
    setBusy(true);
    try {
      if (mode.kind === "add") {
        await onAdd(mode.food, { location, qty_g: statusMode ? null : round(grams, 1), status: statusMode ? status : null, purchased_on: purchased, expires_on: manualExpiry });
      } else {
        await onSave(mode.item, {
          location,
          purchased_on: purchased,
          opened_on: opened,
          ...(statusMode ? { status } : { qty_g: round(grams, 1), status: grams > 0.5 ? null : "low" }),
          ...(manualExpiry ? { expires_on: manualExpiry, expiry_source: "manual" as const } : { expiry_source: "auto" as const }),
        });
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      {statusMode ? (
        <div>
          <p className="mb-2 text-xs font-medium text-muted">How much is left?</p>
          <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Stock">
            {STATUSES.map((s) => (
              <button key={s.id} role="radio" aria-checked={status === s.id} onClick={() => setStatus(s.id)} className={cn("rounded-xl border py-2.5 text-sm font-semibold", status === s.id ? s.tone : "border-border text-muted")}>
                {s.label}
              </button>
            ))}
          </div>
          <p className="mt-1.5 text-xs text-muted">Spices and staples you don&apos;t weigh are tracked as Have / Low / Out.</p>
        </div>
      ) : food ? (
        <div>
          <p className="mb-2 text-xs font-medium text-muted">{item ? "Amount left" : "Amount bought"}</p>
          <AmountInput food={food} qty={qty} unit={unit} onQty={setQty} onUnit={setUnit} autoFocus={!item} />
        </div>
      ) : (
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-muted">Grams left</span>
          <input className="input w-32 tabular-nums" inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value.replace(/[^\d.]/g, ""))} />
        </label>
      )}

      <div className="grid grid-cols-3 gap-1 rounded-xl bg-foreground/[0.04] p-1 text-sm" role="radiogroup" aria-label="Where">
        {LOCATIONS.map((l) => (
          <button key={l.id} role="radio" aria-checked={location === l.id} onClick={() => setLocation(l.id)} className={cn("rounded-lg py-2 font-medium", location === l.id ? "bg-surface shadow-sm" : "text-muted")}>
            {l.label}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-2 gap-3">
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-muted">Bought</span>
          <input type="date" className="input" value={purchased} max={todayIso()} onChange={(e) => e.target.value && setPurchased(e.target.value)} />
        </label>
        <div>
          <span className="mb-1 block text-xs font-medium text-muted">Opened</span>
          {opened ? (
            <div className="flex items-center gap-2">
              <input type="date" className="input min-w-0 flex-1" value={opened} max={todayIso()} onChange={(e) => setOpened(e.target.value || null)} />
            </div>
          ) : (
            <button className="btn-secondary w-full" onClick={() => setOpened(todayIso())}>
              <PackageOpen className="size-4" /> Opened today
            </button>
          )}
        </div>
      </div>

      <div className="rounded-2xl border border-border p-3">
        <div className="flex items-center gap-2 text-sm">
          <CalendarClock className="size-4 text-muted" />
          <span className="flex-1">
            {expiry ? (
              <>
                Use by <strong>{new Date(`${expiry}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric", year: expiry.slice(0, 4) !== todayIso().slice(0, 4) ? "numeric" : undefined })}</strong>
                <span className={cn("ml-1.5 text-xs", left != null && left <= 2 ? "font-semibold text-red-600 dark:text-red-400" : "text-muted")}>{expiryLabel(left)}</span>
              </>
            ) : (
              <span className="text-muted">Keeps well, no date</span>
            )}
          </span>
          <span className="text-[11px] text-muted">{manualExpiry ? "set by you" : "estimated"}</span>
        </div>
        <div className="mt-2 flex items-center gap-2">
          <input type="date" aria-label="Use-by date" className="input h-9 min-w-0 flex-1 text-sm" value={expiry ?? ""} onChange={(e) => setManualExpiry(e.target.value || null)} />
          {manualExpiry && (
            <button className="text-xs font-medium text-brand" onClick={() => setManualExpiry(null)}>
              Use estimate
            </button>
          )}
        </div>
      </div>

      <div className="flex gap-2">
        {item && (
          <button className="btn-secondary px-3 text-red-600" aria-label="Remove from pantry" onClick={() => onDelete(item)}>
            <Trash2 className="size-4" />
          </button>
        )}
        <button className="btn-primary flex-1" disabled={busy || (!statusMode && !(grams > 0) && !item)} onClick={save}>
          {busy && <Loader2 className="size-4 animate-spin" />} {item ? "Save" : "Add to pantry"}
        </button>
      </div>
    </div>
  );
}

/** Start an add at the food's purchase unit (1 dozen eggs, 1 tub) when it has one. */
function purchaseDefault(food: FoodWithUnits) {
  const buy = food.food_units?.find((u) => u.is_purchase_unit);
  return buy ? { qty: "1", unit: buy.unit } : defaultAmount(food);
}
