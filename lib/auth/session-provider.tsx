"use client";

import type { Session } from "@supabase/supabase-js";
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { getSupabase, isSupabaseConfigured } from "@/lib/supabase/client";
import type { Household, HouseholdMember, Profile } from "@/lib/types";

interface SessionState {
  configured: boolean;
  loading: boolean;
  session: Session | null;
  profile: Profile | null;
  household: Household | null;
  members: HouseholdMember[];
  households: Household[];
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
}

const SessionContext = createContext<SessionState | null>(null);

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const [loading, setLoading] = useState(isSupabaseConfigured);
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [household, setHousehold] = useState<Household | null>(null);
  const [households, setHouseholds] = useState<Household[]>([]);
  const [members, setMembers] = useState<HouseholdMember[]>([]);

  const loadUserData = useCallback(async (s: Session | null) => {
    if (!s) {
      setProfile(null);
      setHousehold(null);
      setHouseholds([]);
      setMembers([]);
      return;
    }
    const sb = getSupabase();
    const [{ data: p, error: pErr }, { data: hs }] = await Promise.all([
      sb.from("profiles").select("*").eq("user_id", s.user.id).maybeSingle<Profile>(),
      sb.from("households").select("*").is("deleted_at", null).order("created_at"),
    ]);
    // A token for an account that no longer exists (e.g. deleted user): sign out cleanly.
    // Only when the query actually succeeded, so being offline never signs you out.
    if (!pErr && !p) {
      await sb.auth.signOut();
      return;
    }
    setProfile(p ?? null);
    setHouseholds((hs as Household[]) ?? []);
    const active = (hs as Household[] | null)?.find((h) => h.id === p?.active_household_id) ?? hs?.[0] ?? null;
    setHousehold(active);
    if (active) {
      const { data: ms } = await sb
        .from("household_members")
        .select("*")
        .eq("household_id", active.id)
        .is("deleted_at", null)
        .order("created_at");
      setMembers((ms as HouseholdMember[]) ?? []);
    } else {
      setMembers([]);
    }
  }, []);

  useEffect(() => {
    if (!isSupabaseConfigured) return;
    const sb = getSupabase();
    let cancelled = false;

    sb.auth.getSession().then(async ({ data }) => {
      if (cancelled) return;
      setSession(data.session);
      await loadUserData(data.session);
      if (!cancelled) setLoading(false);
    });

    const { data: sub } = sb.auth.onAuthStateChange((event, s) => {
      setSession(s);
      // Token refreshes don't change who you are; only reload on real identity changes.
      if (event === "SIGNED_IN" || event === "SIGNED_OUT" || event === "USER_UPDATED") {
        // Defer: calling Supabase inside this callback can deadlock the auth lock.
        setTimeout(() => void loadUserData(s), 0);
      }
    });

    return () => {
      cancelled = true;
      sub.subscription.unsubscribe();
    };
  }, [loadUserData]);

  const refresh = useCallback(() => loadUserData(session), [loadUserData, session]);
  const signOut = useCallback(async () => {
    await getSupabase().auth.signOut();
  }, []);

  const value = useMemo<SessionState>(
    () => ({
      configured: isSupabaseConfigured,
      loading,
      session,
      profile,
      household,
      members,
      households,
      refresh,
      signOut,
    }),
    [loading, session, profile, household, members, households, refresh, signOut],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionState {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error("useSession must be used inside <SessionProvider>");
  return ctx;
}
