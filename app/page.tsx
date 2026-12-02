"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { useSession } from "@/lib/auth/session-provider";
import { Splash } from "@/components/splash";

export default function Home() {
  const router = useRouter();
  const { loading, session } = useSession();
  useEffect(() => {
    if (!loading) router.replace(session ? "/today" : "/login");
  }, [loading, session, router]);
  return <Splash />;
}
