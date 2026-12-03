"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { useSession } from "@/lib/auth/session-provider";
import { getSupabase } from "@/lib/supabase/client";
import type { Goal, Profile } from "@/lib/types";
import { cn } from "@/lib/utils";

export interface Kitchen {
  goal: Goal | null;
  activity: string;
  cuisines: string;
  kitchen_rules: string;
  equipment: string;
}

export const GOALS: [Goal, string][] = [
  ["lose", "Lose fat"],
  ["maintain", "Maintain"],
  ["gain", "Build muscle"],
];

export const kitchenFrom = (p: Profile | null): Kitchen => ({
  goal: p?.goal ?? null,
  activity: p?.activity ?? "",
  cuisines: p?.cuisines ?? "",
  kitchen_rules: p?.kitchen_rules ?? "",
  equipment: p?.equipment ?? "",
});

/** What gets written to profiles (blank → null). */
export const kitchenPatch = (k: Kitchen) => ({
  goal: k.goal,
  activity: k.activity.trim().slice(0, 120) || null,
  cuisines: k.cuisines.trim().slice(0, 200) || null,
  kitchen_rules: k.kitchen_rules.trim().slice(0, 1000) || null,
  equipment: k.equipment.trim().slice(0, 300) || null,
});

/** Goal, activity, cuisines, kitchen rules and equipment: what the sous-chef and meal planner work from. */
export function KitchenFields({ value, onChange }: { value: Kitchen; onChange: (k: Kitchen) => void }) {
  const set = <K extends keyof Kitchen>(key: K, v: Kitchen[K]) => onChange({ ...value, [key]: v });
  return (
    <div className="space-y-4">
      <div>
        <p className="mb-1.5 text-sm font-medium">Goal</p>
        <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Goal">
          {GOALS.map(([g, label]) => (
            <button
              key={g}
              type="button"
              role="radio"
              aria-checked={value.goal === g}
              onClick={() => set("goal", value.goal === g ? null : g)}
              className={cn("min-h-11 rounded-xl border px-2 text-sm", value.goal === g ? "border-brand bg-brand/10 font-semibold text-brand" : "border-border text-muted")}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <Field label="Activity" hint="Optional. How you train, so meals fit your days.">
        <input className="input" maxLength={120} placeholder="e.g. Lifting 4× a week, weekend runs" value={value.activity} onChange={(e) => set("activity", e.target.value)} />
      </Field>
      <Field label="Cuisines you like" hint="Optional. Leave blank for anything.">
        <input className="input" maxLength={200} placeholder="e.g. Indian, Mexican, Mediterranean" value={value.cuisines} onChange={(e) => set("cuisines", e.target.value)} />
      </Field>
      <Field label="Kitchen rules" hint="One per line. Dislikes, allergies, diet, how you like things cooked. The sous-chef always follows these.">
        <textarea
          className="input min-h-[6.5rem] py-3"
          maxLength={1000}
          placeholder={"e.g. Vegetarian, but eggs are fine\nNo mushrooms\nSweeten with honey, not sugar"}
          value={value.kitchen_rules}
          onChange={(e) => set("kitchen_rules", e.target.value)}
        />
      </Field>
      <Field label="Equipment" hint="Optional. Recipes only use what you list.">
        <input className="input" maxLength={300} placeholder="e.g. Air fryer, oven, stovetop, scale" value={value.equipment} onChange={(e) => set("equipment", e.target.value)} />
      </Field>
    </div>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-muted">{hint}</span>}
    </label>
  );
}

/** Settings → Your kitchen. */
export function KitchenSection({ onMessage }: { onMessage: (kind: "ok" | "err", text: string) => void }) {
  const { session, profile, refresh } = useSession();
  const [draft, setDraft] = useState<Kitchen | null>(null);
  const [busy, setBusy] = useState(false);
  const value = draft ?? kitchenFrom(profile);
  const dirty = draft != null && JSON.stringify(kitchenPatch(draft)) !== JSON.stringify(kitchenPatch(kitchenFrom(profile)));

  async function save() {
    if (!draft || !session) return;
    setBusy(true);
    const { error } = await getSupabase().from("profiles").update(kitchenPatch(draft)).eq("user_id", session.user.id);
    setBusy(false);
    if (error) return onMessage("err", error.message);
    await refresh();
    setDraft(null);
    onMessage("ok", "Kitchen saved");
  }

  return (
    <>
      <KitchenFields value={value} onChange={setDraft} />
      <button className="btn-secondary mt-4 w-full" disabled={busy || !dirty} onClick={save}>
        {busy && <Loader2 className="size-4 animate-spin" />} Save kitchen
      </button>
    </>
  );
}
