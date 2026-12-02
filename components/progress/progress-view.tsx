"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useLiveQuery } from "dexie-react-hooks";
import { ChevronLeft, ChevronRight, Dumbbell, Scale, Sofa, Target, TrendingDown, TrendingUp } from "lucide-react";
import { useSession } from "@/lib/auth/session-provider";
import { addDays, isoDate, logicalDate, parseIso } from "@/lib/dates";
import { ensureLogsLoaded, getLogs, getSchedule, getTargets, listOverrides, listWeights } from "@/lib/log/client";
import { weekDays, weekStart } from "@/lib/plan/engine";
import { movingAverage, projectGoal, trendSlope, weeklyReport, type DayTotals } from "@/lib/progress/engine";
import type { DayType } from "@/lib/types";
import { cn } from "@/lib/utils";
import { DayBars, shortDate, WeightChart } from "./charts";

const RANGES = [
  { days: 30, label: "1 month" },
  { days: 90, label: "3 months" },
  { days: 180, label: "6 months" },
];

export function ProgressView() {
  const { profile } = useSession();
  const today = isoDate(logicalDate(new Date(), profile?.day_rollover_hour ?? 3));
  const goalKg = profile?.goal_weight_kg ? Number(profile.goal_weight_kg) : null;
  return (
    <div className="space-y-4">
      <WeightSection today={today} goalKg={goalKg} />
      <WeekSection today={today} />
    </div>
  );
}

// ── Weight ───────────────────────────────────────────────────

function WeightSection({ today, goalKg }: { today: string; goalKg: number | null }) {
  const [range, setRange] = useState(90);
  const from = addDays(today, -range);
  // a week of extra history so the first moving-average points are real averages; 4 more weeks for the slope
  const all = useLiveQuery(() => listWeights(addDays(today, -Math.max(range, 28) - 7)), [today, range]);

  const view = useMemo(() => {
    if (!all) return null;
    const trendAll = movingAverage(all);
    // fit the raw weigh-ins: the moving average lags and flattens the rate while history is short
    const slope = trendSlope(all, today);
    const current = trendAll.at(-1)?.kg ?? null;
    const proj = projectGoal(current, slope, goalKg, today);
    // draw the projection, but don't squash the chart for a goal months away
    let line: { date: string; kg: number } | null = null;
    const last = trendAll.at(-1);
    if (proj.kind === "date" && last && slope) {
      const firstInRange = all.find((p) => p.date >= from)?.date ?? today;
      const span = (parseIso(today).getTime() - parseIso(firstInRange).getTime()) / 86_400_000;
      const cap = addDays(today, Math.round(Math.min(range / 3, Math.max(14, span))));
      const date = proj.date < cap ? proj.date : cap;
      const days = (parseIso(date).getTime() - parseIso(last.date).getTime()) / 86_400_000;
      line = { date, kg: Math.round((last.kg + slope * days) * 100) / 100 };
    }
    return {
      points: all.filter((p) => p.date >= from),
      trend: trendAll.filter((p) => p.date >= from),
      perWeek: slope != null ? Math.round(slope * 7 * 100) / 100 : null,
      current,
      proj,
      line,
      first: trendAll.find((p) => p.date >= from) ?? null,
      // start the axis at the first weigh-in in range (not months of empty chart), but show at least two weeks
      axisFrom: axisStart(all, from, today),
    };
  }, [all, today, goalKg, range, from]);

  const toGo = view?.current != null && goalKg != null ? Math.round((view.current - goalKg) * 10) / 10 : null;
  const change = view?.first && view.current != null ? Math.round((view.current - view.first.kg) * 10) / 10 : null;

  return (
    <section className="card p-4 md:p-5">
      <header className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-semibold">
          <Scale className="size-4 text-muted" /> Weight
        </h2>
        <div role="radiogroup" aria-label="Range" className="flex gap-1 rounded-xl bg-foreground/5 p-1 text-xs font-semibold">
          {RANGES.map((r) => (
            <button
              key={r.days}
              role="radio"
              aria-checked={range === r.days}
              onClick={() => setRange(r.days)}
              className={cn("min-h-10 rounded-lg px-2.5", range === r.days ? "bg-surface text-brand shadow-sm" : "text-muted")}
            >
              {r.label}
            </button>
          ))}
        </div>
      </header>

      {!view ? (
        <div className="h-60 animate-pulse rounded-2xl bg-foreground/5" />
      ) : view.points.length === 0 ? (
        <p className="rounded-2xl bg-foreground/[0.04] p-4 text-sm text-muted">
          No weigh-ins in this range yet. Log one each morning on the{" "}
          <Link href="/today" className="font-semibold text-brand">
            Today
          </Link>{" "}
          screen: the 7-day average smooths out the day-to-day water swings.
        </p>
      ) : (
        <>
          <dl className="mb-4 grid grid-cols-3 gap-2 text-center">
            <Stat label="7-day avg" value={view.current != null ? `${view.current}` : "–"} unit="kg" />
            <Stat
              label={view.first ? `Since ${shortDate(view.first.date)}` : "Change"}
              value={change != null ? `${change > 0 ? "+" : ""}${change}` : "–"}
              unit="kg"
              icon={change != null && change !== 0 ? (change < 0 ? TrendingDown : TrendingUp) : undefined}
            />
            <Stat label="To goal" value={toGo != null ? `${Math.abs(toGo)}` : "–"} unit={toGo != null ? (toGo > 0 ? "kg to lose" : toGo < 0 ? "kg to gain" : "kg") : ""} />
          </dl>
          <WeightChart points={view.points} trend={view.trend} goalKg={goalKg} from={view.axisFrom} to={today} projection={view.line} />
          <p className="mt-3 flex items-start gap-2 rounded-2xl bg-foreground/[0.04] px-4 py-3 text-sm">
            <Target className="mt-0.5 size-4 shrink-0 text-brand" />
            <span>{projectionText(view.proj, view.perWeek, goalKg)}</span>
          </p>
        </>
      )}
    </section>
  );
}

/** The first weigh-in in range minus a couple of days, kept within [from, today − 14 days]. */
function axisStart(all: { date: string }[], from: string, today: string): string {
  const first = all.find((p) => p.date >= from)?.date;
  const start = first ? addDays(first, -2) : from;
  const latest = addDays(today, -14);
  return start < from ? from : start > latest ? latest : start;
}

function projectionText(p: ReturnType<typeof projectGoal>, perWeek: number | null, goalKg: number | null): string {
  const rate = perWeek != null ? `${perWeek > 0 ? "+" : "−"}${Math.abs(perWeek)} kg a week` : "";
  switch (p.kind) {
    case "reached":
      return `You're at your goal of ${goalKg} kg. Nice. Hold it here.`;
    case "date":
      return `At ${rate} (last 4 weeks), you'd reach ${goalKg} kg around ${shortDate(p.date)}: about ${Math.round(p.weeks)} week${Math.round(p.weeks) === 1 ? "" : "s"}.`;
    case "flat":
      return `The trend is about flat (${rate || "under 50 g a week"}), so there's no goal date yet. A small, steady calorie gap moves it.`;
    case "away":
      return `The trend is moving away from ${goalKg} kg (${rate}). Check the weekly report below for where the calories are going.`;
    default:
      return goalKg == null ? "Set a goal weight to see a projected date." : "A week or so of weigh-ins and you'll see a projected goal date here.";
  }
}

function Stat({ label, value, unit, icon: Icon }: { label: string; value: string; unit: string; icon?: typeof Scale }) {
  return (
    <div className="rounded-2xl bg-foreground/[0.04] px-2 py-2.5">
      <dt className="text-[11px] text-muted">{label}</dt>
      <dd className="mt-0.5 flex items-center justify-center gap-1 text-lg font-bold tabular-nums leading-tight">
        {Icon && <Icon className="size-4 text-muted" />}
        {value}
      </dd>
      <dd className="text-[11px] text-muted">{unit}</dd>
    </div>
  );
}

// ── Weekly report ────────────────────────────────────────────

function WeekSection({ today }: { today: string }) {
  const [offset, setOffset] = useState(0);
  const start = weekStart(addDays(today, offset * 7));
  const dates = weekDays(start);
  const end = dates[6];

  useEffect(() => {
    void ensureLogsLoaded(start);
  }, [start]);

  const data = useLiveQuery(async () => {
    const [logs, targets, schedule, overrides] = await Promise.all([getLogs(start, end), getTargets(), getSchedule(), listOverrides(start, end)]);
    return { logs, targets, schedule, overrides };
  }, [start, end]);

  const report = useMemo(() => {
    if (!data) return null;
    const eaten = new Map<string, DayTotals>();
    for (const l of data.logs) {
      const t = eaten.get(l.log_date) ?? { kcal: 0, protein_g: 0 };
      eaten.set(l.log_date, {
        kcal: t.kcal + Number(l.kcal),
        protein_g: t.protein_g + Number(l.protein_g),
      });
    }
    const dayType = (d: string): DayType => data.overrides[d] ?? data.schedule.find((s) => s.weekday === parseIso(d).getDay())?.day_type ?? "standard";
    const targetFor = (d: string) => {
      const t = data.targets.find((x) => x.day_type === dayType(d));
      return t
        ? {
            dayType: dayType(d),
            kcal: Number(t.kcal),
            protein_g: Number(t.protein_g),
          }
        : null;
    };
    return weeklyReport(dates, today, eaten, targetFor, dayType);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, start, today]);

  const label = offset === 0 ? "This week" : offset === -1 ? "Last week" : `${shortDate(start)} – ${shortDate(end)}`;
  const bars = (key: "kcal" | "protein_g") =>
    dates.map((d) => {
      const r = report?.days.find((x) => x.date === d);
      return {
        date: d,
        value: r?.eaten ? r.eaten[key] : null,
        target: r?.target ? r.target[key] : null,
        good: key === "kcal" ? !!r?.kcalOk : !!r?.proteinHit,
      };
    });

  return (
    <section className="card p-4 md:p-5">
      <header className="mb-3 flex items-center justify-between gap-2">
        <h2 className="font-semibold">Weekly report</h2>
        <div className="flex items-center gap-1">
          <button className="flex size-11 items-center justify-center rounded-full text-muted hover:bg-foreground/5" aria-label="Previous week" onClick={() => setOffset((o) => o - 1)}>
            <ChevronLeft className="size-5" />
          </button>
          <span className="min-w-24 text-center text-sm font-medium">{label}</span>
          <button
            className="flex size-11 items-center justify-center rounded-full text-muted hover:bg-foreground/5 disabled:opacity-30"
            aria-label="Next week"
            disabled={offset >= 0}
            onClick={() => setOffset((o) => Math.min(0, o + 1))}
          >
            <ChevronRight className="size-5" />
          </button>
        </div>
      </header>

      {!report ? (
        <div className="h-48 animate-pulse rounded-2xl bg-foreground/5" />
      ) : report.days.length === 0 ? (
        <p className="text-sm text-muted">This week hasn&apos;t started yet.</p>
      ) : report.logged === 0 ? (
        <p className="rounded-2xl bg-foreground/[0.04] p-4 text-sm text-muted">Nothing logged {offset === 0 ? "yet this week" : "that week"}.</p>
      ) : (
        <div className="space-y-5">
          <dl className="grid grid-cols-3 gap-2 text-center">
            <Stat label="Avg calories" value={fmt(report.avgKcal)} unit={report.avgTargetKcal ? `of ${fmt(report.avgTargetKcal)} kcal` : "kcal"} />
            <Stat label="Avg protein" value={fmt(report.avgProtein)} unit={report.avgTargetProtein ? `of ${report.avgTargetProtein} g` : "g"} />
            <Stat label="Protein hit" value={`${report.proteinHit}/${report.logged}`} unit={`logged day${report.logged === 1 ? "" : "s"}`} />
          </dl>

          <div className="grid gap-4 sm:grid-cols-2">
            <DayBars days={bars("kcal")} label="Calories · bar = eaten, line = target" unit="kcal" barClass="fill-brand" />
            <DayBars days={bars("protein_g")} label="Protein · bar = eaten, line = target" unit="g" barClass="fill-protein" />
          </div>
          <p className="-mt-2 text-xs text-muted">Faded bars missed the mark (protein more than 5 g short, or calories more than 10% off). Averages count only days with something logged.</p>

          <div>
            <h3 className="mb-2 text-sm font-semibold">By day type</h3>
            <div className="overflow-hidden rounded-2xl border border-border">
              <table className="w-full text-sm">
                <thead className="bg-foreground/[0.04] text-xs text-muted">
                  <tr>
                    <th className="px-3 py-2 text-left font-medium">Day</th>
                    <th className="px-2 py-2 text-right font-medium">Avg kcal</th>
                    <th className="px-2 py-2 text-right font-medium">Avg protein</th>
                    <th className="px-3 py-2 text-right font-medium">On target</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {report.byType.map((t) => (
                    <tr key={t.dayType}>
                      <td className="px-3 py-2.5">
                        <span className="flex items-center gap-1.5 font-medium">
                          {t.dayType === "high" ? <Dumbbell className="size-4 text-muted" /> : <Sofa className="size-4 text-muted" />}
                          {t.dayType === "high" ? (
                            <>
                              High
                              <span className="hidden sm:inline">-activity</span>
                            </>
                          ) : (
                            "Standard"
                          )}
                        </span>
                        <span className="text-xs text-muted">
                          {t.logged}/{t.days} logged
                        </span>
                      </td>
                      <td className="px-2 py-2.5 text-right tabular-nums">
                        {fmt(t.avgKcal)}
                        {t.targetKcal != null && <span className="block whitespace-nowrap text-xs text-muted">of {fmt(t.targetKcal)}</span>}
                      </td>
                      <td className="px-2 py-2.5 text-right tabular-nums">
                        {t.avgProtein != null ? `${t.avgProtein} g` : "–"}
                        {t.targetProtein != null && <span className="block whitespace-nowrap text-xs text-muted">of {t.targetProtein} g</span>}
                      </td>
                      <td className="px-3 py-2.5 text-right text-xs tabular-nums">
                        {t.logged ? (
                          <>
                            <span className="block whitespace-nowrap">
                              Protein {t.proteinHit}/{t.logged}
                            </span>
                            <span className="block whitespace-nowrap text-muted">
                              kcal {t.kcalOk}/{t.logged}
                            </span>
                          </>
                        ) : (
                          "–"
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

const fmt = (n: number | null) => (n == null ? "–" : Math.round(n).toLocaleString());
