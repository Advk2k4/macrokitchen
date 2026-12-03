"use client";

import { useRef, useState } from "react";
import { AlertTriangle, ArrowDown, ArrowUp, ChevronDown, HelpCircle, Loader2, Plus, Timer, Trash2 } from "lucide-react";
import { Sheet } from "@/components/sheet";
import { MacroLine } from "@/components/foods/macro-line";
import { FoodPicker } from "./food-picker";
import { useSession } from "@/lib/auth/session-provider";
import { saveRecipe } from "@/lib/recipes/client";
import { divideMacros, recipeTotals, yieldRatio } from "@/lib/recipes/engine";
import { CUISINES, EQUIPMENT, PROTEINS, type RecipeDraft, type RecipeIngredient, type RecipeStep } from "@/lib/recipes/types";
import type { FoodWithUnits } from "@/lib/foods/types";
import { BUILTIN_UNITS, mustWeighWarning, round, toGrams, unitOptions } from "@/lib/foods/units";
import { cn } from "@/lib/utils";

export interface EditorSeed {
  draft: RecipeDraft;
  id?: string;
  /** things to check, e.g. from an import ("2 ingredients need an amount") */
  notice?: { title: string; flags: string[] };
  /** remounts the form for each imported recipe */
  key?: string;
}

export function emptyDraft(): RecipeDraft {
  return {
    title: "",
    description: null,
    cuisine: "Indian",
    protein_source: null,
    equipment: [],
    prep_min: null,
    cook_min: null,
    effort: "lazy",
    tags: [],
    base_servings: 1,
    typical_yield_ratio: null,
    source_url: null,
    notes: null,
    steps: [],
    cover_photo_id: null,
    ingredients: [],
  };
}

interface Row extends RecipeIngredient {
  key: string;
  qtyText: string;
  unit: string;
  more: boolean;
}

const newKey = () => Math.random().toString(36).slice(2);

function rowUnits(food: FoodWithUnits | null): string[] {
  if (!food) return [...BUILTIN_UNITS];
  const units = food.food_units ?? [];
  // calorie-dense foods: no volume guesses, grams (or a measured unit like "stick") only
  return unitOptions(food, units).filter((u) => !mustWeighWarning(food, u, units));
}

function toRow(i: RecipeIngredient): Row {
  // A unit the picker doesn't offer (e.g. an imported "1 tbsp" of oil, which must be weighed) would show as the
  // first option ("1 g") while still counting as 13.5 g. Show it in grams instead so what you see is what's saved.
  const shown = !!i.display_unit && (!i.food || rowUnits(i.food).includes(i.display_unit));
  const unit = shown ? i.display_unit! : "g";
  const qty = shown ? i.display_qty : i.raw_grams;
  return { ...i, key: newKey(), unit, qtyText: qty == null ? "" : String(round(Number(qty), 2)), more: !!(i.note || i.ingredient_group || i.optional) };
}

function gramsFor(r: Pick<Row, "qtyText" | "unit" | "food">): number | null {
  const qty = parseFloat(r.qtyText);
  if (!Number.isFinite(qty) || qty <= 0) return null;
  const conv = toGrams(qty, r.unit, r.food ?? { density_g_per_ml: null }, r.food?.food_units ?? []);
  return conv ? round(conv.grams, 2) : null;
}

export function RecipeEditor({ seed, onClose, onSaved }: { seed: EditorSeed | null; onClose: () => void; onSaved: (id: string) => void }) {
  return (
    <Sheet open={!!seed} onClose={onClose} title={seed?.id ? "Edit recipe" : "New recipe"} size="lg">
      {seed && <EditorBody key={seed.key ?? seed.id ?? "new"} seed={seed} onSaved={onSaved} />}
    </Sheet>
  );
}

function EditorBody({ seed, onSaved }: { seed: EditorSeed; onSaved: (id: string) => void }) {
  const { household } = useSession();
  const [d, setD] = useState<Omit<RecipeDraft, "ingredients">>(() => {
    const { ingredients: _i, ...rest } = seed.draft;
    void _i;
    return rest;
  });
  const [rows, setRows] = useState<Row[]>(() => seed.draft.ingredients.map(toRow));
  const [picker, setPicker] = useState<{ replaceKey?: string; query?: string } | null>(null);
  const [tagsText, setTagsText] = useState(seed.draft.tags.join(", "));
  const [cookedText, setCookedText] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const qtyRefs = useRef<Record<string, HTMLInputElement | null>>({});

  const set = <K extends keyof typeof d>(k: K, v: (typeof d)[K]) => setD((p) => ({ ...p, [k]: v }));
  const patchRow = (key: string, patch: Partial<Row>) =>
    setRows((rs) =>
      rs.map((r) => {
        if (r.key !== key) return r;
        const next = { ...r, ...patch };
        return { ...next, raw_grams: gramsFor(next) };
      }),
    );

  const ingredients: RecipeIngredient[] = rows.map((row) => {
    const { qtyText, unit } = row;
    const r: RecipeIngredient = {
      id: row.id,
      food_id: row.food_id,
      name: row.name,
      raw_grams: row.raw_grams,
      display_qty: row.display_qty,
      display_unit: row.display_unit,
      ingredient_group: row.ingredient_group,
      optional: row.optional,
      note: row.note,
      food: row.food,
    };
    const qty = parseFloat(qtyText);
    const isGrams = unit === "g";
    return { ...r, display_unit: isGrams ? null : unit, display_qty: isGrams || !Number.isFinite(qty) ? null : qty };
  });
  const { totals, rawGrams, unmatched } = recipeTotals(ingredients);
  const servings = Number(d.base_servings) || 1;
  const perServing = divideMacros(totals, servings);
  const cookedEstimate = d.typical_yield_ratio && rawGrams ? Math.round(rawGrams * d.typical_yield_ratio) : null;
  const weighProblems = rows.filter((r) => r.food?.must_weigh && r.food.macro_relevant && !(r.raw_grams! > 0)).map((r) => r.name);

  function addFood(food: FoodWithUnits) {
    const replaceKey = picker?.replaceKey;
    setPicker(null);
    // eggs are counted, everything else weighed
    const unit = food.food_units?.find((u) => /\begg/i.test(u.unit))?.unit ?? "g";
    if (replaceKey) {
      setRows((rs) =>
        rs.map((r) => {
          if (r.key !== replaceKey) return r;
          const units = rowUnits(food);
          const keep = units.includes(r.unit);
          // the old unit isn't offered for the new food: carry the grams over rather than turning "1 tbsp" into "1 g"
          const next = { ...r, food, food_id: food.id, name: food.name, unit: keep ? r.unit : "g", qtyText: keep || r.raw_grams == null ? r.qtyText : String(round(Number(r.raw_grams), 2)) };
          return { ...next, raw_grams: gramsFor(next) };
        }),
      );
      return;
    }
    const key = newKey();
    setRows((rs) => [
      ...rs,
      { key, food, food_id: food.id, name: food.name, raw_grams: null, display_qty: null, display_unit: null, ingredient_group: rs.at(-1)?.ingredient_group ?? null, optional: false, note: null, qtyText: "", unit, more: false },
    ]);
    setTimeout(() => qtyRefs.current[key]?.focus(), 50);
  }

  function addText(name: string) {
    setPicker(null);
    const key = newKey();
    setRows((rs) => [
      ...rs,
      { key, food: null, food_id: null, name, raw_grams: null, display_qty: null, display_unit: null, ingredient_group: rs.at(-1)?.ingredient_group ?? null, optional: false, note: null, qtyText: "", unit: "g", more: false },
    ]);
  }

  function move(key: string, dir: -1 | 1) {
    setRows((rs) => {
      const i = rs.findIndex((r) => r.key === key);
      const j = i + dir;
      if (j < 0 || j >= rs.length) return rs;
      const copy = [...rs];
      [copy[i], copy[j]] = [copy[j], copy[i]];
      return copy;
    });
  }

  const setStep = (i: number, patch: Partial<RecipeStep>) => set("steps", d.steps.map((s, k) => (k === i ? { ...s, ...patch } : s)));

  async function save() {
    setError(null);
    if (!d.title.trim()) return setError("Give the recipe a name.");
    if (!rows.length) return setError("Add at least one ingredient.");
    if (weighProblems.length) return setError(`Weigh these in grams: ${weighProblems.join(", ")}`);
    const cooked = parseFloat(cookedText);
    const ratio = cooked > 0 ? yieldRatio(cooked, rawGrams) : d.typical_yield_ratio;
    setSaving(true);
    try {
      const id = await saveRecipe(
        household!.id,
        {
          ...d,
          title: d.title.trim(),
          typical_yield_ratio: ratio,
          tags: tagsText.split(",").map((t) => t.trim()).filter(Boolean),
          steps: d.steps.filter((s) => s.text.trim()).map((s) => ({ text: s.text.trim(), ...(s.timer_sec ? { timer_sec: s.timer_sec } : {}) })),
          ingredients,
        },
        seed.id,
      );
      onSaved(id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save the recipe");
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      {seed.notice && (
        <div className="rounded-2xl bg-brand/10 px-4 py-3 text-sm">
          <p className="font-semibold text-brand">{seed.notice.title}</p>
          {seed.notice.flags.length > 0 && (
            <ul className="mt-1 space-y-0.5 text-foreground/80">
              {seed.notice.flags.map((f) => (
                <li key={f} className="flex gap-1.5">
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber-600" /> {f}
                </li>
              ))}
            </ul>
          )}
          {d.source_url && (
            <a href={d.source_url} target="_blank" rel="noreferrer" className="mt-1 block truncate text-xs text-muted underline">
              {d.source_url}
            </a>
          )}
        </div>
      )}
      {/* ── Basics ── */}
      <section className="space-y-3">
        <input className="input text-lg font-semibold" placeholder="Recipe name, e.g. Air-fryer Chicken 65" value={d.title} onChange={(e) => set("title", e.target.value)} aria-label="Recipe name" />
        <textarea className="input min-h-[4.5rem] py-3" placeholder="Short description (optional)" value={d.description ?? ""} onChange={(e) => set("description", e.target.value)} aria-label="Description" />

        <div className="grid grid-cols-2 gap-2 rounded-2xl bg-foreground/[0.04] p-1" role="radiogroup" aria-label="Effort">
          {(["lazy", "chef"] as const).map((e) => (
            <button
              key={e}
              role="radio"
              aria-checked={d.effort === e}
              onClick={() => set("effort", e)}
              className={cn("rounded-xl py-2.5 text-sm font-semibold", d.effort === e ? "bg-surface shadow-sm" : "text-muted")}
            >
              {e === "lazy" ? "😴 Lazy" : "👨‍🍳 Chef"}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Cuisine">
            <input className="input" list="mk-cuisines" value={d.cuisine ?? ""} onChange={(e) => set("cuisine", e.target.value)} />
          </Field>
          <Field label="Main protein">
            <input className="input" list="mk-proteins" value={d.protein_source ?? ""} onChange={(e) => set("protein_source", e.target.value)} placeholder="Chicken" />
          </Field>
          <Field label="Prep (min)">
            <NumInput value={d.prep_min} onChange={(v) => set("prep_min", v == null ? null : Math.round(v))} />
          </Field>
          <Field label="Cook (min)">
            <NumInput value={d.cook_min} onChange={(v) => set("cook_min", v == null ? null : Math.round(v))} />
          </Field>
        </div>
        <datalist id="mk-cuisines">{CUISINES.map((c) => <option key={c} value={c} />)}</datalist>
        <datalist id="mk-proteins">{PROTEINS.map((c) => <option key={c} value={c} />)}</datalist>

        <div>
          <p className="mb-1.5 text-xs font-medium text-muted">Equipment</p>
          <div className="flex flex-wrap gap-2">
            {EQUIPMENT.map((eq) => {
              const on = d.equipment.includes(eq.id);
              return (
                <button
                  key={eq.id}
                  aria-pressed={on}
                  onClick={() => set("equipment", on ? d.equipment.filter((x) => x !== eq.id) : [...d.equipment, eq.id])}
                  className={cn("rounded-full border px-3.5 py-2 text-sm", on ? "border-brand bg-brand/10 font-semibold text-brand" : "border-border text-muted")}
                >
                  {eq.label}
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* ── Ingredients ── */}
      <section>
        <div className="mb-2 flex items-end justify-between">
          <h3 className="font-semibold">Ingredients <span className="text-sm font-normal text-muted">(raw weight)</span></h3>
        </div>
        {rows.length === 0 && <p className="mb-3 rounded-2xl border border-dashed border-border p-4 text-sm text-muted">Weigh everything raw. Spices can be left blank (&ldquo;to taste&rdquo;): they count as 0 kcal.</p>}
        <ul className="space-y-2">
          {rows.map((r, idx) => {
            const units = rowUnits(r.food);
            const conv = r.food ? toGrams(parseFloat(r.qtyText) || 0, r.unit, r.food, r.food.food_units ?? []) : null;
            const needsWeigh = r.food?.must_weigh && r.food.macro_relevant && !(r.raw_grams! > 0);
            const isSpice = r.food && !r.food.macro_relevant;
            return (
              <li key={r.key} className={cn("rounded-2xl border p-3", needsWeigh ? "border-amber-500/60" : "border-border")}>
                <div className="flex items-start gap-2">
                  <button className="min-w-0 flex-1 text-left" onClick={() => setPicker({ replaceKey: r.key, query: r.name })} title="Change food">
                    <p className="line-clamp-2 text-sm font-medium leading-snug">{r.name}</p>
                    <p className="text-xs text-muted">
                      {!r.food ? (
                        <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-300"><HelpCircle className="size-3" /> No nutrition data: tap to match a food</span>
                      ) : isSpice ? (
                        "0 kcal (spice / to taste)"
                      ) : r.raw_grams ? (
                        <>
                          {r.unit !== "g" && `${round(r.raw_grams, 1)} g · `}
                          {round((r.food.kcal * r.raw_grams) / 100)} kcal · {round((r.food.protein_g * r.raw_grams) / 100, 1)} g P
                          {conv?.approximate && " · assuming 1 g/ml"}
                        </>
                      ) : (
                        "Enter an amount"
                      )}
                    </p>
                  </button>
                  <input
                    ref={(el) => {
                      qtyRefs.current[r.key] = el;
                    }}
                    aria-label={`${r.name} amount`}
                    inputMode="decimal"
                    placeholder={isSpice ? "—" : "0"}
                    className="input h-11 w-20 px-2 text-center tabular-nums"
                    value={r.qtyText}
                    onChange={(e) => patchRow(r.key, { qtyText: e.target.value.replace(/[^\d.]/g, "") })}
                  />
                  <select aria-label={`${r.name} unit`} className="input h-11 w-24 px-2 text-sm" value={r.unit} onChange={(e) => patchRow(r.key, { unit: e.target.value })}>
                    {units.map((u) => (
                      <option key={u} value={u}>{u}</option>
                    ))}
                  </select>
                </div>
                {needsWeigh && (
                  <p className="mt-2 flex items-center gap-1.5 text-xs text-amber-800 dark:text-amber-300">
                    <AlertTriangle className="size-3.5" /> Calorie-dense: weigh it in grams.
                  </p>
                )}
                <div className="mt-2 flex items-center gap-1 text-muted">
                  <button className="flex h-8 items-center gap-1 rounded-lg px-2 text-xs hover:bg-foreground/5" onClick={() => patchRow(r.key, { more: !r.more })} aria-expanded={r.more}>
                    <ChevronDown className={cn("size-3.5 transition-transform", r.more && "rotate-180")} /> {r.ingredient_group || r.note || r.optional ? [r.ingredient_group, r.optional && "optional", r.note].filter(Boolean).join(" · ") : "Group, note"}
                  </button>
                  <span className="flex-1" />
                  <IconBtn label="Move up" disabled={idx === 0} onClick={() => move(r.key, -1)}><ArrowUp className="size-4" /></IconBtn>
                  <IconBtn label="Move down" disabled={idx === rows.length - 1} onClick={() => move(r.key, 1)}><ArrowDown className="size-4" /></IconBtn>
                  <IconBtn label="Remove" onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}><Trash2 className="size-4" /></IconBtn>
                </div>
                {r.more && (
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    <input className="input h-10 text-sm" placeholder="Group (Marinade, Gravy…)" value={r.ingredient_group ?? ""} onChange={(e) => patchRow(r.key, { ingredient_group: e.target.value || null })} />
                    <input className="input h-10 text-sm" placeholder="Note (finely chopped…)" value={r.note ?? ""} onChange={(e) => patchRow(r.key, { note: e.target.value || null })} />
                    <label className="col-span-2 flex items-center gap-2 px-1 text-sm">
                      <input type="checkbox" className="size-4 accent-[var(--color-brand)]" checked={r.optional} onChange={(e) => patchRow(r.key, { optional: e.target.checked })} /> Optional
                    </label>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        <button className="btn-secondary mt-3 w-full" onClick={() => setPicker({})}>
          <Plus className="size-4" /> Add ingredient
        </button>
      </section>

      {/* ── Servings & yield ── */}
      <section className="grid grid-cols-2 gap-3">
        <Field label="Servings this makes">
          <NumInput value={d.base_servings} onChange={(v) => set("base_servings", v && v > 0 ? v : 1)} />
        </Field>
        <Field label="Cooked weight (g, optional)" hint={cookedEstimate ? `Last known ≈ ${cookedEstimate} g` : "Weigh the finished batch once"}>
          <input className="input" inputMode="decimal" placeholder={cookedEstimate ? String(cookedEstimate) : "e.g. 640"} value={cookedText} onChange={(e) => setCookedText(e.target.value.replace(/[^\d.]/g, ""))} />
        </Field>
      </section>

      {/* ── Steps ── */}
      <section>
        <h3 className="mb-2 font-semibold">Steps</h3>
        <ol className="space-y-2">
          {d.steps.map((s, i) => (
            <li key={i} className="flex gap-2">
              <span className="mt-3 w-5 shrink-0 text-right text-sm font-semibold text-muted">{i + 1}</span>
              <div className="flex-1 space-y-1.5">
                <textarea className="input min-h-[3.5rem] py-2.5" value={s.text} placeholder="Marinate chicken with dahi, ginger-garlic paste and spices…" onChange={(e) => setStep(i, { text: e.target.value })} aria-label={`Step ${i + 1}`} />
                <div className="flex items-center gap-2 text-sm text-muted">
                  <Timer className="size-4" />
                  <input
                    className="input h-9 w-20 px-2 text-center text-sm"
                    inputMode="numeric"
                    placeholder="min"
                    aria-label={`Step ${i + 1} timer minutes`}
                    value={s.timer_sec ? String(Math.round(s.timer_sec / 60)) : ""}
                    onChange={(e) => {
                      const m = parseInt(e.target.value.replace(/\D/g, ""), 10);
                      setStep(i, { timer_sec: m > 0 ? m * 60 : null });
                    }}
                  />
                  <span>timer</span>
                  <span className="flex-1" />
                  <IconBtn label="Remove step" onClick={() => set("steps", d.steps.filter((_, k) => k !== i))}><Trash2 className="size-4" /></IconBtn>
                </div>
              </div>
            </li>
          ))}
        </ol>
        <button className="btn-secondary mt-3 w-full" onClick={() => set("steps", [...d.steps, { text: "" }])}>
          <Plus className="size-4" /> Add step
        </button>
      </section>

      {/* ── Extras ── */}
      <section className="space-y-3">
        <Field label="Tags (comma separated)">
          <input className="input" placeholder="meal prep, high protein, spicy" value={tagsText} onChange={(e) => setTagsText(e.target.value)} />
        </Field>
        <Field label="Source link">
          <input className="input" type="url" inputMode="url" placeholder="https://…" value={d.source_url ?? ""} onChange={(e) => set("source_url", e.target.value)} />
        </Field>
        <Field label="Notes">
          <textarea className="input min-h-[4.5rem] py-3" placeholder="e.g. Go easy on the chilli. Double the garlic next time." value={d.notes ?? ""} onChange={(e) => set("notes", e.target.value)} />
        </Field>
      </section>

      {/* ── Sticky totals + save ── */}
      <div className="sticky -bottom-5 -mx-5 -mb-5 border-t border-border bg-surface/95 px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur">
        {error && <p className="mb-2 rounded-xl bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-300">{error}</p>}
        <div className="mb-2 flex items-center justify-between gap-2 text-xs text-muted">
          <span>
            Per serving: <MacroLine m={perServing} />
          </span>
          {unmatched.length > 0 && <span className="shrink-0 text-amber-700 dark:text-amber-300">{unmatched.length} not counted</span>}
        </div>
        <button className="btn-primary w-full" onClick={save} disabled={saving}>
          {saving && <Loader2 className="size-4 animate-spin" />} Save recipe
        </button>
      </div>

      <FoodPicker open={!!picker} onClose={() => setPicker(null)} onPick={addFood} onPickText={picker?.replaceKey ? undefined : addText} initialQuery={picker?.query ?? ""} />
    </div>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-muted">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-[11px] text-muted">{hint}</span>}
    </label>
  );
}

function NumInput({ value, onChange }: { value: number | null; onChange: (v: number | null) => void }) {
  const [text, setText] = useState(value == null ? "" : String(value));
  return (
    <input
      className="input"
      inputMode="decimal"
      value={text}
      onChange={(e) => {
        const t = e.target.value.replace(/[^\d.]/g, "");
        setText(t);
        const n = parseFloat(t);
        onChange(Number.isFinite(n) ? n : null);
      }}
    />
  );
}

function IconBtn({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: React.ReactNode }) {
  return (
    <button aria-label={label} title={label} disabled={disabled} onClick={onClick} className="flex size-8 items-center justify-center rounded-lg hover:bg-foreground/5 disabled:opacity-30">
      {children}
    </button>
  );
}
