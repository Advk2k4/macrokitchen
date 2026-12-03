"use client";

import { useState } from "react";
import { Check, Copy, Crown, Loader2, LogOut, RefreshCw, Share2, UserPlus } from "lucide-react";
import { useSession } from "@/lib/auth/session-provider";
import { getSupabase } from "@/lib/supabase/client";
import { PageHeader } from "@/components/page-header";
import { TargetsSection } from "@/components/settings/targets-section";
import { KitchenSection } from "@/components/settings/kitchen-section";
import { StoresSection } from "@/components/settings/stores-section";
import { AiSection } from "@/components/settings/ai-section";
import { ExportSection } from "@/components/settings/export-section";

export default function SettingsPage() {
  const { session, profile, household, households, members, refresh, signOut } = useSession();
  const uid = session?.user.id;
  const isOwner = members.some((m) => m.user_id === uid && m.role === "owner");

  const [displayName, setDisplayName] = useState(profile?.display_name ?? "");
  const [hhName, setHhName] = useState(household?.name ?? "");
  const [joinCode, setJoinCode] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [copied, setCopied] = useState(false);

  // Re-sync the form when the underlying data changes (e.g. after switching household)
  const [syncedFrom, setSyncedFrom] = useState({ name: profile?.display_name, hh: household?.name });
  if (syncedFrom.name !== profile?.display_name || syncedFrom.hh !== household?.name) {
    setSyncedFrom({ name: profile?.display_name, hh: household?.name });
    setDisplayName(profile?.display_name ?? "");
    setHhName(household?.name ?? "");
  }

  async function run(key: string, fn: () => Promise<{ error: { message: string } | null }>, ok: string) {
    setBusy(key);
    setMsg(null);
    const { error } = await fn();
    setBusy(null);
    if (error) setMsg({ kind: "err", text: error.message });
    else {
      setMsg({ kind: "ok", text: ok });
      await refresh();
    }
  }

  const sb = getSupabase();

  const saveName = () =>
    run(
      "name",
      async () => {
        const name = displayName.trim();
        const r1 = await sb.from("profiles").update({ display_name: name }).eq("user_id", uid!);
        if (r1.error) return r1;
        return sb.from("household_members").update({ display_name: name }).eq("user_id", uid!);
      },
      "Name saved",
    );

  const saveHousehold = () =>
    run("hh", async () => sb.from("households").update({ name: hhName.trim() }).eq("id", household!.id), "Household renamed");

  const rotate = () =>
    run("rotate", async () => sb.rpc("rotate_invite_code", { p_household_id: household!.id }), "New invite code created");

  const join = () =>
    run(
      "join",
      async () => {
        const r = await sb.rpc("join_household", { p_code: joinCode });
        if (!r.error) setJoinCode("");
        return r;
      },
      "Joined household",
    );

  const leave = () => {
    if (!confirm(`Leave "${household?.name}"? You'll lose access to its shared recipes, pantry and grocery list.`)) return;
    return run("leave", async () => sb.rpc("leave_household", { p_household_id: household!.id }), "Left household");
  };

  const switchTo = (id: string) =>
    run("switch", async () => sb.from("profiles").update({ active_household_id: id }).eq("user_id", uid!), "Switched household");

  async function share() {
    if (!household) return;
    const text = `Join my MacroKitchen household "${household.name}": open the app → Settings → Join, and enter code ${household.invite_code}`;
    if (navigator.share) {
      try {
        await navigator.share({ title: "MacroKitchen invite", text });
        return;
      } catch {
        /* cancelled: fall through to copy */
      }
    }
    await navigator.clipboard.writeText(household.invite_code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  return (
    <>
      <PageHeader title="Settings" subtitle={session?.user.email} />

      {msg && (
        <p
          role="status"
          className={`mb-4 rounded-xl px-4 py-3 text-sm ${msg.kind === "ok" ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400" : "bg-red-500/10 text-red-600 dark:text-red-400"}`}
        >
          {msg.text}
        </p>
      )}

      <Section title="You">
        <label className="mb-1.5 block text-sm font-medium" htmlFor="dname">
          Display name
        </label>
        <div className="flex gap-2">
          <input id="dname" className="input" value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
          <button className="btn-secondary shrink-0" disabled={busy === "name" || !displayName.trim()} onClick={saveName}>
            {busy === "name" ? <Loader2 className="size-4 animate-spin" /> : "Save"}
          </button>
        </div>
      </Section>

      <Section title="Your kitchen" subtitle="Your goal, tastes and rules. The sous-chef and meal planner follow these.">
        <KitchenSection onMessage={(kind, text) => setMsg({ kind, text })} />
      </Section>

      <Section title="Targets & schedule" subtitle="Standard days vs high-activity (training) days.">
        <TargetsSection onMessage={(kind, text) => setMsg({ kind, text })} />
      </Section>

      {household && (
        <Section title="Household" subtitle="Recipes, pantry, grocery list and meal plan are shared here. Your logs, weight and chats stay private.">
          {isOwner ? (
            <div className="flex gap-2">
              <input aria-label="Household name" className="input" value={hhName} onChange={(e) => setHhName(e.target.value)} />
              <button
                className="btn-secondary shrink-0"
                disabled={busy === "hh" || !hhName.trim() || hhName === household.name}
                onClick={saveHousehold}
              >
                {busy === "hh" ? <Loader2 className="size-4 animate-spin" /> : "Rename"}
              </button>
            </div>
          ) : (
            <p className="font-semibold">{household.name}</p>
          )}

          <ul className="mt-4 divide-y divide-border rounded-2xl border border-border">
            {members.map((m) => (
              <li key={m.id} className="flex min-h-12 items-center gap-3 px-4">
                <span className="flex size-8 items-center justify-center rounded-full bg-brand/15 text-sm font-bold text-brand">
                  {(m.display_name ?? "?").slice(0, 1).toUpperCase()}
                </span>
                <span className="flex-1 font-medium">
                  {m.display_name ?? "Member"}
                  {m.user_id === uid && <span className="ml-1 text-muted">(you)</span>}
                </span>
                {m.role === "owner" && <Crown className="size-4 text-amber-500" aria-label="Owner" />}
              </li>
            ))}
          </ul>

          <div className="mt-4 rounded-2xl bg-foreground/[0.04] p-4">
            <p className="text-sm font-medium">Invite code</p>
            <div className="mt-2 flex items-center gap-2">
              <code className="flex-1 font-mono text-2xl font-bold tracking-[0.25em]">{household.invite_code}</code>
              <button className="btn-secondary" onClick={share} aria-label="Share invite code">
                {copied ? <Check className="size-4" /> : typeof navigator !== "undefined" && "share" in navigator ? <Share2 className="size-4" /> : <Copy className="size-4" />}
              </button>
              {isOwner && (
                <button className="btn-secondary" onClick={rotate} disabled={busy === "rotate"} aria-label="Create new invite code">
                  <RefreshCw className={`size-4 ${busy === "rotate" ? "animate-spin" : ""}`} />
                </button>
              )}
            </div>
            <p className="mt-2 text-xs text-muted">A partner or roommate signs in, then enters this under &ldquo;Join a household&rdquo;.</p>
          </div>

          {households.length > 1 && (
            <div className="mt-4">
              <p className="mb-2 text-sm font-medium">Switch household</p>
              <div className="flex flex-wrap gap-2">
                {households.map((h) => (
                  <button
                    key={h.id}
                    onClick={() => switchTo(h.id)}
                    disabled={h.id === household.id || busy === "switch"}
                    className={h.id === household.id ? "btn-primary" : "btn-secondary"}
                  >
                    {h.name}
                  </button>
                ))}
              </div>
            </div>
          )}

          <button className="mt-2 inline-flex min-h-11 items-center text-sm text-red-600 underline-offset-4 hover:underline dark:text-red-400" onClick={leave}>
            Leave this household
          </button>
        </Section>
      )}

      {household && (
        <Section title="Stores" subtitle="Grocery items are grouped by store. Rename the defaults or add your own.">
          <StoresSection />
        </Section>
      )}

      <Section title="Sous-chef (AI)" subtitle="Free-tier providers with automatic fallback, and your saved preferences.">
        <AiSection />
      </Section>

      <Section title="Your data" subtitle="Download a copy any time: everything as JSON, or your food log and weigh-ins as CSV for a spreadsheet.">
        <ExportSection onMessage={(kind, text) => setMsg({ kind, text })} />
      </Section>

      <Section title="Join a household">
        <div className="flex gap-2">
          <input
            aria-label="Invite code"
            className="input font-mono uppercase tracking-widest"
            placeholder="ABCD2345"
            maxLength={8}
            value={joinCode}
            onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
          />
          <button className="btn-primary shrink-0" disabled={busy === "join" || joinCode.length < 8} onClick={join}>
            {busy === "join" ? <Loader2 className="size-4 animate-spin" /> : <UserPlus className="size-4" />}
            Join
          </button>
        </div>
      </Section>

      <button className="btn-secondary mt-2 w-full text-red-600 dark:text-red-400" onClick={() => void signOut()}>
        <LogOut className="size-4" /> Sign out
      </button>
    </>
  );
}

function Section({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) {
  return (
    <section className="card mb-4 p-4 md:p-5">
      <h2 className="font-semibold">{title}</h2>
      {subtitle && <p className="mb-3 mt-0.5 text-xs text-muted">{subtitle}</p>}
      <div className={subtitle ? "" : "mt-3"}>{children}</div>
    </section>
  );
}
