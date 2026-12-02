"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { useSession } from "@/lib/auth/session-provider";
import { getSupabase } from "@/lib/supabase/client";
import { SyncEngine, type SyncStatus } from "./engine";
import { setEngine } from "./mutate";
import { SupabaseRemote } from "./remote";
import { clearLocal, getDB, getMeta, setMeta } from "./schema";

interface SyncState {
  status: SyncStatus;
  /** Local data is usable: a sync has completed on this device at some point */
  ready: boolean;
  syncNow: () => void;
  dismissError: () => void;
}

const idle: SyncStatus = { online: true, syncing: false, live: false, pending: 0, lastSyncAt: null, error: null };
const SyncContext = createContext<SyncState>({ status: idle, ready: false, syncNow: () => {}, dismissError: () => {} });

/** Intervals for the safety-net pull; Realtime does the fast path. */
const POLL_LIVE_MS = 120_000;
const POLL_OFFLINE_RT_MS = 30_000;
const DEBOUNCE_MS = 300;

const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export function SyncProvider({ children }: { children: React.ReactNode }) {
  const { session, loading } = useSession();
  const userId = session?.user.id ?? null;
  const [status, setStatus] = useState<SyncStatus>(idle);
  const [ready, setReady] = useState(false);
  const [engine, setEng] = useState<SyncEngine | null>(null);
  const [hiddenError, setHiddenError] = useState<string | null>(null);

  useEffect(() => {
    if (loading) return;
    const db = getDB();
    if (!userId) {
      // signed out: nothing of the previous account stays on the device
      void getMeta<string>(db, "userId").then((prev) => {
        if (prev) return clearLocal(db);
      });
      return;
    }

    let disposed = false;
    const eng = new SyncEngine(db, new SupabaseRemote(getSupabase()), {
      today: localToday,
      isOnline: () => navigator.onLine,
    });
    const offStatus = eng.subscribe((s) => {
      if (disposed) return;
      setStatus(s);
      if (s.lastSyncAt) setReady(true);
    });
    let unsubRealtime: (() => void) | null = null;
    let timer: ReturnType<typeof setInterval> | null = null;
    let debounce: ReturnType<typeof setTimeout> | null = null;
    const changed = new Set<string>();

    const schedulePoll = (live: boolean) => {
      if (timer) clearInterval(timer);
      timer = setInterval(() => void eng.sync(), live ? POLL_LIVE_MS : POLL_OFFLINE_RT_MS);
    };
    const full = () => void eng.sync();
    const onVisible = () => document.visibilityState === "visible" && full();

    (async () => {
      const prev = await getMeta<string>(db, "userId");
      if (prev && prev !== userId) await clearLocal(db);
      await setMeta(db, "userId", userId);
      if (disposed) return;
      if (await getMeta<boolean>(db, "synced")) setReady(true);
      setEngine(eng);
      setEng(eng);
      await eng.refreshPending();

      unsubRealtime =
        eng.remote.subscribe?.(
          (table) => {
            changed.add(table);
            if (debounce) clearTimeout(debounce);
            debounce = setTimeout(() => {
              const list = [...changed];
              changed.clear();
              void eng.sync(list);
            }, DEBOUNCE_MS);
          },
          (live) => {
            eng.setLive(live);
            schedulePoll(live);
            if (live) full(); // catch up on anything missed while the channel was down
          },
        ) ?? null;
      schedulePoll(false);

      await eng.sync();
      if (!disposed && eng.getStatus().lastSyncAt) await setMeta(db, "synced", true);
    })();

    const onOffline = () => void eng.refreshPending();
    window.addEventListener("online", full);
    window.addEventListener("offline", onOffline);
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      disposed = true;
      offStatus();
      unsubRealtime?.();
      if (timer) clearInterval(timer);
      if (debounce) clearTimeout(debounce);
      window.removeEventListener("online", full);
      window.removeEventListener("offline", onOffline);
      document.removeEventListener("visibilitychange", onVisible);
      eng.stop();
      setEngine(null);
      setEng(null);
    };
  }, [userId, loading]);

  const value: SyncState = {
    status: { ...status, error: status.error === hiddenError ? null : status.error },
    ready,
    syncNow: () => void engine?.sync(),
    dismissError: () => setHiddenError(status.error),
  };
  return <SyncContext.Provider value={value}>{children}</SyncContext.Provider>;
}

export function useSync() {
  return useContext(SyncContext);
}
