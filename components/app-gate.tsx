"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { useSession } from "@/lib/auth/session-provider";
import { AppShell } from "@/components/app-shell";
import { Splash } from "@/components/splash";
import { NotConfigured } from "@/components/not-configured";

export function AppGate({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const { configured, loading, session, profile } = useSession();
  // A new account sets up its kitchen first (existing accounts were marked done by the migration).
  const needsSetup = !!profile && !profile.onboarded_at;

  useEffect(() => {
    if (configured && !loading && !session) router.replace("/login");
    else if (needsSetup) router.replace("/welcome");
  }, [configured, loading, session, needsSetup, router]);

  if (!configured) return <NotConfigured />;
  if (loading || !session || needsSetup) return <Splash />;
  return <AppShell>{children}</AppShell>;
}
