"use client";

import { useEffect, useState } from "react";
import { Dumbbell, Footprints, Loader2 } from "lucide-react";
import { useSession } from "@/lib/auth/session-provider";
import { getSupabase } from "@/lib/supabase/client";
import { getSchedule, getTargets, saveTarget, setScheduleDay } from "@/lib/log/client";
import type { DayType, NutritionTarget, TrainingDay } from "@/lib/types";
import { cn } from "@/lib/utils";

const SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
type Draft = Record<DayType, { kcal: string; protein_g: string; carbs_g: string; fat_g: string }>;

/** Daily targets for Standard / High-activity days, the weekly schedule, day rollover and goal weight. */
export function TargetsSection({ onMessage }: { onMessage: (kind: "ok" | "err", text: string) => void }) {
  const { session, profile, refresh } = useSession();
  const [targets, setTargets] = useState<NutritionTarget[] | null>(null);
  const [schedule, setSchedule] = useState<TrainingDay[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [goal, setGoal] = useState(profile?.goal_weight_kg != null ? String(profile.goal_weight_kg) : "");
  const [rollover, setRollover] = useState(profile?.day_rollover_hour ?? 3);

  useEffect(() => {
    let cancelled = false;
    Promise.all([getTargets(), getSchedule()]).then(([t, s]) => {
      if (cancelled) return;
      setTargets(t);
      setSchedule(s);
      const d = {} as Draft;
      for (const dt of ["standard", "high"] as const) {
        const x = t.find((y) => y.day_type === dt);
        d[dt] = { kcal: String(x?.kcal ?? ""), protein_g: String(x?.protein_g ?? ""), carbs_g: String(x?.carbs_g ?? ""), fat_g: String(x?.fat_g ?? "") };
      }
      setDraft(d);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!targets || !draft) return <div className="h-40 animate-pulse rounded-2xl bg-foreground/5" />;

  const n = (s: string) => Math.round(parseFloat(s) || 0);
  const dirty = (dt: DayType) => {
    const t = targets.find((x) => x.day_type === dt);
    return !!t && (["kcal", "protein_g", "carbs_g", "fat_g"] as const).some((k) => n(draft[dt][k]) !== t[k]);
  };

  async function saveTargets() {
    setBusy("targets");
    try {
      for (const dt of ["standard", "high"] as const) {
        const t = targets!.find((x) => x.day_type === dt);
        if (t && dirty(dt)) await saveTarget(t.id, { kcal: n(draft![dt].kcal), protein_g: n(draft![dt].protein_g), carbs_g: n(draft![dt].carbs_g), fat_g: n(draft![dt].fat_g) });
      }
      setTargets(await getTargets());
      onMessage("ok", "Targets saved");
    } catch (e) {
      onMessage("err", e instanceof Error ? e.message : "Couldn't save targets");
    } finally {
      setBusy(null);
    }
  }

  async function toggleDay(weekday: number) {
    const cur = schedule.find((s) => s.weekday === weekday)?.day_type ?? "standard";
    const next: DayType = cur === "high" ? "standard" : "high";
    setSchedule((s) => s.map((x) => (x.weekday === weekday ? { ...x, day_type: next } : x)));
    try {
      await setScheduleDay(session!.user.id, weekday, next);
      setSchedule(await getSchedule());
    } catch (e) {
      onMessage("err", e instanceof Error ? e.message : "Couldn't update schedule");
    }
  }

  async function saveProfile() {
    setBusy("profile");
    const g = parseFloat(goal);
    const { error } = await getSupabase()
      .from("profiles")
      .update({ goal_weight_kg: g > 20 ? g : null, day_rollover_hour: rollover })
      .eq("user_id", session!.user.id);
    setBusy(null);
    if (error) onMessage("err", error.message);
    else {
      onMessage("ok", "Saved");
      await refresh();
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <div className="grid grid-cols-[4.5rem_1fr_1fr] items-center gap-x-2 gap-y-2 text-sm">
          <span />
          <span className="flex items-center justify-center gap-1 text-xs font-semibold">
            <Footprints className="size-3.5" /> Standard
          </span>
          <span className="flex items-center justify-center gap-1 text-xs font-semibold">
            <Dumbbell className="size-3.5" /> High
          </span>
          {(
            [
              ["kcal", "kcal"],
              ["protein_g", "Protein g"],
              ["carbs_g", "Carbs g"],
              ["fat_g", "Fat g"],
            ] as const
          ).map(([k, label]) => (
            <Row key={k} label={label}>
              {(["standard", "high"] as const).map((dt) => (
                <input
                  key={dt}
                  aria-label={`${dt} ${label}`}
                  inputMode="numeric"
                  className="input h-10 text-center tabular-nums"
                  value={draft[dt][k]}
                  onChange={(e) => setDraft((d) => ({ ...d!, [dt]: { ...d![dt], [k]: e.target.value.replace(/\D/g, "") } }))}
                />
              ))}
            </Row>
          ))}
          <span className="text-[11px] text-muted">From macros</span>
          {(["standard", "high"] as const).map((dt) => {
            const calc = 4 * n(draft[dt].protein_g) + 4 * n(draft[dt].carbs_g) + 9 * n(draft[dt].fat_g);
            const off = Math.abs(calc - n(draft[dt].kcal)) > 60;
            return (
              <span key={dt} className={cn("text-center text-[11px] tabular-nums", off ? "text-amber-600" : "text-muted")}>
                {calc} kcal
              </span>
            );
          })}
        </div>
        <button className="btn-secondary mt-3 w-full" disabled={busy === "targets" || !(dirty("standard") || dirty("high"))} onClick={saveTargets}>
          {busy === "targets" && <Loader2 className="size-4 animate-spin" />} Save targets
        </button>
      </div>

      <div>
        <p className="mb-2 text-sm font-medium">Weekly schedule</p>
        <div className="grid grid-cols-7 gap-1">
          {SHORT.map((d, i) => {
            const high = schedule.find((s) => s.weekday === i)?.day_type === "high";
            return (
              <button key={d} onClick={() => toggleDay(i)} aria-pressed={high} aria-label={`${d}: ${high ? "high-activity" : "standard"}`} className={cn("flex flex-col items-center gap-1 rounded-xl border py-2 text-xs", high ? "border-brand bg-brand/10 font-semibold text-brand" : "border-border text-muted")}>
                {d}
                {high ? <Dumbbell className="size-3.5" /> : <Footprints className="size-3.5" />}
              </button>
            );
          })}
        </div>
        <p className="mt-1.5 text-xs text-muted">Tap a day to switch it. You can still override any single day from Today.</p>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-muted">Goal weight (kg)</span>
          <input className="input tabular-nums" inputMode="decimal" value={goal} onChange={(e) => setGoal(e.target.value.replace(/[^\d.]/g, ""))} />
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-muted">New day starts at</span>
          <select className="input" value={rollover} onChange={(e) => setRollover(Number(e.target.value))}>
            {[0, 1, 2, 3, 4, 5, 6].map((h) => (
              <option key={h} value={h}>
                {h === 0 ? "Midnight" : `${h}:00 am`}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="-mt-3 text-xs text-muted">A 1 am snack counts toward the day before if the new day starts later.</p>
      <button
        className="btn-secondary w-full"
        disabled={busy === "profile" || (parseFloat(goal) === Number(profile?.goal_weight_kg) && rollover === profile?.day_rollover_hour)}
        onClick={saveProfile}
      >
        {busy === "profile" && <Loader2 className="size-4 animate-spin" />} Save goal &amp; day start
      </button>
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <span className="text-xs text-muted">{label}</span>
      {children}
    </>
  );
}
