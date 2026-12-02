"use client";

import { useState } from "react";
import { ChevronLeft, Database, Layers, Loader2, Plus, Search, Soup, Star, Trash2, X, Zap } from "lucide-react";
import { Sheet } from "@/components/sheet";
import { FoodRow, UsdaBadge } from "@/components/foods/food-row";
import { MacroGrid, MacroLine } from "@/components/foods/macro-line";
import { SourceBadge } from "@/components/foods/source-badge";
import { AmountInput, defaultAmount, gramsOf } from "@/components/foods/amount-input";
import { importCandidate, useFoodSearch } from "@/lib/foods/use-food-search";
import type { FoodCandidate, FoodWithUnits } from "@/lib/foods/types";
import type { Staple } from "@/lib/foods/client";
import { macrosFor, round } from "@/lib/foods/units";
import type { Batch, Combo, NewLog } from "@/lib/log/client";
import { batchPortionByGrams, batchPortionByServings, isWeighed, roundSnap, SLOTS, sumSnaps, type MealSlot } from "@/lib/log/engine";
import { cn } from "@/lib/utils";
import { isoDate } from "@/lib/dates";

type Tab = "foods" | "batches" | "combos" | "quick";

export interface AddLogProps {
  open: boolean;
  slot: MealSlot;
  date: string;
  /** open straight on this batch's portion step */
  initialBatch?: Batch | null;
  staples: Staple[];
  recentFoods: FoodWithUnits[];
  batches: Batch[];
  combos: Combo[];
  onClose: () => void;
  onLog: (rows: NewLog[], label: string) => Promise<void>;
  onDeleteCombo: (c: Combo) => Promise<void>;
}

export function AddLogSheet(props: AddLogProps) {
  return (
    <Sheet open={props.open} onClose={props.onClose} title="Add to log">
      {props.open && <Body key={props.slot + props.date + (props.initialBatch?.id ?? "")} {...props} />}
    </Sheet>
  );
}

function Body({ slot: initialSlot, date, initialBatch, staples, recentFoods, batches, combos, onLog, onDeleteCombo }: AddLogProps) {
  const [slot, setSlot] = useState<MealSlot>(initialSlot);
  const [tab, setTab] = useState<Tab>("foods");
  const [food, setFood] = useState<{ food: FoodWithUnits; grams?: number; unit?: string | null } | null>(null);
  const [batch, setBatch] = useState<Batch | null>(initialBatch ?? null);
  const [busy, setBusy] = useState(false);

  const log = async (rows: NewLog[], label: string) => {
    setBusy(true);
    try {
      await onLog(rows, label);
    } finally {
      setBusy(false);
    }
  };

  const tabs: { id: Tab; label: string; icon: typeof Search; count?: number }[] = [
    { id: "foods", label: "Foods", icon: Search },
    { id: "batches", label: "Leftovers", icon: Soup, count: batches.length },
    { id: "combos", label: "Combos", icon: Layers, count: combos.length },
    { id: "quick", label: "Quick", icon: Zap },
  ];

  return (
    <div className="space-y-4">
      <select aria-label="Meal" className="input h-11 text-sm font-semibold" value={slot} onChange={(e) => setSlot(e.target.value as MealSlot)}>
        {SLOTS.map((s) => (
          <option key={s.id} value={s.id}>
            {s.label}
          </option>
        ))}
      </select>

      {food ? (
        <FoodAmount
          key={food.food.id}
          food={food.food}
          initialGrams={food.grams}
          initialUnit={food.unit}
          busy={busy}
          onBack={() => setFood(null)}
          onLog={(row) => log([{ ...row, log_date: date, meal_slot: slot }], row.name)}
        />
      ) : batch ? (
        <BatchPortion batch={batch} busy={busy} onBack={() => setBatch(null)} onLog={(row) => log([{ ...row, log_date: date, meal_slot: slot }], row.name)} />
      ) : (
        <>
          <div className="grid grid-cols-4 gap-1 rounded-xl bg-foreground/[0.04] p-1 text-xs" role="tablist">
            {tabs.map((t) => (
              <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)} className={cn("flex flex-col items-center gap-0.5 rounded-lg py-2 font-medium", tab === t.id ? "bg-surface shadow-sm" : "text-muted")}>
                <t.icon className="size-4" />
                <span>
                  {t.label}
                  {t.count ? <span className="ml-0.5 text-muted">{t.count}</span> : null}
                </span>
              </button>
            ))}
          </div>

          {tab === "foods" && <FoodsTab staples={staples} recentFoods={recentFoods} onPick={(f, grams, unit) => setFood({ food: f, grams, unit })} />}
          {tab === "batches" && <BatchesTab batches={batches} onPick={setBatch} />}
          {tab === "combos" && (
            <CombosTab
              combos={combos}
              busy={busy}
              onDelete={onDeleteCombo}
              onLog={(c) =>
                log(
                  c.combo_items.map((it) => ({
                    ...roundSnap(macrosFor(it.food, it.grams)),
                    log_date: date,
                    meal_slot: slot,
                    kind: "combo" as const,
                    combo_id: c.id,
                    food_id: it.food_id,
                    batch_id: null,
                    name: it.food.name,
                    grams: it.grams,
                  })),
                  c.name,
                )
              }
            />
          )}
          {tab === "quick" && <QuickTab busy={busy} onLog={(row) => log([{ ...row, log_date: date, meal_slot: slot }], row.name)} />}
        </>
      )}
    </div>
  );
}

// ── Foods ────────────────────────────────────────────────────

function FoodsTab({ staples, recentFoods, onPick }: { staples: Staple[]; recentFoods: FoodWithUnits[]; onPick: (f: FoodWithUnits, grams?: number, unit?: string | null) => void }) {
  const [q, setQ] = useState("");
  const [importing, setImporting] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { debounced, saved, usdaFresh, usdaWarning, searching, usdaLoading } = useFoodSearch(q);
  const stapleIds = new Set(staples.map((s) => s.food_id));

  async function pickCandidate(c: FoodCandidate) {
    setImporting(c.source_ref);
    setError(null);
    try {
      onPick(await importCandidate(c));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't load that food");
    } finally {
      setImporting(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="relative">
        <Search className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-muted" />
        <input type="text" inputMode="search" autoComplete="off" className="input pl-11 pr-10" placeholder="Search foods" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search foods" />
        {q && (
          <button className="absolute right-2 top-1/2 flex size-9 -translate-y-1/2 items-center justify-center text-muted" onClick={() => setQ("")} aria-label="Clear search">
            <X className="size-4" />
          </button>
        )}
      </div>
      {error && <p className="rounded-xl bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-300">{error}</p>}

      {debounced.length < 2 ? (
        <>
          {staples.length > 0 && (
            <section>
              <h3 className="mb-2 flex items-center gap-1.5 text-sm font-semibold">
                <Star className="size-4 text-brand" /> My Foods
              </h3>
              <ul className="card divide-y divide-border overflow-hidden">
                {staples.map((s) => (
                  <FoodRow key={s.id} name={s.food.name} brand={null} onClick={() => onPick(s.food, Number(s.default_amount_g), s.default_unit)} badge={null} trailing={<Plus className="size-4 shrink-0 text-brand" />}>
                    <span>{round(Number(s.default_amount_g))} g ·</span> <MacroLine m={macrosFor(s.food, Number(s.default_amount_g))} />
                  </FoodRow>
                ))}
              </ul>
            </section>
          )}
          {recentFoods.filter((f) => !stapleIds.has(f.id)).length > 0 && (
            <section>
              <h3 className="mb-2 text-sm font-semibold">Recent</h3>
              <ul className="card divide-y divide-border overflow-hidden">
                {recentFoods
                  .filter((f) => !stapleIds.has(f.id))
                  .slice(0, 8)
                  .map((f) => (
                    <FoodRow key={f.id} name={f.name} brand={f.brand} onClick={() => onPick(f)} badge={null} trailing={<Plus className="size-4 shrink-0 text-brand" />}>
                      <MacroLine m={macrosFor(f, 100)} /> <span>/100 g</span>
                    </FoodRow>
                  ))}
              </ul>
            </section>
          )}
        </>
      ) : (
        <>
          <section>
            <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold">Saved {searching && <Loader2 className="size-3.5 animate-spin text-muted" />}</h3>
            {!searching && saved.length === 0 ? (
              <p className="text-sm text-muted">Nothing saved matches.</p>
            ) : (
              <ul className="card divide-y divide-border overflow-hidden">
                {saved.map((f) => (
                  <FoodRow key={f.id} name={f.name} brand={f.brand} onClick={() => onPick(f)} badge={<SourceBadge food={f} />} trailing={<Plus className="size-4 shrink-0 text-brand" />}>
                    {f.macro_relevant ? <MacroLine m={macrosFor(f, 100)} /> : <span>0 kcal (spice)</span>}
                  </FoodRow>
                ))}
              </ul>
            )}
          </section>
          <section>
            <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold">
              <Database className="size-4 text-muted" /> USDA {usdaLoading && <Loader2 className="size-3.5 animate-spin text-muted" />}
            </h3>
            {usdaWarning && <p className="mb-2 rounded-xl bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-300">{usdaWarning}</p>}
            {usdaFresh.length > 0 && (
              <ul className="card divide-y divide-border overflow-hidden">
                {usdaFresh.slice(0, 10).map((c) => (
                  <FoodRow key={c.source_ref} name={c.name} brand={c.brand} onClick={() => pickCandidate(c)} loading={importing === c.source_ref} badge={<UsdaBadge verified={c.verified} />} trailing={<Plus className="size-4 shrink-0 text-brand" />}>
                    <MacroLine m={c} />
                  </FoodRow>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}

type RowOut = Omit<NewLog, "log_date" | "meal_slot">;

function FoodAmount({ food, initialGrams, initialUnit, busy, onBack, onLog }: { food: FoodWithUnits; initialGrams?: number; initialUnit?: string | null; busy: boolean; onBack: () => void; onLog: (row: RowOut) => void }) {
  const init = defaultAmount(food, initialGrams, initialUnit);
  const [qty, setQty] = useState(init.qty);
  const [unit, setUnit] = useState(init.unit);
  const grams = gramsOf(food, qty, unit);
  const m = macrosFor(food, grams);
  return (
    <div className="space-y-4">
      <BackHeader title={food.name} onBack={onBack} />
      <AmountInput food={food} qty={qty} unit={unit} onQty={setQty} onUnit={setUnit} autoFocus />
      <MacroGrid m={m} />
      <button
        className="btn-primary w-full"
        disabled={busy || grams <= 0}
        onClick={() =>
          onLog({
            ...roundSnap(m),
            kind: "food",
            food_id: food.id,
            batch_id: null,
            name: food.name,
            grams: round(grams, 1),
            display_qty: unit === "g" ? null : parseFloat(qty),
            display_unit: unit === "g" ? null : unit,
          })
        }
      >
        {busy && <Loader2 className="size-4 animate-spin" />} Log {round(grams)} g
      </button>
    </div>
  );
}

// ── Leftovers (batches) ──────────────────────────────────────

function BatchesTab({ batches, onPick }: { batches: Batch[]; onPick: (b: Batch) => void }) {
  if (!batches.length)
    return <p className="card p-5 text-sm text-muted">No leftovers. Open a recipe and tap <strong>Log a cook</strong> after cooking; weigh the whole pot and you can log any gram amount from it later (and so can Shreeya).</p>;
  return (
    <ul className="card divide-y divide-border overflow-hidden">
      {batches.map((b) => (
        <li key={b.id}>
          <button className="flex min-h-16 w-full items-center gap-3 px-4 py-3 text-left active:bg-foreground/5" onClick={() => onPick(b)}>
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">{b.name}</p>
              <p className="mt-0.5 text-xs text-muted">
                <BatchLeft b={b} /> · {fmtCooked(b.cooked_at)}
              </p>
            </div>
            <Plus className="size-4 shrink-0 text-brand" />
          </button>
        </li>
      ))}
    </ul>
  );
}

export function BatchLeft({ b }: { b: Batch }) {
  const expired = b.expires_on && b.expires_on < isoDate(new Date());
  return (
    <>
      {isWeighed(b) ? `${Math.round(b.remaining_g ?? 0)} g of ${Math.round(b.cooked_yield_g!)} g left` : `${round(b.remaining_servings ?? 0, 1)} of ${round(b.servings ?? 0, 1)} servings left · not weighed`}
      {b.location === "freezer" && " · 🧊"}
      {expired && <span className="text-red-600"> · past use-by</span>}
    </>
  );
}

const fmtCooked = (iso: string) => {
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  return days <= 0 ? "cooked today" : days === 1 ? "cooked yesterday" : `cooked ${days} days ago`;
};

function BatchPortion({ batch, busy, onBack, onLog }: { batch: Batch; busy: boolean; onBack: () => void; onLog: (row: RowOut) => void }) {
  const weighed = isWeighed(batch);
  const left = weighed ? batch.remaining_g ?? 0 : batch.remaining_servings ?? 0;
  const defaultPortion = weighed ? Math.min(left, Math.round((batch.cooked_yield_g ?? 0) / Math.max(batch.servings ?? 1, 1))) : Math.min(left, 1);
  const [text, setText] = useState(String(round(defaultPortion, weighed ? 0 : 2)));
  const amount = parseFloat(text) || 0;
  const m = weighed ? batchPortionByGrams(batch, amount) : batchPortionByServings(batch, amount);
  const over = amount > left + 0.01;
  return (
    <div className="space-y-4">
      <BackHeader title={batch.name} onBack={onBack} />
      <div className="flex items-center gap-2">
        <input aria-label={weighed ? "Grams eaten" : "Servings eaten"} autoFocus inputMode="decimal" className="input w-28 text-center text-lg font-semibold tabular-nums" value={text} onChange={(e) => setText(e.target.value.replace(/[^\d.]/g, ""))} onFocus={(e) => e.target.select()} />
        <span className="text-sm text-muted">{weighed ? "g (weigh your plate)" : "servings"}</span>
      </div>
      <p className="text-xs text-muted">
        <BatchLeft b={batch} />
        {over && <span className="text-amber-700 dark:text-amber-300"> · more than what&apos;s left; fine if the weigh-in was off</span>}
      </p>
      {weighed && (
        <div className="flex flex-wrap gap-2">
          {[150, 200, 250, 300].filter((g) => g <= left + 50).map((g) => (
            <button key={g} className="h-9 rounded-xl border border-border px-3 text-sm" onClick={() => setText(String(g))}>
              {g} g
            </button>
          ))}
          {left > 0 && (
            <button className="h-9 rounded-xl border border-border px-3 text-sm" onClick={() => setText(String(Math.round(left)))}>
              All ({Math.round(left)} g)
            </button>
          )}
        </div>
      )}
      <MacroGrid m={m ?? { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 }} />
      <button
        className="btn-primary w-full"
        disabled={busy || !m}
        onClick={() =>
          m &&
          onLog({
            ...roundSnap(m),
            kind: "batch",
            food_id: null,
            batch_id: batch.id,
            name: batch.name,
            grams: weighed ? amount : null,
            servings: weighed ? null : amount,
          })
        }
      >
        {busy && <Loader2 className="size-4 animate-spin" />} Log {weighed ? `${round(amount)} g` : `${amount} serving${amount === 1 ? "" : "s"}`}
      </button>
    </div>
  );
}

// ── Combos ───────────────────────────────────────────────────

function CombosTab({ combos, busy, onLog, onDelete }: { combos: Combo[]; busy: boolean; onLog: (c: Combo) => void; onDelete: (c: Combo) => Promise<void> }) {
  if (!combos.length)
    return <p className="card p-5 text-sm text-muted">Log a meal you eat often (e.g. Greek yogurt + whey + berries), then use <strong>Save as combo</strong> on that meal. Next time it&apos;s one tap.</p>;
  return (
    <ul className="card divide-y divide-border overflow-hidden">
      {combos.map((c) => {
        const total = sumSnaps(c.combo_items.map((i) => macrosFor(i.food, i.grams)));
        return (
          <li key={c.id} className="flex items-center gap-2 px-4 py-3">
            <button className="min-w-0 flex-1 text-left disabled:opacity-60" disabled={busy} onClick={() => onLog(c)}>
              <p className="truncate font-medium">{c.name}</p>
              <p className="mt-0.5 truncate text-xs text-muted">{c.combo_items.map((i) => `${i.food.name.split(",")[0]} ${round(i.grams)} g`).join(" · ")}</p>
              <p className="mt-0.5 text-xs text-muted">
                <MacroLine m={total} />
              </p>
            </button>
            <button
              className="flex size-9 items-center justify-center rounded-lg text-muted hover:bg-foreground/5"
              aria-label={`Delete ${c.name}`}
              onClick={() => confirm(`Delete combo “${c.name}”?`) && void onDelete(c)}
            >
              <Trash2 className="size-4" />
            </button>
          </li>
        );
      })}
    </ul>
  );
}

// ── Quick add ────────────────────────────────────────────────

function QuickTab({ busy, onLog }: { busy: boolean; onLog: (row: RowOut) => void }) {
  const [name, setName] = useState("");
  const [v, setV] = useState({ kcal: "", protein_g: "", carbs_g: "", fat_g: "" });
  const n = (s: string) => parseFloat(s) || 0;
  const fromMacros = 4 * n(v.protein_g) + 4 * n(v.carbs_g) + 9 * n(v.fat_g);
  const kcal = v.kcal ? n(v.kcal) : fromMacros;
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">For restaurant meals or anything without a recipe. Leave kcal blank to calculate it from the macros.</p>
      <input className="input" placeholder="What was it? (e.g. Chipotle bowl)" value={name} onChange={(e) => setName(e.target.value)} aria-label="Name" />
      <div className="grid grid-cols-4 gap-2">
        {(
          [
            ["kcal", "kcal"],
            ["protein_g", "P (g)"],
            ["carbs_g", "C (g)"],
            ["fat_g", "F (g)"],
          ] as const
        ).map(([k, label]) => (
          <label key={k} className="block">
            <span className="mb-1 block text-center text-[11px] text-muted">{label}</span>
            <input className="input px-1 text-center tabular-nums" inputMode="decimal" placeholder={k === "kcal" && fromMacros ? String(Math.round(fromMacros)) : "0"} value={v[k]} onChange={(e) => setV((p) => ({ ...p, [k]: e.target.value.replace(/[^\d.]/g, "") }))} />
          </label>
        ))}
      </div>
      <button
        className="btn-primary w-full"
        disabled={busy || kcal <= 0}
        onClick={() => onLog({ kind: "quick", food_id: null, batch_id: null, name: name.trim() || "Quick add", grams: null, ...roundSnap({ kcal, protein_g: n(v.protein_g), carbs_g: n(v.carbs_g), fat_g: n(v.fat_g) }) })}
      >
        Log {Math.round(kcal)} kcal
      </button>
    </div>
  );
}

function BackHeader({ title, onBack }: { title: string; onBack: () => void }) {
  return (
    <div className="flex items-center gap-2">
      <button className="-ml-2 flex size-9 items-center justify-center rounded-full text-muted hover:bg-foreground/5" onClick={onBack} aria-label="Back">
        <ChevronLeft className="size-5" />
      </button>
      <p className="min-w-0 flex-1 font-semibold leading-tight">{title}</p>
    </div>
  );
}
