"use client";

import { useEffect, useState } from "react";
import { Dumbbell, Footprints, Loader2 } from "lucide-react";
import { useSession } from "@/lib/auth/session-provider";
import { getSupabase } from "@/lib/supabase/client";
import { isoDate, logicalDate, WEEKDAYS } from "@/lib/dates";
import type { DayType, NutritionTarget, TrainingDay } from "@/lib/types";
import { PageHeader } from "@/components/page-header";
import { cn } from "@/lib/utils";

export default function TodayPage() {
  const { session, profile } = useSession();
  const rollover = profile?.day_rollover_hour ?? 3;
  const today = logicalDate(new Date(), rollover);
  const todayIso = isoDate(today);

  const [targets, setTargets] = useState<NutritionTarget[]>([]);
  const [schedule, setSchedule] = useState<TrainingDay | null>(null);
  const [override, setOverride] = useState<DayType | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);

  const weekday = today.getDay();
  useEffect(() => {
    let cancelled = false;
    const sb = getSupabase();
    Promise.all([
      sb.from("nutrition_targets").select("*").is("deleted_at", null),
      sb.from("training_schedule").select("*").eq("weekday", weekday).is("deleted_at", null).maybeSingle(),
      sb.from("day_overrides").select("*").eq("date", todayIso).is("deleted_at", null).maybeSingle(),
    ]).then(([t, s, o]) => {
      if (cancelled) return;
      setTargets((t.data as NutritionTarget[]) ?? []);
      setSchedule((s.data as TrainingDay) ?? null);
      setOverride((o.data?.day_type as DayType) ?? null);
      setLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, [todayIso, weekday]);

  const scheduled: DayType = schedule?.day_type ?? "standard";
  const dayType: DayType = override ?? scheduled;
  const target = targets.find((t) => t.day_type === dayType);

  async function setDayType(next: DayType) {
    if (!session || next === dayType) return;
    setSaving(true);
    const sb = getSupabase();
    if (next === scheduled) {
      await sb.from("day_overrides").delete().eq("user_id", session.user.id).eq("date", todayIso);
      setOverride(null);
    } else {
      await sb
        .from("day_overrides")
        .upsert({ user_id: session.user.id, date: todayIso, day_type: next, deleted_at: null }, { onConflict: "user_id,date" });
      setOverride(next);
    }
    setSaving(false);
  }

  const name = profile?.display_name ?? "there";
  const hour = new Date().getHours();
  const greeting = hour < 5 ? "Late night" : hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";

  return (
    <>
      <PageHeader
        title={`${greeting}, ${name}`}
        subtitle={`${WEEKDAYS[today.getDay()]}, ${today.toLocaleDateString(undefined, { month: "long", day: "numeric" })}`}
      />

      <section className="card p-4">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold">Day type</h2>
          <span className="text-xs text-muted">
            {saving ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : override ? (
              "Overridden for today"
            ) : (
              `From schedule${schedule?.label ? ` · ${schedule.label}` : ""}`
            )}
          </span>
        </div>
        <div role="radiogroup" className="grid grid-cols-2 gap-2 rounded-2xl bg-foreground/5 p-1">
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
              disabled={!loaded}
              onClick={() => void setDayType(v)}
              className={cn(
                "flex min-h-12 items-center justify-center gap-2 rounded-xl text-sm font-semibold transition-all",
                dayType === v ? "bg-surface text-brand shadow-sm" : "text-muted",
              )}
            >
              <Icon className="size-4" />
              {label}
            </button>
          ))}
        </div>

        {target ? (
          <dl className="mt-4 grid grid-cols-4 gap-2 text-center">
            <Stat label="kcal" value={target.kcal.toLocaleString()} className="text-brand" />
            <Stat label="protein" value={`${target.protein_g}g`} className="text-protein" />
            <Stat label="carbs" value={`${target.carbs_g}g`} className="text-carbs" />
            <Stat label="fat" value={`${target.fat_g}g`} className="text-fat" />
          </dl>
        ) : (
          <div className="mt-4 h-14 animate-pulse rounded-xl bg-foreground/5" />
        )}
      </section>

      <section className="card mt-4 p-5 text-sm text-muted">
        <p className="font-medium text-foreground">Today&apos;s log starts in M3</p>
        <p className="mt-1">Macro rings, quick-add staples, batch logging by gram weight, and body weight will live here.</p>
      </section>
    </>
  );
}

function Stat({ label, value, className }: { label: string; value: string; className?: string }) {
  return (
    <div className="rounded-xl bg-foreground/[0.03] px-1 py-2.5">
      <dd className={cn("text-lg font-bold tabular-nums", className)}>{value}</dd>
      <dt className="text-[11px] uppercase tracking-wide text-muted">{label}</dt>
    </div>
  );
}
