"use client";

import { useState } from "react";
import { Database, HelpCircle, Loader2, Plus, Search, X } from "lucide-react";
import { Sheet } from "@/components/sheet";
import { FoodRow, UsdaBadge } from "@/components/foods/food-row";
import { MacroLine } from "@/components/foods/macro-line";
import { SourceBadge } from "@/components/foods/source-badge";
import { importCandidate, useFoodSearch } from "@/lib/foods/use-food-search";
import type { FoodCandidate, FoodWithUnits } from "@/lib/foods/types";
import { macrosFor } from "@/lib/foods/units";

/** Pick a food for a recipe ingredient. Searches saved foods + USDA; can also add a plain-text ingredient. */
export function FoodPicker({
  open,
  onClose,
  onPick,
  onPickText,
  initialQuery = "",
}: {
  open: boolean;
  onClose: () => void;
  onPick: (food: FoodWithUnits) => void;
  onPickText?: (name: string) => void;
  initialQuery?: string;
}) {
  return (
    <Sheet open={open} onClose={onClose} title="Add ingredient">
      {open && <PickerBody key={initialQuery} onPick={onPick} onPickText={onPickText} initialQuery={initialQuery} />}
    </Sheet>
  );
}

function PickerBody({ onPick, onPickText, initialQuery }: { onPick: (f: FoodWithUnits) => void; onPickText?: (name: string) => void; initialQuery: string }) {
  const [q, setQ] = useState(initialQuery);
  const [importing, setImporting] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { debounced, saved, usdaFresh, usdaWarning, searching, usdaLoading } = useFoodSearch(q);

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
        <input
          autoFocus
          type="text"
          inputMode="search"
          enterKeyHint="search"
          autoComplete="off"
          className="input pl-11 pr-10"
          placeholder="Chicken thigh, besan, ghee…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          aria-label="Search foods"
        />
        {q && (
          <button className="absolute right-2 top-1/2 flex size-9 -translate-y-1/2 items-center justify-center text-muted" onClick={() => setQ("")} aria-label="Clear search">
            <X className="size-4" />
          </button>
        )}
      </div>

      {error && <p className="rounded-xl bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-300">{error}</p>}

      {debounced.length < 2 ? (
        <p className="px-1 text-sm text-muted">Type at least 2 letters. Your saved foods and the 84 starter foods come first, then USDA.</p>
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
                  <FoodRow
                    key={c.source_ref}
                    name={c.name}
                    brand={c.brand}
                    onClick={() => pickCandidate(c)}
                    loading={importing === c.source_ref}
                    badge={<UsdaBadge verified={c.verified} />}
                    trailing={<Plus className="size-4 shrink-0 text-brand" />}
                  >
                    <MacroLine m={c} />
                  </FoodRow>
                ))}
              </ul>
            )}
            {!usdaLoading && !usdaWarning && usdaFresh.length === 0 && <p className="text-sm text-muted">No other USDA matches.</p>}
          </section>

          {onPickText && (
            <button className="btn-secondary w-full" onClick={() => onPickText(debounced)}>
              <HelpCircle className="size-4" /> Add &ldquo;{debounced}&rdquo; without nutrition data
            </button>
          )}
        </>
      )}
    </div>
  );
}
