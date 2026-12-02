"use client";

import { useLiveQuery } from "dexie-react-hooks";
import { useSession } from "@/lib/auth/session-provider";
import { isoDate, logicalDate, parseIso } from "@/lib/dates";
import type { DayType } from "@/lib/types";
import { getLogs, getOverride, getSchedule, getTargets } from "./client";
import { remaining, sumSnaps } from "./engine";

/** Today's target (schedule + override) and what's left, from the local store. null until loaded. */
export function useDayBudget() {
  const { profile } = useSession();
  const today = isoDate(logicalDate(new Date(), profile?.day_rollover_hour ?? 3));
  return useLiveQuery(async () => {
    const [targets, schedule, override, logs] = await Promise.all([getTargets(), getSchedule(), getOverride(today), getLogs(today)]);
    const scheduled: DayType = schedule.find((s) => s.weekday === parseIso(today).getDay())?.day_type ?? "standard";
    const target = targets.find((t) => t.day_type === (override ?? scheduled));
    if (!target) return null;
    const eaten = sumSnaps(logs);
    return { today, target, eaten, left: remaining(target, eaten) };
  }, [today]);
}
