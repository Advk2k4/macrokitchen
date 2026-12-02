"use client";

import { useState } from "react";
import { Loader2, Trash2 } from "lucide-react";
import { Sheet } from "@/components/sheet";
import { MacroGrid } from "@/components/foods/macro-line";
import type { FoodLog } from "@/lib/log/client";
import { roundSnap, scaleSnap, SLOTS, type MealSlot } from "@/lib/log/engine";
import { round } from "@/lib/foods/units";

/** Edit one log entry: change the amount (macros scale from the snapshot), move meal, or delete. */
export function LogEntrySheet({
  entry,
  onClose,
  onSave,
  onDelete,
}: {
  entry: FoodLog | null;
  onClose: () => void;
  onSave: (e: FoodLog, patch: Partial<FoodLog>) => Promise<void>;
  onDelete: (e: FoodLog) => Promise<void>;
}) {
  return (
    <Sheet open={!!entry} onClose={onClose} title={entry?.name ?? "Entry"}>
      {entry && <Body key={entry.id} entry={entry} onSave={onSave} onDelete={onDelete} />}
    </Sheet>
  );
}

function Body({ entry, onSave, onDelete }: { entry: FoodLog; onSave: (e: FoodLog, patch: Partial<FoodLog>) => Promise<void>; onDelete: (e: FoodLog) => Promise<void> }) {
  const byServings = entry.grams == null && entry.servings != null;
  const base = byServings ? entry.servings! : entry.grams;
  const [text, setText] = useState(base == null ? "" : String(round(base, 1)));
  const [slot, setSlot] = useState<MealSlot>(entry.meal_slot);
  const [busy, setBusy] = useState(false);
  const amount = parseFloat(text);
  const scalable = base != null && base > 0;
  const m = scalable && amount > 0 ? scaleSnap(entry, amount / base!) : entry;
  const changed = slot !== entry.meal_slot || (scalable && amount > 0 && Math.abs(amount - base!) > 0.001);

  async function save() {
    setBusy(true);
    try {
      const patch: Partial<FoodLog> = { meal_slot: slot };
      if (scalable && amount > 0 && amount !== base) {
        Object.assign(patch, roundSnap(m), byServings ? { servings: amount } : { grams: amount, display_qty: null, display_unit: null });
      }
      await onSave(entry, patch);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {scalable && (
        <div className="flex items-center gap-2">
          <input aria-label="Amount" inputMode="decimal" className="input w-28 text-center text-lg font-semibold tabular-nums" value={text} onChange={(e) => setText(e.target.value.replace(/[^\d.]/g, ""))} onFocus={(e) => e.target.select()} />
          <span className="text-sm text-muted">
            {byServings ? "servings" : "g"}
            {entry.display_unit && entry.display_qty ? ` (logged as ${round(entry.display_qty, 2)} ${entry.display_unit})` : ""}
          </span>
        </div>
      )}
      <MacroGrid m={m} />
      <select aria-label="Meal" className="input h-11 text-sm" value={slot} onChange={(e) => setSlot(e.target.value as MealSlot)}>
        {SLOTS.map((s) => (
          <option key={s.id} value={s.id}>
            {s.label}
          </option>
        ))}
      </select>
      {entry.kind === "batch" && <p className="text-xs text-muted">Changing this updates how much is left in the batch.</p>}
      <div className="grid grid-cols-2 gap-2">
        <button className="btn-secondary text-red-600" disabled={busy} onClick={() => onDelete(entry)}>
          <Trash2 className="size-4" /> Delete
        </button>
        <button className="btn-primary" disabled={busy || !changed} onClick={save}>
          {busy && <Loader2 className="size-4 animate-spin" />} Save
        </button>
      </div>
    </div>
  );
}
