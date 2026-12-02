"use client";

import { useEffect, useRef, useState } from "react";
import { addDays, parseIso, WEEKDAYS } from "@/lib/dates";
import type { WeightPoint } from "@/lib/progress/engine";
import { cn } from "@/lib/utils";

// Small hand-rolled SVG charts (no chart library: keeps the bundle and the PWA cache small).
// One measure per chart, recessive grid, hover/tap tooltip on every point or bar.

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayNum = (iso: string) => Math.round(parseIso(iso).getTime() / 86_400_000);
export const shortDate = (iso: string) => `${parseIso(iso).getDate()} ${MON[parseIso(iso).getMonth()]}`;

function niceTicks(min: number, max: number, count = 4): number[] {
  const span = Math.max(max - min, 0.5);
  const raw = span / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) out.push(Math.round(v * 100) / 100);
  return out;
}

/**
 * Weigh-ins as dots, the 7-day average as the line, the goal as a dashed rule, and (when on track) a dashed
 * projection from the latest average to the goal date.
 */
export function WeightChart({
  points,
  trend,
  goalKg,
  from,
  to,
  projection,
}: {
  points: WeightPoint[];
  trend: WeightPoint[];
  goalKg: number | null;
  from: string;
  to: string;
  projection: { date: string; kg: number } | null;
}) {
  // draw at the real width so the axis text stays legible on a phone
  const box = useRef<HTMLElement>(null);
  const [W, setW] = useState(640);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(260, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const H = W < 480 ? 200 : 240;
  const pad = { l: 34, r: 8, t: 12, b: 24 };
  const [hover, setHover] = useState<number | null>(null);
  const svg = useRef<SVGSVGElement>(null);

  const end = projection && projection.date > to ? projection.date : to;
  const x0 = dayNum(from);
  const x1 = Math.max(dayNum(end), x0 + 1);
  const vals = [...points.map((p) => p.kg), ...trend.map((p) => p.kg), ...(goalKg != null ? [goalKg] : [])];
  const lo = Math.floor(Math.min(...vals) - 0.5);
  const hi = Math.ceil(Math.max(...vals) + 0.5);
  const X = (iso: string) => pad.l + ((dayNum(iso) - x0) / (x1 - x0)) * (W - pad.l - pad.r);
  const Y = (kg: number) => pad.t + ((hi - kg) / (hi - lo || 1)) * (H - pad.t - pad.b);
  const ticks = niceTicks(lo, hi);
  const nx = W < 480 ? 3 : 5;
  const xTicks = Array.from({ length: nx }, (_, i) => addDays(from, Math.round(((x1 - x0) * i) / (nx - 1))));
  const line = trend.map((p, i) => `${i ? "L" : "M"}${X(p.date).toFixed(1)},${Y(p.kg).toFixed(1)}`).join("");
  const last = trend.at(-1);

  function onMove(e: React.PointerEvent) {
    const r = svg.current?.getBoundingClientRect();
    if (!r || !points.length) return;
    const x = ((e.clientX - r.left) / r.width) * W;
    let best = 0;
    points.forEach((p, i) => Math.abs(X(p.date) - x) < Math.abs(X(points[best].date) - x) && (best = i));
    setHover(best);
  }

  const hp = hover != null ? points[hover] : null;
  const ht = hp ? trend.find((t) => t.date === hp.date) : null;

  return (
    <figure ref={box} className="relative">
      <svg
        ref={svg}
        viewBox={`0 0 ${W} ${H}`}
        className="w-full touch-pan-y select-none"
        role="img"
        aria-label={`Weight from ${shortDate(from)} to ${shortDate(to)}${last ? `, 7-day average now ${last.kg} kg` : ""}`}
        onPointerMove={onMove}
        onPointerDown={onMove}
        onPointerLeave={() => setHover(null)}
      >
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={W - pad.r} y1={Y(t)} y2={Y(t)} className="stroke-border" strokeWidth={1} />
            <text x={pad.l - 6} y={Y(t) + 4} textAnchor="end" className="fill-muted text-[11px] tabular-nums">
              {t}
            </text>
          </g>
        ))}
        {xTicks.map((d, i) => (
          <text key={d + i} x={X(d)} y={H - 6} textAnchor={i === 0 ? "start" : i === nx - 1 ? "end" : "middle"} className="fill-muted text-[11px]">
            {shortDate(d)}
          </text>
        ))}
        {goalKg != null && goalKg >= lo && goalKg <= hi && (
          <g>
            <line x1={pad.l} x2={W - pad.r} y1={Y(goalKg)} y2={Y(goalKg)} className="stroke-emerald-600 dark:stroke-emerald-400" strokeWidth={1.5} strokeDasharray="5 4" />
            <text x={W - pad.r} y={Y(goalKg) - 5} textAnchor="end" className="fill-muted text-[11px]">
              Goal {goalKg} kg
            </text>
          </g>
        )}
        {projection && last && (
          <line x1={X(last.date)} y1={Y(last.kg)} x2={X(projection.date)} y2={Y(projection.kg)} className="stroke-brand" strokeWidth={2} strokeDasharray="2 5" strokeLinecap="round" opacity={0.7} />
        )}
        {points.map((p, i) => (
          <circle key={p.date} cx={X(p.date)} cy={Y(p.kg)} r={hover === i ? 5 : 3.5} className="fill-muted/60 stroke-surface" strokeWidth={1.5} />
        ))}
        {trend.length > 1 && <path d={line} fill="none" className="stroke-brand" strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" />}
        {last && <circle cx={X(last.date)} cy={Y(last.kg)} r={5} className="fill-brand stroke-surface" strokeWidth={2} />}
        {hp && <line x1={X(hp.date)} x2={X(hp.date)} y1={pad.t} y2={H - pad.b} className="stroke-foreground/30" strokeWidth={1} />}
      </svg>
      {hp && (
        <div
          className="pointer-events-none absolute top-1 rounded-xl border border-border bg-surface px-3 py-2 text-xs shadow-lg"
          style={{
            left: `${Math.min(70, Math.max(2, (X(hp.date) / W) * 100 - 15))}%`,
          }}
        >
          <p className="font-semibold">{shortDate(hp.date)}</p>
          <p className="tabular-nums">Weighed {hp.kg} kg</p>
          {ht && <p className="tabular-nums text-muted">7-day avg {ht.kg} kg</p>}
        </div>
      )}
      <figcaption className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
        <span className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-full bg-muted/60" /> Weigh-in
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-0.5 w-4 rounded bg-brand" /> 7-day average
        </span>
        {goalKg != null && (
          <span className="flex items-center gap-1.5">
            <span className="w-4 border-t-2 border-dashed border-emerald-600 dark:border-emerald-400" /> Goal
          </span>
        )}
        {projection && (
          <span className="flex items-center gap-1.5">
            <span className="w-4 border-t-2 border-dotted border-brand" /> At this rate
          </span>
        )}
      </figcaption>
    </figure>
  );
}

/** One bar per day with that day's target as a tick. Days with nothing logged show an empty slot. */
export function DayBars({
  days,
  label,
  unit,
  barClass,
}: {
  days: {
    date: string;
    value: number | null;
    target: number | null;
    good: boolean;
  }[];
  label: string;
  unit: string;
  barClass: string;
}) {
  const W = 320;
  const H = 130;
  const pad = { l: 4, r: 4, t: 14, b: 22 };
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...days.map((d) => Math.max(d.value ?? 0, d.target ?? 0))) * 1.08;
  const slot = (W - pad.l - pad.r) / 7;
  const bw = Math.min(26, slot - 10);
  const Y = (v: number) => pad.t + (1 - v / max) * (H - pad.t - pad.b);
  const h = hover != null ? days[hover] : null;

  return (
    <figure className="relative">
      <figcaption className="mb-1 text-xs font-semibold text-muted">{label}</figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full select-none" role="img" aria-label={`${label} per day`} onPointerLeave={() => setHover(null)}>
        <line x1={pad.l} x2={W - pad.r} y1={H - pad.b} y2={H - pad.b} className="stroke-border" />
        {days.map((d, i) => {
          const cx = pad.l + slot * i + slot / 2;
          const top = d.value != null ? Y(d.value) : H - pad.b;
          return (
            <g key={d.date} onPointerEnter={() => setHover(i)} onPointerDown={() => setHover(i)}>
              <rect x={cx - slot / 2} y={pad.t - 10} width={slot} height={H - pad.t} fill="transparent" />
              {d.value != null && d.value > 0 && (
                <path
                  d={`M${cx - bw / 2},${H - pad.b} V${top + 4} q0,-4 4,-4 H${cx + bw / 2 - 4} q4,0 4,4 V${H - pad.b} Z`}
                  className={cn(barClass, !d.good && "opacity-45", hover === i && "opacity-100")}
                />
              )}
              {d.value == null && <rect x={cx - bw / 2} y={H - pad.b - 3} width={bw} height={3} rx={1.5} className="fill-border" />}
              {d.target != null && <line x1={cx - bw / 2 - 4} x2={cx + bw / 2 + 4} y1={Y(d.target)} y2={Y(d.target)} className="stroke-foreground" strokeWidth={2} strokeLinecap="round" />}
              <text x={cx} y={H - 6} textAnchor="middle" className="fill-muted text-[11px]">
                {WEEKDAYS[parseIso(d.date).getDay()].slice(0, 1)}
              </text>
            </g>
          );
        })}
      </svg>
      {h && (
        <div
          className="pointer-events-none absolute top-5 z-10 whitespace-nowrap rounded-xl border border-border bg-surface px-3 py-2 text-xs shadow-lg"
          style={{
            left: `${Math.min(62, Math.max(0, (hover! / 7) * 100 - 10))}%`,
          }}
        >
          <p className="font-semibold">
            {WEEKDAYS[parseIso(h.date).getDay()].slice(0, 3)} {shortDate(h.date)}
          </p>
          <p className="tabular-nums">{h.value != null ? `${Math.round(h.value)} ${unit}` : "Nothing logged"}</p>
          {h.target != null && (
            <p className="tabular-nums text-muted">
              Target {Math.round(h.target)} {unit}
            </p>
          )}
        </div>
      )}
    </figure>
  );
}
