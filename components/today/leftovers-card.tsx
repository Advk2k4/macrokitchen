"use client";

import { Check, Snowflake, Soup } from "lucide-react";
import type { Batch } from "@/lib/log/client";
import { BatchLeft } from "./add-log-sheet";

/** Batches in the fridge/freezer: tap to log a portion, mark finished, or move to the freezer. */
export function LeftoversCard({ batches, onLog, onFinish, onFreeze }: { batches: Batch[]; onLog: (b: Batch) => void; onFinish: (b: Batch) => void; onFreeze: (b: Batch) => void }) {
  if (!batches.length) return null;
  return (
    <section className="card p-4">
      <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold">
        <Soup className="size-4 text-muted" /> Leftovers
      </h2>
      <ul className="space-y-1">
        {batches.map((b) => (
          <li key={b.id} className="flex items-center gap-1">
            <button className="min-w-0 flex-1 rounded-lg px-1 py-1.5 text-left active:bg-foreground/5" onClick={() => onLog(b)}>
              <p className="truncate text-sm font-medium">{b.name}</p>
              <p className="text-xs text-muted">
                <BatchLeft b={b} />
              </p>
            </button>
            {b.location !== "freezer" && (
              <button className="flex size-9 items-center justify-center rounded-lg text-muted hover:bg-foreground/5" aria-label={`Move ${b.name} to freezer`} title="Move to freezer" onClick={() => onFreeze(b)}>
                <Snowflake className="size-4" />
              </button>
            )}
            <button className="flex size-9 items-center justify-center rounded-lg text-muted hover:bg-foreground/5" aria-label={`${b.name} finished`} title="Finished / thrown out" onClick={() => onFinish(b)}>
              <Check className="size-4" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
