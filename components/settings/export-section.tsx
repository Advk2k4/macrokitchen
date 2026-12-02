"use client";

import { useState } from "react";
import { Download, Loader2 } from "lucide-react";
import { getSupabase } from "@/lib/supabase/client";
import { SYNCED_TABLES } from "@/lib/sync/schema";
import { isoDate } from "@/lib/dates";

type Row = Record<string, unknown>;

/** Every row you can see in a table (RLS: yours plus your household's), paged, without soft-deleted rows. */
async function fetchAll(table: string): Promise<Row[]> {
  const sb = getSupabase();
  const out: Row[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from(table).select("*").range(from, from + 999);
    if (error) throw new Error(`${table}: ${error.message}`);
    out.push(...(data as Row[]).filter((r) => !r.deleted_at));
    if (!data || data.length < 1000) return out;
  }
}

function csv(rows: Row[], cols: string[]): string {
  const cell = (v: unknown) => {
    const s = v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.join(","), ...rows.map((r) => cols.map((c) => cell(r[c])).join(","))].join("\n");
}

function save(name: string, body: string, type: string) {
  const url = URL.createObjectURL(new Blob([body], { type }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Download everything as JSON, or the food log and weigh-ins as CSV (for a spreadsheet). Straight from the server. */
export function ExportSection({ onMessage }: { onMessage: (kind: "ok" | "err", text: string) => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const stamp = isoDate(new Date());

  async function run(key: string, fn: () => Promise<string>) {
    setBusy(key);
    try {
      onMessage("ok", await fn());
    } catch (e) {
      onMessage("err", e instanceof Error ? `Export failed: ${e.message}` : "Export failed (it needs a connection)");
    } finally {
      setBusy(null);
    }
  }

  const all = () =>
    run("json", async () => {
      const tables: Record<string, Row[]> = {};
      for (const t of [...SYNCED_TABLES, "profiles", "ai_memories"]) tables[t] = await fetchAll(t);
      const n = Object.values(tables).reduce((s, r) => s + r.length, 0);
      save(`macrokitchen-${stamp}.json`, JSON.stringify({ exported_at: new Date().toISOString(), app: "MacroKitchen", tables }, null, 1), "application/json");
      return `Exported ${n.toLocaleString()} rows from ${Object.keys(tables).length} tables`;
    });

  const logs = () =>
    run("logs", async () => {
      const rows = (await fetchAll("food_logs")).sort((a, b) => String(a.log_date).localeCompare(String(b.log_date)) || String(a.created_at).localeCompare(String(b.created_at)));
      save(`food-log-${stamp}.csv`, csv(rows, ["log_date", "meal_slot", "name", "grams", "servings", "kcal", "protein_g", "carbs_g", "fat_g", "kind"]), "text/csv");
      return `Exported ${rows.length.toLocaleString()} food log entries`;
    });

  const weights = () =>
    run("weights", async () => {
      const rows = (await fetchAll("body_weights")).sort((a, b) => String(a.date).localeCompare(String(b.date)));
      save(`weights-${stamp}.csv`, csv(rows, ["date", "kg"]), "text/csv");
      return `Exported ${rows.length.toLocaleString()} weigh-ins`;
    });

  return (
    <div className="space-y-2">
      <Btn busy={busy} k="json" label="Everything (JSON)" onClick={all} />
      <div className="grid grid-cols-2 gap-2">
        <Btn busy={busy} k="logs" label="Food log (CSV)" onClick={logs} />
        <Btn busy={busy} k="weights" label="Weights (CSV)" onClick={weights} />
      </div>
    </div>
  );
}

function Btn({ busy, k, label, onClick }: { busy: string | null; k: string; label: string; onClick: () => void }) {
  return (
    <button className="btn-secondary w-full justify-start" disabled={!!busy} onClick={onClick}>
      {busy === k ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />} {label}
    </button>
  );
}
