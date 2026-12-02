// Progress maths: weight trend, goal projection and the weekly report. Pure, so it's unit-tested.
import { addDays, parseIso } from "../dates";
import type { DayType } from "../types";

export interface WeightPoint {
  date: string;
  kg: number;
}

const dayNum = (iso: string) => Math.round(parseIso(iso).getTime() / 86_400_000);
const r2 = (n: number) => Math.round(n * 100) / 100;

/** For each weigh-in, the average of the weigh-ins in the `days` days ending that day (smooths out water weight). */
export function movingAverage(points: WeightPoint[], days = 7): WeightPoint[] {
  const sorted = [...points].sort((a, b) => a.date.localeCompare(b.date));
  return sorted.map((p) => {
    const from = addDays(p.date, -(days - 1));
    const win = sorted.filter((q) => q.date >= from && q.date <= p.date);
    return {
      date: p.date,
      kg: r2(win.reduce((s, q) => s + Number(q.kg), 0) / win.length),
    };
  });
}

/** Least-squares slope over the last `days` days, in kg per day. Pass raw weigh-ins (a moving average lags). Needs ≥ 2 points spanning ≥ 5 days. */
export function trendSlope(trend: WeightPoint[], asOf: string, days = 28): number | null {
  const from = addDays(asOf, -days);
  const pts = trend.filter((p) => p.date >= from && p.date <= asOf).map((p) => ({ x: dayNum(p.date), y: Number(p.kg) }));
  if (pts.length < 2 || pts.at(-1)!.x - pts[0].x < 5) return null;
  const mx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
  const my = pts.reduce((s, p) => s + p.y, 0) / pts.length;
  const sxx = pts.reduce((s, p) => s + (p.x - mx) ** 2, 0);
  if (!sxx) return null;
  return pts.reduce((s, p) => s + (p.x - mx) * (p.y - my), 0) / sxx;
}

export type Projection = { kind: "reached" } | { kind: "date"; date: string; weeks: number } | { kind: "flat" } | { kind: "away" } | { kind: "unknown" };

/**
 * When the trend reaches the goal at its current rate. "flat" when it's moving slower than 50 g a week,
 * "away" when it's heading the wrong way, and nothing more than two years out.
 */
export function projectGoal(currentKg: number | null, slopePerDay: number | null, goalKg: number | null, today: string): Projection {
  if (currentKg == null || goalKg == null) return { kind: "unknown" };
  const gap = goalKg - currentKg;
  if (Math.abs(gap) < 0.2) return { kind: "reached" };
  if (slopePerDay == null) return { kind: "unknown" };
  if (Math.abs(slopePerDay * 7) < 0.05) return { kind: "flat" };
  if (Math.sign(slopePerDay) !== Math.sign(gap)) return { kind: "away" };
  const days = Math.ceil(gap / slopePerDay);
  if (days > 730) return { kind: "flat" };
  return {
    kind: "date",
    date: addDays(today, days),
    weeks: Math.round((days / 7) * 10) / 10,
  };
}

// ── Weekly report ────────────────────────────────────────────

export interface DayTotals {
  kcal: number;
  protein_g: number;
}

export interface DayTarget extends DayTotals {
  dayType: DayType;
}

export interface ReportDay {
  date: string;
  dayType: DayType;
  target: DayTotals | null;
  eaten: DayTotals | null; // null = nothing logged
  proteinHit: boolean;
  kcalOk: boolean; // within ±10% of target
}

export interface TypeAdherence {
  dayType: DayType;
  days: number;
  logged: number;
  avgKcal: number | null;
  avgProtein: number | null;
  targetKcal: number | null;
  targetProtein: number | null;
  kcalOk: number;
  proteinHit: number;
}

export interface WeeklyReport {
  days: ReportDay[];
  logged: number;
  avgKcal: number | null;
  avgProtein: number | null;
  avgTargetKcal: number | null;
  avgTargetProtein: number | null;
  proteinHit: number;
  kcalOk: number;
  byType: TypeAdherence[];
}

/** Protein counts as hit within 5 g of target (rounding on labels); calories are "on target" within ±10%. */
export const PROTEIN_SLACK_G = 5;
export const KCAL_BAND = 0.1;

const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((s, x) => s + x, 0) / xs.length) : null);

/**
 * Averages are over the days you logged anything (a day you forgot to log isn't a 0-calorie day).
 * Days that haven't happened yet are left out.
 */
export function weeklyReport(dates: string[], today: string, eaten: Map<string, DayTotals>, targetFor: (date: string) => DayTarget | null, dayTypeFor: (date: string) => DayType): WeeklyReport {
  const days: ReportDay[] = dates
    .filter((d) => d <= today)
    .map((date) => {
      const t = targetFor(date);
      const e = eaten.get(date) ?? null;
      const target = t ? { kcal: t.kcal, protein_g: t.protein_g } : null;
      return {
        date,
        dayType: t?.dayType ?? dayTypeFor(date),
        target,
        eaten: e,
        proteinHit: !!(e && target && e.protein_g >= target.protein_g - PROTEIN_SLACK_G),
        kcalOk: !!(e && target && Math.abs(e.kcal - target.kcal) <= target.kcal * KCAL_BAND),
      };
    });
  const logged = days.filter((d) => d.eaten);
  const byType = (["standard", "high"] as DayType[])
    .map((dayType): TypeAdherence => {
      const all = days.filter((d) => d.dayType === dayType);
      const lg = all.filter((d) => d.eaten);
      return {
        dayType,
        days: all.length,
        logged: lg.length,
        avgKcal: avg(lg.map((d) => d.eaten!.kcal)),
        avgProtein: avg(lg.map((d) => d.eaten!.protein_g)),
        targetKcal: avg(all.filter((d) => d.target).map((d) => d.target!.kcal)),
        targetProtein: avg(all.filter((d) => d.target).map((d) => d.target!.protein_g)),
        kcalOk: lg.filter((d) => d.kcalOk).length,
        proteinHit: lg.filter((d) => d.proteinHit).length,
      };
    })
    .filter((t) => t.days > 0);
  return {
    days,
    logged: logged.length,
    avgKcal: avg(logged.map((d) => d.eaten!.kcal)),
    avgProtein: avg(logged.map((d) => d.eaten!.protein_g)),
    avgTargetKcal: avg(logged.filter((d) => d.target).map((d) => d.target!.kcal)),
    avgTargetProtein: avg(logged.filter((d) => d.target).map((d) => d.target!.protein_g)),
    proteinHit: logged.filter((d) => d.proteinHit).length,
    kcalOk: logged.filter((d) => d.kcalOk).length,
    byType,
  };
}
