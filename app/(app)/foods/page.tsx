"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, Database, Loader2, Plus, ScanBarcode, Search, Star, X } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { FoodSheet } from "@/components/foods/food-sheet";
import { FoodForm, type FoodFormSeed } from "@/components/foods/food-form";
import { BarcodeScanner } from "@/components/foods/barcode-scanner";
import { MacroLine } from "@/components/foods/macro-line";
import { SourceBadge } from "@/components/foods/source-badge";
import { useSession } from "@/lib/auth/session-provider";
import { api } from "@/lib/api";
import {
  addStaple,
  deleteHouseholdFood,
  getStaples,
  removeStaple,
  saveHouseholdFood,
  searchSavedFoods,
  updateStaple,
  type FoodDraft,
  type Staple,
} from "@/lib/foods/client";
import type { FoodCandidate, FoodWithUnits } from "@/lib/foods/types";
import { macrosFor, round, toGrams } from "@/lib/foods/units";

export default function FoodsPage() {
  const { session, household } = useSession();
  const [q, setQ] = useState("");
  const [debounced, setDebounced] = useState("");
  const [staples, setStaples] = useState<Staple[] | null>(null);
  const [saved, setSaved] = useState<FoodWithUnits[]>([]);
  const [usda, setUsda] = useState<FoodCandidate[]>([]);
  const [usdaWarning, setUsdaWarning] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [usdaLoading, setUsdaLoading] = useState(false);
  const [importing, setImporting] = useState<string | null>(null);
  const [selected, setSelected] = useState<FoodWithUnits | null>(null);
  const [formSeed, setFormSeed] = useState<FoodFormSeed | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanBusy, setScanBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const searchSeq = useRef(0);

  const flash = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2500);
  };

  const loadStaples = useCallback(() => getStaples().then(setStaples).catch(() => setStaples([])), []);
  useEffect(() => {
    void loadStaples();
  }, [loadStaples]);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);

  // Saved foods first (instant), then USDA (network, rate-limited)
  useEffect(() => {
    const seq = ++searchSeq.current;
    if (debounced.length < 2) {
      Promise.resolve().then(() => {
        if (seq !== searchSeq.current) return;
        setSaved([]);
        setUsda([]);
        setUsdaWarning(null);
      });
      return;
    }
    Promise.resolve().then(() => {
      if (seq === searchSeq.current) {
        setSearching(true);
        setUsdaLoading(true);
      }
    });
    searchSavedFoods(debounced)
      .then((r) => seq === searchSeq.current && setSaved(r))
      .finally(() => seq === searchSeq.current && setSearching(false));
    api<{ results: FoodCandidate[]; warning?: string }>(`/api/foods/search?q=${encodeURIComponent(debounced)}`)
      .then((r) => {
        if (seq !== searchSeq.current) return;
        setUsda(r.results);
        setUsdaWarning(r.warning ?? null);
      })
      .catch((e) => seq === searchSeq.current && setUsdaWarning(e instanceof Error ? e.message : "USDA search failed"))
      .finally(() => seq === searchSeq.current && setUsdaLoading(false));
  }, [debounced]);

  const importedRefs = useMemo(() => new Set(saved.filter((f) => f.source === "usda").map((f) => f.source_ref)), [saved]);
  const usdaFresh = usda.filter((c) => !importedRefs.has(c.source_ref));
  const stapleFor = (foodId: string) => staples?.find((s) => s.food_id === foodId);

  async function openCandidate(c: FoodCandidate) {
    setImporting(c.source_ref);
    try {
      const { food } = await api<{ food: FoodWithUnits }>("/api/foods/import", {
        method: "POST",
        body: JSON.stringify({ source: c.source, ref: c.source_ref }),
      });
      setSaved((prev) => [food, ...prev.filter((f) => f.id !== food.id)]);
      setSelected(food);
    } catch (e) {
      flash(e instanceof Error ? e.message : "Couldn't load that food");
    } finally {
      setImporting(null);
    }
  }

  const handleDetected = useCallback(async (code: string) => {
    setScanBusy(true);
    try {
      const r = await api<{ food: FoodWithUnits | null; from?: string }>(`/api/foods/barcode?code=${code}`);
      setScanning(false);
      if (r.food) {
        setSelected(r.food);
      } else {
        setFormSeed({ barcode: code, note: `No database has ${code} yet. Enter it from the label once and it's saved for next time.` });
      }
    } catch (e) {
      setScanning(false);
      flash(e instanceof Error ? e.message : "Lookup failed");
    } finally {
      setScanBusy(false);
    }
  }, []);

  async function toggleStaple(food: FoodWithUnits, grams: number, unit: string | null) {
    const existing = stapleFor(food.id);
    if (existing) {
      await removeStaple(existing.id);
      flash("Removed from My Foods");
    } else {
      await addStaple(session!.user.id, food, grams, unit, (staples?.length ?? 0) + 1);
      flash("Added to My Foods");
    }
    await loadStaples();
    setSelected(null);
  }

  async function saveStapleAmount(staple: Staple, grams: number, unit: string | null) {
    await updateStaple(staple.id, grams, unit);
    await loadStaples();
    flash("Default amount saved");
    setSelected(null);
  }

  async function saveFood(draft: FoodDraft, existingId?: string) {
    const food = await saveHouseholdFood(household!.id, draft, existingId);
    flash(existingId ? "Food updated" : "Food saved");
    setSaved((prev) => [food, ...prev.filter((f) => f.id !== food.id)]);
    await loadStaples();
    setSelected(food);
  }

  async function deleteFood(id: string) {
    await deleteHouseholdFood(id);
    setSaved((prev) => prev.filter((f) => f.id !== id));
    setSelected(null);
    await loadStaples();
    flash("Food deleted");
  }

  return (
    <>
      <PageHeader
        title="Foods"
        subtitle="Search, scan, or add from a label"
        action={
          <div className="flex gap-2">
            <button className="btn-secondary px-3.5" onClick={() => setFormSeed({})} aria-label="New food">
              <Plus className="size-5" />
              <span className="hidden sm:inline">New</span>
            </button>
            <button className="btn-primary px-3.5" onClick={() => setScanning(true)}>
              <ScanBarcode className="size-5" />
              <span>Scan</span>
            </button>
          </div>
        }
      />

      <div className="sticky top-[env(safe-area-inset-top)] z-20 -mx-4 mb-4 bg-background/90 px-4 py-2 backdrop-blur md:top-0 md:-mx-8 md:px-8">
        <div className="relative">
          <Search className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-muted" />
          <input
            type="text"
            inputMode="search"
            enterKeyHint="search"
            autoComplete="off"
            className="input pl-11 pr-10"
            placeholder="Chicken thigh, paneer, Buldak…"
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
      </div>

      {debounced.length < 2 ? (
        <section>
          <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold">
            <Star className="size-4 text-brand" /> My Foods
          </h2>
          {staples === null ? (
            <SkeletonList />
          ) : staples.length === 0 ? (
            <p className="card p-5 text-sm text-muted">Star foods you eat often (whey, Core Power, yogurt…) and they&apos;ll show up here for one-tap logging.</p>
          ) : (
            <ul className="card divide-y divide-border overflow-hidden">
              {staples.map((s) => {
                const unitGrams = s.default_unit ? toGrams(1, s.default_unit, s.food, s.food.food_units)?.grams : null;
                const amount = unitGrams ? `${round(Number(s.default_amount_g) / unitGrams, 2)} ${s.default_unit}` : `${round(Number(s.default_amount_g))} g`;
                return (
                  <li key={s.id}>
                    <button className="flex min-h-16 w-full items-center gap-3 px-4 py-3 text-left active:bg-foreground/5" onClick={() => setSelected(s.food)}>
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium">{s.food.name}</p>
                        <p className="mt-0.5 text-xs text-muted">
                          {amount} · <MacroLine m={macrosFor(s.food, Number(s.default_amount_g))} />
                        </p>
                      </div>
                      <ChevronRight className="size-4 shrink-0 text-muted" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          <p className="mt-4 text-center text-xs text-muted">
            Logging these to your day arrives in M3. Green badges are USDA lab data; grey ones are typical label values, so scan your exact product to replace them.
          </p>
        </section>
      ) : (
        <div className="space-y-6">
          <section>
            <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold">
              Saved {searching && <Loader2 className="size-3.5 animate-spin text-muted" />}
            </h2>
            {!searching && saved.length === 0 ? (
              <p className="text-sm text-muted">Nothing saved matches &ldquo;{debounced}&rdquo;.</p>
            ) : (
              <ul className="card divide-y divide-border overflow-hidden">
                {saved.map((f) => (
                  <FoodRow key={f.id} name={f.name} brand={f.brand} onClick={() => setSelected(f)} starred={!!stapleFor(f.id)} badge={<SourceBadge food={f} />}>
                    {f.macro_relevant ? <MacroLine m={macrosFor(f, 100)} /> : <span>0 kcal (spice)</span>}
                  </FoodRow>
                ))}
              </ul>
            )}
          </section>

          <section>
            <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold">
              <Database className="size-4 text-muted" /> USDA FoodData Central
              {usdaLoading && <Loader2 className="size-3.5 animate-spin text-muted" />}
            </h2>
            {usdaWarning && <p className="mb-2 rounded-xl bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-300">{usdaWarning}</p>}
            {usdaFresh.length === 0 ? (
              !usdaLoading && !usdaWarning && <p className="text-sm text-muted">No other USDA matches.</p>
            ) : (
              <ul className="card divide-y divide-border overflow-hidden">
                {usdaFresh.map((c) => (
                  <FoodRow
                    key={c.source_ref}
                    name={c.name}
                    brand={c.brand}
                    onClick={() => openCandidate(c)}
                    loading={importing === c.source_ref}
                    badge={
                      <span className={c.verified ? "rounded-full bg-emerald-500/12 px-2 py-0.5 text-[10px] font-semibold uppercase text-emerald-700 dark:text-emerald-400" : "rounded-full bg-foreground/8 px-2 py-0.5 text-[10px] font-semibold uppercase text-muted"}>
                        {c.verified ? "USDA lab" : "Branded"}
                      </span>
                    }
                  >
                    <MacroLine m={c} />
                  </FoodRow>
                ))}
              </ul>
            )}
            <p className="mt-2 text-xs text-muted">Values per 100 g. Tap to save it to your foods.</p>
          </section>
        </div>
      )}

      <FoodSheet
        food={selected}
        staple={selected ? stapleFor(selected.id) : undefined}
        onClose={() => setSelected(null)}
        onToggleStaple={toggleStaple}
        onSaveStapleAmount={saveStapleAmount}
        onEdit={(f) => {
          setSelected(null);
          setFormSeed(f.household_id ? { editing: f } : { copyOf: f, note: "Saved as your own version. The original stays unchanged." });
        }}
      />
      <FoodForm seed={formSeed} onClose={() => setFormSeed(null)} onSave={saveFood} onDelete={deleteFood} />
      <BarcodeScanner open={scanning} onClose={() => setScanning(false)} onDetected={handleDetected} busy={scanBusy} />

      {toast && (
        <div role="status" className="fixed inset-x-0 bottom-24 z-[60] flex justify-center px-4 md:bottom-8">
          <span className="rounded-full bg-foreground px-4 py-2.5 text-sm font-medium text-background shadow-lg">{toast}</span>
        </div>
      )}
    </>
  );
}

function FoodRow({
  name,
  brand,
  badge,
  children,
  onClick,
  loading,
  starred,
}: {
  name: string;
  brand: string | null;
  badge: React.ReactNode;
  children: React.ReactNode;
  onClick: () => void;
  loading?: boolean;
  starred?: boolean;
}) {
  return (
    <li>
      <button className="flex min-h-16 w-full items-center gap-3 px-4 py-3 text-left active:bg-foreground/5 disabled:opacity-60" onClick={onClick} disabled={loading}>
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 font-medium">
            <span className="truncate">{name}</span>
            {starred && <Star className="size-3.5 shrink-0 fill-brand text-brand" aria-label="In My Foods" />}
          </p>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
            {badge}
            {brand && <span className="truncate">{brand}</span>}
            {children}
          </p>
        </div>
        {loading ? <Loader2 className="size-4 shrink-0 animate-spin text-muted" /> : <ChevronRight className="size-4 shrink-0 text-muted" />}
      </button>
    </li>
  );
}

function SkeletonList() {
  return (
    <div className="card divide-y divide-border">
      {[0, 1, 2].map((i) => (
        <div key={i} className="flex h-16 items-center px-4">
          <div className="h-4 w-2/3 animate-pulse rounded bg-foreground/10" />
        </div>
      ))}
    </div>
  );
}
