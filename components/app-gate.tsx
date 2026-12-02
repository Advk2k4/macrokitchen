"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { useSession } from "@/lib/auth/session-provider";
import { AppShell } from "@/components/app-shell";
import { Splash } from "@/components/splash";
import { NotConfigured } from "@/components/not-configured";

export function AppGate({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const { configured, loading, session } = useSession();

  useEffect(() => {
    if (configured && !loading && !session) router.replace("/login");
  }, [configured, loading, session, router]);

  if (!configured) return <NotConfigured />;
  if (loading || !session) return <Splash />;
  return <AppShell>{children}</AppShell>;
}
