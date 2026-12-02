"use client";

import { useSyncExternalStore } from "react";
import { AlertTriangle, CloudUpload, WifiOff, X } from "lucide-react";
import { useSync } from "@/lib/sync/provider";

function subscribe(cb: () => void) {
  window.addEventListener("online", cb);
  window.addEventListener("offline", cb);
  return () => {
    window.removeEventListener("online", cb);
    window.removeEventListener("offline", cb);
  };
}

const plural = (n: number) => `${n} change${n === 1 ? "" : "s"}`;

/** Offline / unsynced changes / a change the server rejected. Silent when everything is in sync. */
export function OfflineBanner() {
  const online = useSyncExternalStore(subscribe, () => navigator.onLine, () => true);
  const { status, dismissError } = useSync();

  if (status.error) {
    return (
      <div role="alert" className="flex items-center justify-center gap-2 bg-red-600 px-3 py-1.5 text-xs font-medium text-white">
        <AlertTriangle className="size-3.5 shrink-0" />
        <span className="truncate">Not saved: {status.error}</span>
        <button className="ml-1 rounded p-0.5 hover:bg-white/20" aria-label="Dismiss" onClick={dismissError}>
          <X className="size-3.5" />
        </button>
      </div>
    );
  }
  if (!online) {
    return (
      <div role="status" className="flex items-center justify-center gap-2 bg-amber-500 px-3 py-1.5 text-xs font-medium text-amber-950">
        <WifiOff className="size-3.5" /> Offline{status.pending ? `: ${plural(status.pending)} will sync when you're back` : ": changes will sync when you're back"}
      </div>
    );
  }
  // online but changes have been waiting (server unreachable / retrying): only show when it's not a quick blip
  if (status.pending > 0 && !status.syncing && status.lastSyncAt === null) {
    return (
      <div role="status" className="flex items-center justify-center gap-2 bg-foreground/10 px-3 py-1.5 text-xs font-medium">
        <CloudUpload className="size-3.5" /> Syncing {plural(status.pending)}…
      </div>
    );
  }
  return null;
}
