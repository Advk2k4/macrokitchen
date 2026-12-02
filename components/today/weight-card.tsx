"use client";

import { useState } from "react";
import { Check, Loader2, Scale, TrendingDown, TrendingUp } from "lucide-react";
import { round } from "@/lib/foods/units";
import { weeklyAverage, weeklyChange, type WeightPoint } from "@/lib/log/engine";

/** Morning weigh-in for the selected day, 7-day average, weekly change and distance to goal. */
export function WeightCard({ date, points, goalKg, onSave }: { date: string; points: WeightPoint[]; goalKg: number | null; onSave: (kg: number | null) => Promise<void> }) {
  const todays = points.find((p) => p.date === date);
  const [text, setText] = useState(todays ? String(todays.kg) : "");
  const [synced, setSynced] = useState(todays?.kg);
  if (synced !== todays?.kg) {
    setSynced(todays?.kg);
    setText(todays ? String(todays.kg) : "");
  }
  const [busy, setBusy] = useState(false);
  const avg = weeklyAverage(points, date);
  const change = weeklyChange(points, date);
  const latest = avg ?? points.at(-1)?.kg ?? null;
  const toGo = goalKg && latest ? round(latest - goalKg, 1) : null;
  const kg = parseFloat(text);
  const dirty = (text === "" && !!todays) || (kg > 20 && kg < 400 && kg !== todays?.kg);

  async function save() {
    setBusy(true);
    try {
      await onSave(text === "" ? null : round(kg, 2));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card p-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <Scale className="size-4 text-muted" /> Weight
        </h2>
        <div className="flex items-center gap-2">
          <input
            aria-label="Weight in kg"
            inputMode="decimal"
            placeholder="kg"
            className="input h-10 w-24 text-center tabular-nums"
            value={text}
            onChange={(e) => setText(e.target.value.replace(/[^\d.]/g, ""))}
            onKeyDown={(e) => e.key === "Enter" && dirty && save()}
          />
          <button className="btn-primary h-10 min-h-0 w-10 px-0" aria-label="Save weight" disabled={!dirty || busy} onClick={save}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}
          </button>
        </div>
      </div>
      {latest != null && (
        <p className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted tabular-nums">
          {avg != null && (
            <span>
              7-day avg <strong className="text-foreground">{avg} kg</strong>
            </span>
          )}
          {change != null && (
            <span className={change <= 0 ? "flex items-center gap-1 text-emerald-600 dark:text-emerald-400" : "flex items-center gap-1 text-amber-600"}>
              {change <= 0 ? <TrendingDown className="size-3.5" /> : <TrendingUp className="size-3.5" />}
              {change > 0 ? "+" : ""}
              {change} kg/week
            </span>
          )}
          {toGo != null && <span>{toGo > 0 ? `${toGo} kg to ${goalKg} kg` : `Goal ${goalKg} kg reached 🎉`}</span>}
        </p>
      )}
    </section>
  );
}
