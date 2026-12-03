"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ChefHat, Dumbbell, Footprints, Loader2 } from "lucide-react";
import { useSession } from "@/lib/auth/session-provider";
import { getSupabase } from "@/lib/supabase/client";
import { NotConfigured } from "@/components/not-configured";
import { Splash } from "@/components/splash";
import { KitchenFields, kitchenFrom, kitchenPatch, type Kitchen } from "@/components/settings/kitchen-section";
import { splitMacros } from "@/lib/log/engine";
import { cn } from "@/lib/utils";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
// Starting points by goal; everything stays editable here and in Settings.
const START: Record<string, { kcal: number; protein: number }> = { lose: { kcal: 1900, protein: 150 }, maintain: { kcal: 2200, protein: 130 }, gain: { kcal: 2600, protein: 160 } };

/** First-run setup for a new account: name, goal, targets, training days and kitchen rules. */
export default function WelcomePage() {
  const router = useRouter();
  const { configured, loading, session, profile, refresh } = useSession();
  const [name, setName] = useState("");
  const [kitchen, setKitchen] = useState<Kitchen>(kitchenFrom(null));
  const [kcal, setKcal] = useState("");
  const [protein, setProtein] = useState("");
  const [training, setTraining] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!configured || loading) return;
    if (!session) router.replace("/login");
    else if (profile?.onboarded_at) router.replace("/today");
  }, [configured, loading, session, profile, router]);

  const [seeded, setSeeded] = useState(false);
  if (profile && !seeded) {
    setSeeded(true);
    setName(profile.display_name && !profile.display_name.includes("@") ? profile.display_name : "");
  }

  if (!configured) return <NotConfigured />;
  if (loading || !session || !profile || profile.onboarded_at) return <Splash />;

  const start = START[kitchen.goal ?? "maintain"];
  const k = Math.round(Number(kcal) || start.kcal);
  const p = Math.round(Number(protein) || start.protein);

  async function finish(skip: boolean) {
    setBusy(true);
    setError(null);
    const sb = getSupabase();
    const uid = session!.user.id;
    try {
      if (!skip) {
        const std = splitMacros(k, p);
        const high = splitMacros(k + 400, p + 10);
        const results = await Promise.all([
          sb.from("nutrition_targets").update(std).eq("user_id", uid).eq("day_type", "standard"),
          sb.from("nutrition_targets").update(high).eq("user_id", uid).eq("day_type", "high"),
          sb.from("training_schedule").upsert(
            DAYS.map((_, weekday) => ({ user_id: uid, weekday, day_type: training.has(weekday) ? "high" : "standard" })),
            { onConflict: "user_id,weekday" },
          ),
        ]);
        const failed = results.find((r) => r.error);
        if (failed?.error) throw new Error(failed.error.message);
        if (name.trim()) await sb.from("household_members").update({ display_name: name.trim() }).eq("user_id", uid);
      }
      const { error: pErr } = await sb
        .from("profiles")
        .update({ ...(skip ? {} : { ...kitchenPatch(kitchen), ...(name.trim() ? { display_name: name.trim() } : {}) }), onboarded_at: new Date().toISOString() })
        .eq("user_id", uid);
      if (pErr) throw new Error(pErr.message);
      await refresh();
      router.replace("/today");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save. Try again.");
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto w-full max-w-lg px-5 pt-safe pb-safe">
      <div className="mb-6 mt-10 flex flex-col items-center text-center">
        <div className="mb-3 flex size-14 items-center justify-center rounded-2xl bg-brand text-white shadow-lg shadow-brand/30">
          <ChefHat className="size-8" strokeWidth={2.2} />
        </div>
        <h1 className="text-2xl font-bold tracking-tight">Set up your kitchen</h1>
        <p className="mt-1 text-sm text-muted">A minute now so targets and the sous-chef fit you. You can change all of it later in Settings.</p>
      </div>

      <form
        className="space-y-6 pb-10"
        onSubmit={(e) => {
          e.preventDefault();
          void finish(false);
        }}
      >
        <section className="card space-y-4 p-4">
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium">Your name</span>
            <input className="input" autoComplete="given-name" placeholder="What should we call you?" value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <KitchenFields value={kitchen} onChange={setKitchen} />
        </section>

        <section className="card space-y-4 p-4">
          <div>
            <h2 className="font-semibold">Daily targets</h2>
            <p className="mt-0.5 text-xs text-muted">Not sure? Keep the suggestion for your goal and adjust after a week. Carbs and fat are filled in from these.</p>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-muted">Calories (kcal)</span>
              <input className="input tabular-nums" inputMode="numeric" placeholder={String(start.kcal)} value={kcal} onChange={(e) => setKcal(e.target.value.replace(/\D/g, "").slice(0, 4))} />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-muted">Protein (g)</span>
              <input className="input tabular-nums" inputMode="numeric" placeholder={String(start.protein)} value={protein} onChange={(e) => setProtein(e.target.value.replace(/\D/g, "").slice(0, 3))} />
            </label>
          </div>
          <div>
            <p className="mb-2 text-sm font-medium">Training days</p>
            <div className="grid grid-cols-7 gap-1">
              {DAYS.map((d, i) => {
                const on = training.has(i);
                return (
                  <button
                    key={d}
                    type="button"
                    aria-pressed={on}
                    aria-label={`${d}: ${on ? "training day" : "standard day"}`}
                    onClick={() => setTraining((t) => { const n = new Set(t); if (n.has(i)) n.delete(i); else n.add(i); return n; })}
                    className={cn("flex min-h-12 flex-col items-center justify-center gap-1 rounded-xl border text-xs", on ? "border-brand bg-brand/10 font-semibold text-brand" : "border-border text-muted")}
                  >
                    {d}
                    {on ? <Dumbbell className="size-3.5" /> : <Footprints className="size-3.5" />}
                  </button>
                );
              })}
            </div>
            <p className="mt-1.5 text-xs text-muted">Training days get {k + 400} kcal and {p + 10} g protein.</p>
          </div>
        </section>

        {error && (
          <p role="alert" className="rounded-xl bg-red-500/10 px-4 py-3 text-sm text-red-600 dark:text-red-400">
            {error}
          </p>
        )}

        <button type="submit" className="btn-primary w-full" disabled={busy || k < 800 || p < 20}>
          {busy && <Loader2 className="size-5 animate-spin" />} Start cooking
        </button>
        <button type="button" className="mx-auto block min-h-11 text-sm text-muted underline-offset-4 hover:underline" disabled={busy} onClick={() => void finish(true)}>
          Skip for now
        </button>
      </form>
    </main>
  );
}
