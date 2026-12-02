"use client";

import { useState } from "react";
import { AlertTriangle, Loader2, Plus, Trash2 } from "lucide-react";
import { Sheet } from "@/components/sheet";
import { CATEGORIES, type FoodWithUnits } from "@/lib/foods/types";
import { guessCategory, guessStore, shelfLifeFor } from "@/lib/foods/categorize";
import { atwaterCheck, perServingToPer100, round } from "@/lib/foods/units";
import type { FoodDraft } from "@/lib/foods/client";
import type { LabelReading } from "@/lib/import/types";
import { LabelPhotoButton } from "./label-photo-button";
import { cn } from "@/lib/utils";

export interface FoodFormSeed {
  /** Existing household food being edited */
  editing?: FoodWithUnits;
  /** Global food being copied into the household */
  copyOf?: FoodWithUnits;
  barcode?: string;
  name?: string;
  note?: string;
  /** values read from a label photo, to check before saving */
  label?: LabelReading;
}

interface Props {
  seed: FoodFormSeed | null;
  onClose: () => void;
  onSave: (draft: FoodDraft, existingId?: string) => Promise<void>;
  onDelete?: (id: string) => Promise<void>;
}

export function FoodForm(props: Props) {
  const title = props.seed?.editing ? "Edit food" : props.seed?.copyOf ? "Edit a copy" : "New food";
  return (
    <Sheet open={!!props.seed} onClose={props.onClose} title={title}>
      {props.seed && <Form key={JSON.stringify([props.seed.editing?.id, props.seed.copyOf?.id, props.seed.barcode])} {...props} seed={props.seed} />}
    </Sheet>
  );
}

type Num = string; // keep raw input text, parse on save
const n = (s: Num) => (s.trim() === "" ? null : Number(s));

function Form({ seed, onClose, onSave, onDelete }: Props & { seed: FoodFormSeed }) {
  const base = seed.editing ?? seed.copyOf;
  const s = (v: number | null | undefined) => (v === null || v === undefined ? "" : String(round(Number(v), 2)));

  const lab = seed.label;
  const [name, setName] = useState(base?.name ?? lab?.name ?? seed.name ?? "");
  const [brand, setBrand] = useState(base?.brand ?? lab?.brand ?? "");
  const [barcode, setBarcode] = useState(base?.barcode ?? seed.barcode ?? "");
  const [category, setCategory] = useState(base?.category ?? "");
  const [store, setStore] = useState(base?.default_store ?? "");
  const [macroRelevant, setMacroRelevant] = useState(base?.macro_relevant ?? true);
  const [mustWeigh, setMustWeigh] = useState(base?.must_weigh ?? false);
  const [pantryMode, setPantryMode] = useState<"exact" | "status">(base?.pantry_mode ?? "exact");
  const [density, setDensity] = useState(s(base?.density_g_per_ml));

  // New foods default to label entry (per serving); existing ones show their per-100 g values
  const vals = base ?? lab;
  const [mode, setMode] = useState<"serving" | "100g">(base ? "100g" : lab?.basis === "100g" ? "100g" : "serving");
  const [serving, setServing] = useState<Num>(s(lab?.serving_g));
  const [kcal, setKcal] = useState<Num>(s(vals?.kcal));
  const [protein, setProtein] = useState<Num>(s(vals?.protein_g));
  const [carbs, setCarbs] = useState<Num>(s(vals?.carbs_g));
  const [fat, setFat] = useState<Num>(s(vals?.fat_g));
  const [fiber, setFiber] = useState<Num>(s(vals?.fiber_g));
  const [sugar, setSugar] = useState<Num>(s(vals?.sugar_g));
  const [sodium, setSodium] = useState<Num>(s(vals?.sodium_mg));
  const [fromLabel, setFromLabel] = useState<LabelReading | null>(lab ?? null);

  /** Fill the form from a label photo (new foods only); the user still checks and saves. */
  function applyLabel(r: LabelReading) {
    if (r.name && !name.trim()) setName(r.name);
    if (r.brand && !brand.trim()) setBrand(r.brand);
    setMode(r.basis === "100g" ? "100g" : "serving");
    setServing(s(r.serving_g));
    setKcal(s(r.kcal));
    setProtein(s(r.protein_g));
    setCarbs(s(r.carbs_g));
    setFat(s(r.fat_g));
    setFiber(s(r.fiber_g));
    setSugar(s(r.sugar_g));
    setSodium(s(r.sodium_mg));
    setFromLabel(r);
    setError(null);
  }
  const [units, setUnits] = useState(
    (base?.food_units ?? []).map((u) => ({ unit: u.unit, grams: String(u.grams), is_purchase_unit: u.is_purchase_unit })),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const values = {
    kcal: n(kcal) ?? 0,
    protein_g: n(protein) ?? 0,
    carbs_g: n(carbs) ?? 0,
    fat_g: n(fat) ?? 0,
    fiber_g: n(fiber),
    sugar_g: n(sugar),
    sodium_mg: n(sodium),
  };
  const servingG = n(serving);
  const per100 = mode === "serving" && servingG && servingG > 0 ? perServingToPer100(values, servingG) : values;
  const hasMacros = kcal.trim() !== "" && protein.trim() !== "";
  const sanity = macroRelevant && hasMacros ? atwaterCheck(per100) : null;
  const effectiveCategory = category || guessCategory(name);

  // Switching entry modes keeps the numbers meaning the same thing
  function switchMode(next: "serving" | "100g") {
    if (next === mode) return;
    if (next === "serving") {
      if (!serving.trim()) setServing("100"); // values already per 100 g = per 100 g serving
    } else if (servingG && servingG > 0 && hasMacros) {
      const f = (v: number | null | undefined) => (v === null || v === undefined ? "" : String(round(v, 2)));
      setKcal(f(per100.kcal));
      setProtein(f(per100.protein_g));
      setCarbs(f(per100.carbs_g));
      setFat(f(per100.fat_g));
      setFiber(f(per100.fiber_g));
      setSugar(f(per100.sugar_g));
      setSodium(f(per100.sodium_mg));
    }
    setMode(next);
  }

  async function save() {
    setError(null);
    if (!name.trim()) return setError("Give it a name.");
    if (macroRelevant && mode === "serving" && !(servingG && servingG > 0)) return setError("Enter the serving size in grams from the label.");
    if (macroRelevant && !hasMacros) return setError("Enter at least calories and protein.");
    const unitRows = units.map((u) => ({ unit: u.unit, grams: Number(u.grams), is_purchase_unit: u.is_purchase_unit }));
    // A label serving becomes a unit automatically, so you can log "1 serving"
    if (mode === "serving" && servingG && !unitRows.some((u) => Math.abs(u.grams - servingG) < 0.01)) {
      unitRows.unshift({ unit: "serving", grams: servingG, is_purchase_unit: false });
    }
    const draft: FoodDraft = {
      name: name.trim(),
      brand: brand.trim() || null,
      barcode: barcode.replace(/\D/g, "") || null,
      ...(macroRelevant ? per100 : { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fiber_g: null, sugar_g: null, sodium_mg: null }),
      density_g_per_ml: n(density),
      macro_relevant: macroRelevant,
      must_weigh: mustWeigh,
      category: effectiveCategory,
      pantry_mode: pantryMode,
      default_store: store || guessStore(name, brand),
      shelf_life: base?.shelf_life ?? shelfLifeFor(effectiveCategory),
      units: unitRows,
      ...(fromLabel && !seed.editing ? { source: "ai_label" as const, verified: true } : {}),
    };
    setBusy(true);
    try {
      await onSave(draft, seed.editing?.id);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5 pb-2">
      {seed.note && <p className="rounded-xl bg-brand/10 px-4 py-3 text-sm text-brand">{seed.note}</p>}
      {!base &&
        (fromLabel ? (
          <div className={cn("flex items-start gap-2 rounded-xl px-4 py-3 text-sm", fromLabel.confidence === "low" ? "bg-amber-500/10 text-amber-800 dark:text-amber-300" : "bg-brand/10 text-brand")}>
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            <span className="flex-1">
              {fromLabel.confidence === "low" ? "The photo was hard to read. " : "Read from your label photo. "}Check every number against the label, then save.
              {fromLabel.provider && <span className="block text-xs opacity-70">via {fromLabel.provider}</span>}
            </span>
            <LabelPhotoButton compact label="Retake label photo" className="-my-1 shrink-0 p-1" onRead={applyLabel} onError={setError} />
          </div>
        ) : (
          <LabelPhotoButton className="btn-secondary w-full" label="Fill from a label photo" onRead={applyLabel} onError={setError} />
        ))}

      <div className="space-y-3">
        <Field label="Name">
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Ching's Schezwan Chutney" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Brand">
            <input className="input" value={brand} onChange={(e) => setBrand(e.target.value)} />
          </Field>
          <Field label="Barcode">
            <input className="input font-mono" inputMode="numeric" value={barcode} onChange={(e) => setBarcode(e.target.value)} />
          </Field>
        </div>
      </div>

      <Toggle label="Counts toward macros" hint="Turn off for dry spices and “to taste” items" checked={macroRelevant} onChange={setMacroRelevant} />

      {macroRelevant && (
        <section className="space-y-3">
          <div role="radiogroup" className="grid grid-cols-2 gap-1 rounded-2xl bg-foreground/5 p-1 text-sm font-semibold">
            {(
              [
                ["serving", "Per serving (label)"],
                ["100g", "Per 100 g"],
              ] as const
            ).map(([v, l]) => (
              <button
                key={v}
                role="radio"
                aria-checked={mode === v}
                onClick={() => switchMode(v)}
                className={cn("min-h-11 rounded-xl", mode === v ? "bg-surface text-brand shadow-sm" : "text-muted")}
              >
                {l}
              </button>
            ))}
          </div>
          {mode === "serving" && (
            <Field label="Serving size (g or ml)">
              <input className="input" inputMode="decimal" value={serving} onChange={(e) => setServing(e.target.value)} placeholder="31" />
            </Field>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Field label="Calories (kcal)">
              <input className="input" inputMode="decimal" value={kcal} onChange={(e) => setKcal(e.target.value)} />
            </Field>
            <Field label="Protein (g)">
              <input className="input" inputMode="decimal" value={protein} onChange={(e) => setProtein(e.target.value)} />
            </Field>
            <Field label="Carbs (g)">
              <input className="input" inputMode="decimal" value={carbs} onChange={(e) => setCarbs(e.target.value)} />
            </Field>
            <Field label="Fat (g)">
              <input className="input" inputMode="decimal" value={fat} onChange={(e) => setFat(e.target.value)} />
            </Field>
            <Field label="Fiber (g)">
              <input className="input" inputMode="decimal" value={fiber} onChange={(e) => setFiber(e.target.value)} />
            </Field>
            <Field label="Sugar (g)">
              <input className="input" inputMode="decimal" value={sugar} onChange={(e) => setSugar(e.target.value)} />
            </Field>
            <Field label="Sodium (mg)">
              <input className="input" inputMode="decimal" value={sodium} onChange={(e) => setSodium(e.target.value)} />
            </Field>
            <Field label="Density (g/ml)" hint="liquids only">
              <input className="input" inputMode="decimal" value={density} onChange={(e) => setDensity(e.target.value)} placeholder="e.g. 0.91" />
            </Field>
          </div>
          {mode === "serving" && servingG && hasMacros ? (
            <p className="text-sm text-muted tabular-nums">
              Per 100 g: {round(per100.kcal)} kcal · {round(per100.protein_g, 1)} P · {round(per100.carbs_g, 1)} C · {round(per100.fat_g, 1)} F
            </p>
          ) : null}
          {sanity && !sanity.ok && (
            <p className="flex items-start gap-2 rounded-xl bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-300">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" />
              These macros add up to about {round(sanity.computed * (mode === "serving" && servingG ? servingG / 100 : 1))} kcal, not {kcal}. Double-check the label.
            </p>
          )}
        </section>
      )}

      <section className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Category">
            <select className="input" value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="">Auto: {guessCategory(name)}</option>
              {CATEGORIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </Field>
          <Field label="Usually bought at">
            <select className="input" value={store} onChange={(e) => setStore(e.target.value)}>
              <option value="">Auto: {guessStore(name, brand) === "indian" ? "Indian grocery" : "Regular grocery"}</option>
              <option value="indian">Indian grocery</option>
              <option value="regular">Regular grocery</option>
            </select>
          </Field>
        </div>
        <Toggle label="Must be weighed" hint="Calorie-dense: oil, ghee, nuts, sugar, cheese" checked={mustWeigh} onChange={setMustWeigh} />
        <Toggle
          label="Track exact grams in pantry"
          hint="Off = simple Have / Low / Out (spices, sauces)"
          checked={pantryMode === "exact"}
          onChange={(v) => setPantryMode(v ? "exact" : "status")}
        />
      </section>

      <section>
        <h3 className="mb-2 text-sm font-semibold">Units</h3>
        <p className="mb-3 text-xs text-muted">So you can enter &ldquo;2 eggs&rdquo; or &ldquo;1 scoop&rdquo; and it&apos;s stored in grams.</p>
        <div className="space-y-2">
          {units.map((u, i) => (
            <div key={i} className="flex items-center gap-2">
              <input
                aria-label="Unit name"
                className="input flex-1"
                value={u.unit}
                placeholder="scoop"
                onChange={(e) => setUnits(units.map((x, j) => (j === i ? { ...x, unit: e.target.value } : x)))}
              />
              <input
                aria-label="Grams"
                className="input w-24"
                inputMode="decimal"
                value={u.grams}
                placeholder="g"
                onChange={(e) => setUnits(units.map((x, j) => (j === i ? { ...x, grams: e.target.value } : x)))}
              />
              <button className="btn-secondary px-3" aria-label="Remove unit" onClick={() => setUnits(units.filter((_, j) => j !== i))}>
                <Trash2 className="size-4" />
              </button>
            </div>
          ))}
          <button className="btn-secondary w-full" onClick={() => setUnits([...units, { unit: "", grams: "", is_purchase_unit: false }])}>
            <Plus className="size-4" /> Add unit
          </button>
        </div>
      </section>

      {error && (
        <p role="alert" className="rounded-xl bg-red-500/10 px-4 py-3 text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      )}

      <div className="grid gap-2">
        <button className="btn-primary" disabled={busy} onClick={save}>
          {busy && <Loader2 className="size-4 animate-spin" />}
          Save food
        </button>
        {seed.editing && onDelete && (
          <button
            className="btn-secondary text-red-600 dark:text-red-400"
            disabled={busy}
            onClick={async () => {
              if (!confirm(`Delete "${seed.editing!.name}"?`)) return;
              await onDelete(seed.editing!.id);
              onClose();
            }}
          >
            <Trash2 className="size-4" /> Delete food
          </button>
        )}
      </div>
    </div>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium">
        {label} {hint && <span className="font-normal text-muted">({hint})</span>}
      </span>
      {children}
    </label>
  );
}

function Toggle({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex min-h-12 cursor-pointer items-center justify-between gap-4">
      <span>
        <span className="block text-sm font-medium">{label}</span>
        {hint && <span className="block text-xs text-muted">{hint}</span>}
      </span>
      <span className="relative inline-flex shrink-0">
        <input type="checkbox" className="peer sr-only" checked={checked} onChange={(e) => onChange(e.target.checked)} />
        <span className="h-7 w-12 rounded-full bg-foreground/15 transition-colors peer-checked:bg-brand" />
        <span className="absolute left-0.5 top-0.5 size-6 rounded-full bg-white shadow transition-transform peer-checked:translate-x-5" />
      </span>
    </label>
  );
}
