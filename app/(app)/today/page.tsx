"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Dumbbell, Footprints, Layers, Loader2, Plus, Repeat, Sparkles, Star } from "lucide-react";
import { useSession } from "@/lib/auth/session-provider";
import { addDays, isoDate, logicalDate, parseIso, WEEKDAYS } from "@/lib/dates";
import type { DayType, NutritionTarget, TrainingDay } from "@/lib/types";
import { getFoodsByIds, getStaples, type Staple } from "@/lib/foods/client";
import type { FoodWithUnits } from "@/lib/foods/types";
import { fmtG, macrosFor, round } from "@/lib/foods/units";
import {
  addLogs,
  createCombo,
  deleteCombo,
  deleteLogs,
  deleteWeight,
  finishBatch,
  updateBatch,
  getLogs,
  getOverride,
  getSchedule,
  getTargets,
  listActiveBatches,
  listCombos,
  listWeights,
  restoreLogs,
  saveWeight,
  setOverride,
  updateLog,
  type Batch,
  type Combo,
  type FoodLog,
  type NewLog,
} from "@/lib/log/client";
import { batchPortionByGrams, isWeighed, proteinSuggestions, remaining, roundSnap, slotForTime, SLOTS, sumSnaps, type MealSlot, type WeightPoint } from "@/lib/log/engine";
import { PageHeader } from "@/components/page-header";
import { MacroLine } from "@/components/foods/macro-line";
import { MacroSummary } from "@/components/today/macro-summary";
import { AddLogSheet } from "@/components/today/add-log-sheet";
import { LogEntrySheet } from "@/components/today/log-entry-sheet";
import { WeightCard } from "@/components/today/weight-card";
import { LeftoversCard } from "@/components/today/leftovers-card";
import { useToast } from "@/components/toast";
import { cn } from "@/lib/utils";

const ALWAYS_SHOWN: MealSlot[] = ["breakfast", "lunch", "snack", "dinner"];

export default function TodayPage() {
  const { session, profile } = useSession();
  const uid = session?.user.id;
  const rollover = profile?.day_rollover_hour ?? 3;
  const todayIso = isoDate(logicalDate(new Date(), rollover));
  const [date, setDate] = useState(todayIso);
  const isToday = date === todayIso;

  const [targets, setTargets] = useState<NutritionTarget[]>([]);
  const [schedule, setSchedule] = useState<TrainingDay[]>([]);
  const [override, setOverrideState] = useState<DayType | null>(null);
  const [logs, setLogs] = useState<FoodLog[] | null>(null);
  const [yLogs, setYLogs] = useState<FoodLog[]>([]);
  const [staples, setStaples] = useState<Staple[]>([]);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [combos, setCombos] = useState<Combo[]>([]);
  const [weights, setWeights] = useState<WeightPoint[]>([]);
  const [recent, setRecent] = useState<FoodWithUnits[]>([]);
  const [addSlot, setAddSlot] = useState<MealSlot | null>(null);
  const [addBatch, setAddBatch] = useState<Batch | null>(null);
  const [editing, setEditing] = useState<FoodLog | null>(null);
  const [savingDay, setSavingDay] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const { flash, node: toastNode } = useToast();

  const reloadBatches = useCallback(() => listActiveBatches().then(setBatches).catch(() => {}), []);
  const reloadCombos = useCallback(() => listCombos().then(setCombos).catch(() => {}), []);

  // Things that don't depend on the selected day
  useEffect(() => {
    let cancelled = false;
    const since = addDays(todayIso, -35);
    Promise.all([getTargets(), getSchedule(), getStaples(), listWeights(since), getLogs(addDays(todayIso, -14), todayIso)]).then(async ([t, s, st, w, recentLogs]) => {
      if (cancelled) return;
      setTargets(t);
      setSchedule(s);
      setStaples(st);
      setWeights(w);
      const ids = [...new Set(recentLogs.reverse().map((l) => l.food_id).filter(Boolean) as string[])].slice(0, 12);
      const foods = await getFoodsByIds(ids);
      if (!cancelled) setRecent(foods);
    });
    Promise.resolve().then(() => {
      void reloadBatches();
      void reloadCombos();
    });
    return () => {
      cancelled = true;
    };
  }, [todayIso, reloadBatches, reloadCombos]);

  // The selected day (and the day before, for "repeat yesterday")
  useEffect(() => {
    let cancelled = false;
    Promise.all([getLogs(addDays(date, -1), date), getOverride(date)]).then(([l, o]) => {
      if (cancelled) return;
      setLogs(l.filter((x) => x.log_date === date));
      setYLogs(l.filter((x) => x.log_date !== date));
      setOverrideState(o);
    });
    return () => {
      cancelled = true;
    };
  }, [date]);

  const weekday = parseIso(date).getDay();
  const scheduled: DayType = schedule.find((s) => s.weekday === weekday)?.day_type ?? "standard";
  const dayType: DayType = override ?? scheduled;
  const target = targets.find((t) => t.day_type === dayType) ?? null;
  const eaten = useMemo(() => sumSnaps(logs ?? []), [logs]);
  const left = target ? remaining(target, eaten) : null;

  const suggestions = useMemo(() => {
    if (!left || !isToday) return [];
    return proteinSuggestions(left, [
      ...staples.map((s) => ({ key: `s:${s.id}`, label: s.food.name, grams: Number(s.default_amount_g), macros: macrosFor(s.food, Number(s.default_amount_g)) })),
      ...batches
        .filter(isWeighed)
        .map((b) => ({ key: `b:${b.id}`, label: b.name, grams: 100, macros: batchPortionByGrams(b, 100)!, scalable: true, maxGrams: b.remaining_g })),
    ]);
  }, [left, staples, batches, isToday]);

  async function setDayType(next: DayType) {
    if (!uid || next === dayType) return;
    setSavingDay(true);
    try {
      const value = next === scheduled ? null : next;
      await setOverride(uid, date, value);
      setOverrideState(value);
    } finally {
      setSavingDay(false);
    }
  }

  async function logRows(rows: NewLog[], label: string, opts: { closeSheet?: boolean } = { closeSheet: true }) {
    if (!uid) return;
    try {
      const added = await addLogs(uid, rows);
      setLogs((prev) => [...(prev ?? []), ...added]);
      if (opts.closeSheet) {
        setAddSlot(null);
        setAddBatch(null);
      }
      if (added.some((a) => a.batch_id)) void reloadBatches();
      const kcal = Math.round(sumSnaps(added).kcal);
      flash(`Logged ${label.length > 28 ? label.slice(0, 26) + "…" : label} · ${kcal} kcal`, async () => {
        await deleteLogs(added.map((a) => a.id));
        setLogs((prev) => (prev ?? []).filter((l) => !added.some((a) => a.id === l.id)));
        if (added.some((a) => a.batch_id)) void reloadBatches();
      });
    } catch (e) {
      flash(e instanceof Error ? e.message : "Couldn't log that");
    }
  }

  async function quickStaple(s: Staple) {
    setBusyKey(s.id);
    const g = Number(s.default_amount_g);
    await logRows(
      [{ ...roundSnap(macrosFor(s.food, g)), log_date: date, meal_slot: isToday ? slotForTime() : "snack", kind: "food", food_id: s.food_id, batch_id: null, name: s.food.name, grams: g }],
      s.food.name.split(",")[0],
      { closeSheet: false },
    );
    setBusyKey(null);
  }

  async function removeEntry(e: FoodLog) {
    await deleteLogs([e.id]);
    setLogs((prev) => (prev ?? []).filter((l) => l.id !== e.id));
    setEditing(null);
    if (e.batch_id) void reloadBatches();
    flash(`Deleted ${e.name.split(",")[0]}`, async () => {
      await restoreLogs([e.id]);
      setLogs((prev) => [...(prev ?? []), e].sort((a, b) => a.created_at.localeCompare(b.created_at)));
      if (e.batch_id) void reloadBatches();
    });
  }

  async function saveEntry(e: FoodLog, patch: Partial<FoodLog>) {
    const updated = await updateLog(e.id, patch);
    setLogs((prev) => (prev ?? []).map((l) => (l.id === e.id ? updated : l)));
    setEditing(null);
    if (e.batch_id) void reloadBatches();
    flash("Entry updated");
  }

  function repeatYesterday(slot: MealSlot) {
    const prev = yLogs.filter((l) => l.meal_slot === slot);
    const rows: NewLog[] = prev
      .filter((l) => !l.batch_id || batches.some((b) => b.id === l.batch_id))
      .map((l) => ({
        log_date: date,
        meal_slot: slot,
        kind: l.kind,
        food_id: l.food_id,
        batch_id: l.batch_id,
        combo_id: l.combo_id,
        name: l.name,
        grams: l.grams,
        servings: l.servings,
        display_qty: l.display_qty,
        display_unit: l.display_unit,
        kcal: l.kcal,
        protein_g: l.protein_g,
        carbs_g: l.carbs_g,
        fat_g: l.fat_g,
      }));
    if (rows.length < prev.length) flash("Skipped leftovers that are finished");
    return logRows(rows, `yesterday's ${SLOTS.find((s) => s.id === slot)!.label.toLowerCase()}`, { closeSheet: false });
  }

  async function saveCombo(slot: MealSlot) {
    const items = (logs ?? []).filter((l) => l.meal_slot === slot && l.food_id && l.grams);
    if (!items.length || !uid) return;
    const name = prompt("Name this combo", items.map((i) => i.name.split(",")[0]).join(" + ").slice(0, 60));
    if (!name?.trim()) return;
    await createCombo(uid, name.trim(), slot, items.map((i) => ({ food_id: i.food_id!, grams: i.grams! })), combos.length + 1);
    await reloadCombos();
    flash(`Saved combo “${name.trim()}”`);
  }

  async function onSaveWeight(kg: number | null) {
    if (!uid) return;
    if (kg == null) await deleteWeight(uid, date);
    else await saveWeight(uid, date, kg);
    setWeights(await listWeights(addDays(todayIso, -35)));
    flash(kg == null ? "Weight removed" : `Saved ${kg} kg`);
  }

  const d = parseIso(date);
  const hour = new Date().getHours();
  const greeting = hour < 5 ? "Late night" : hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const title = isToday ? `${greeting}${profile?.display_name ? `, ${profile.display_name}` : ""}` : date === addDays(todayIso, -1) ? "Yesterday" : WEEKDAYS[d.getDay()];
  const slotsShown = SLOTS.filter((s) => ALWAYS_SHOWN.includes(s.id) || logs?.some((l) => l.meal_slot === s.id));

  return (
    <>
      <PageHeader
        title={title}
        subtitle={`${WEEKDAYS[d.getDay()]}, ${d.toLocaleDateString(undefined, { month: "long", day: "numeric" })}`}
        action={
          <div className="flex items-center gap-1">
            <button className="flex size-10 items-center justify-center rounded-full text-muted hover:bg-foreground/5" aria-label="Previous day" onClick={() => setDate(addDays(date, -1))}>
              <ChevronLeft className="size-5" />
            </button>
            {!isToday && (
              <button className="rounded-full px-3 py-1.5 text-sm font-semibold text-brand" onClick={() => setDate(todayIso)}>
                Today
              </button>
            )}
            <button className="flex size-10 items-center justify-center rounded-full text-muted hover:bg-foreground/5 disabled:opacity-30" aria-label="Next day" disabled={isToday} onClick={() => setDate(addDays(date, 1))}>
              <ChevronRight className="size-5" />
            </button>
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0 space-y-4">
          {/* ── Budget ── */}
          <section className="card p-4">
            <div role="radiogroup" aria-label="Day type" className="mb-4 grid grid-cols-2 gap-1 rounded-2xl bg-foreground/5 p-1">
              {(
                [
                  { v: "standard", label: "Standard", icon: Footprints },
                  { v: "high", label: "High-Activity", icon: Dumbbell },
                ] as const
              ).map(({ v, label, icon: Icon }) => (
                <button
                  key={v}
                  role="radio"
                  aria-checked={dayType === v}
                  disabled={!targets.length || savingDay}
                  onClick={() => void setDayType(v)}
                  className={cn("flex min-h-10 items-center justify-center gap-2 rounded-xl text-sm font-semibold transition-all", dayType === v ? "bg-surface text-brand shadow-sm" : "text-muted")}
                >
                  <Icon className="size-4" />
                  {label}
                  {dayType === v && override && <span className="text-[10px] font-normal text-muted">(override)</span>}
                </button>
              ))}
            </div>
            {target ? <MacroSummary eaten={eaten} target={target} /> : <div className="h-32 animate-pulse rounded-2xl bg-foreground/5" />}
          </section>

          {/* ── Staples quick-add ── */}
          {staples.length > 0 && (
            <section aria-label="Quick add">
              <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 md:mx-0 md:px-0">
                {staples.map((s) => (
                  <button
                    key={s.id}
                    onClick={() => quickStaple(s)}
                    disabled={busyKey === s.id}
                    className="flex shrink-0 items-center gap-2 rounded-2xl border border-border bg-surface px-3 py-2 text-left text-sm active:scale-95 disabled:opacity-60"
                  >
                    {busyKey === s.id ? <Loader2 className="size-4 animate-spin text-brand" /> : <Plus className="size-4 text-brand" />}
                    <span>
                      <span className="block max-w-36 truncate font-medium leading-tight">{s.food.name.split(",")[0]}</span>
                      <span className="block text-[11px] text-protein">+{fmtG(macrosFor(s.food, Number(s.default_amount_g)).protein_g)} P</span>
                    </span>
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* ── Meals ── */}
          {logs === null ? (
            <div className="card h-48 animate-pulse" />
          ) : (
            <section className="card divide-y divide-border overflow-hidden">
              {slotsShown.map((s) => {
                const items = logs.filter((l) => l.meal_slot === s.id);
                const sum = sumSnaps(items);
                const yItems = yLogs.filter((l) => l.meal_slot === s.id);
                const comboable = items.filter((l) => l.food_id && l.grams).length >= 2;
                return (
                  <div key={s.id}>
                    <div className="flex items-center gap-2 px-4 pb-1 pt-3">
                      <h3 className="flex-1 text-sm font-semibold">
                        {s.label}
                        {items.length > 0 && <span className="ml-2 text-xs font-normal text-muted tabular-nums">{Math.round(sum.kcal)} kcal · {fmtG(sum.protein_g)} P</span>}
                      </h3>
                      {comboable && (
                        <button className="flex size-9 items-center justify-center rounded-full text-muted hover:bg-foreground/5" aria-label={`Save ${s.label} as combo`} title="Save as combo" onClick={() => saveCombo(s.id)}>
                          <Layers className="size-4" />
                        </button>
                      )}
                      <button className="flex size-9 items-center justify-center rounded-full text-brand hover:bg-brand/10" aria-label={`Add to ${s.label}`} onClick={() => setAddSlot(s.id)}>
                        <Plus className="size-5" />
                      </button>
                    </div>
                    {items.length === 0 ? (
                      yItems.length > 0 ? (
                        <button className="mx-4 mb-3 flex items-center gap-1.5 text-xs font-medium text-brand" onClick={() => repeatYesterday(s.id)}>
                          <Repeat className="size-3.5" /> Repeat yesterday&apos;s ({yItems.length} item{yItems.length === 1 ? "" : "s"}, {Math.round(sumSnaps(yItems).kcal)} kcal)
                        </button>
                      ) : (
                        <p className="px-4 pb-3 text-xs text-muted">Nothing yet</p>
                      )
                    ) : (
                      <ul className="pb-1">
                        {items.map((l) => (
                          <li key={l.id}>
                            <button className="flex w-full items-center gap-3 px-4 py-2 text-left active:bg-foreground/5" onClick={() => setEditing(l)}>
                              <div className="min-w-0 flex-1">
                                <p className="truncate text-sm">{l.name}</p>
                                <p className="text-xs text-muted tabular-nums">
                                  {amountLabel(l)}
                                  {l.kind === "quick" && "quick add"}
                                  {l.kind === "batch" && " · leftovers"}
                                </p>
                              </div>
                              <span className="shrink-0 text-right text-xs tabular-nums">
                                <span className="block font-semibold">{Math.round(l.kcal)}</span>
                                <span className="block text-protein">{fmtG(l.protein_g)} P</span>
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                );
              })}
              <button className="flex w-full items-center justify-center gap-2 py-3 text-sm font-semibold text-brand" onClick={() => setAddSlot(isToday ? slotForTime() : "snack")}>
                <Plus className="size-4" /> Add food
              </button>
            </section>
          )}
        </div>

        <div className="min-w-0 space-y-4">
          {/* ── Hit my protein ── */}
          {suggestions.length > 0 && left && (
            <section className="card p-4">
              <h2 className="flex items-center gap-2 text-sm font-semibold">
                <Sparkles className="size-4 text-protein" /> Hit my protein
              </h2>
              <p className="mt-0.5 text-xs text-muted">
                {Math.round(left.protein_g)} g to go with {Math.max(0, Math.round(left.kcal))} kcal left
              </p>
              <ul className="mt-3 space-y-2">
                {suggestions.map((o) => (
                  <li key={o.key}>
                    <button
                      className="flex w-full items-center gap-3 rounded-xl border border-border px-3 py-2 text-left active:bg-foreground/5 disabled:opacity-60"
                      disabled={busyKey === o.key}
                      onClick={async () => {
                        setBusyKey(o.key);
                        const [kind, id] = o.key.split(":");
                        const staple = kind === "s" ? staples.find((s) => s.id === id) : undefined;
                        await logRows(
                          [
                            {
                              ...roundSnap(o.macros),
                              log_date: date,
                              meal_slot: slotForTime(),
                              kind: kind === "s" ? "food" : "batch",
                              food_id: staple?.food_id ?? null,
                              batch_id: kind === "b" ? id : null,
                              name: o.label,
                              grams: o.grams,
                            },
                          ],
                          o.label.split(",")[0],
                          { closeSheet: false },
                        );
                        setBusyKey(null);
                      }}
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{o.label.split(",")[0]}</p>
                        <p className="text-xs text-muted">
                          {round(o.grams)} g · <MacroLine m={o.macros} />
                        </p>
                      </div>
                      <span className={cn("shrink-0 text-xs font-semibold", o.fits ? "text-protein" : "text-amber-600")}>{o.fits ? `+${Math.round(o.macros.protein_g)} g` : "over kcal"}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <LeftoversCard
            batches={batches}
            onLog={(b) => {
              setAddBatch(b);
              setAddSlot(isToday ? slotForTime() : "snack");
            }}
            onFreeze={async (b) => {
              await updateBatch(b.id, { location: "freezer", expires_on: addDays(isoDate(new Date()), 60) });
              await reloadBatches();
              flash(`${b.name} moved to the freezer`);
            }}
            onFinish={async (b) => {
              await finishBatch(b.id);
              await reloadBatches();
              flash(`${b.name} finished`);
            }}
          />

          <WeightCard date={date} points={weights} goalKg={profile?.goal_weight_kg ? Number(profile.goal_weight_kg) : null} onSave={onSaveWeight} />

          {staples.length === 0 && (
            <p className="card flex items-start gap-2 p-4 text-xs text-muted">
              <Star className="mt-0.5 size-4 shrink-0 text-brand" /> Star foods on the Foods screen to get one-tap quick-add buttons here.
            </p>
          )}
        </div>
      </div>

      <AddLogSheet
        open={addSlot !== null}
        slot={addSlot ?? "snack"}
        date={date}
        initialBatch={addBatch}
        staples={staples}
        recentFoods={recent}
        batches={batches}
        combos={combos}
        onClose={() => {
          setAddSlot(null);
          setAddBatch(null);
        }}
        onLog={(rows, label) => logRows(rows, label)}
        onDeleteCombo={async (c) => {
          await deleteCombo(c.id);
          await reloadCombos();
          flash("Combo deleted");
        }}
      />
      <LogEntrySheet entry={editing} onClose={() => setEditing(null)} onSave={saveEntry} onDelete={removeEntry} />
      {toastNode}
    </>
  );
}

function amountLabel(l: FoodLog): string {
  if (l.display_qty && l.display_unit) return `${round(l.display_qty, 2)} ${l.display_unit} · ${round(l.grams ?? 0)} g`;
  if (l.grams) return `${round(l.grams)} g`;
  if (l.servings) return `${round(l.servings, 2)} serving${l.servings === 1 ? "" : "s"}`;
  return "";
}
