"use client";

import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";
import { RemoteError, type Remote } from "./engine";
import { type Cursor, isPermanentError, type Tombstone } from "./merge";
import type { Op, Row, SyncedTable } from "./schema";

function fail(e: PostgrestError | Error | null | undefined): never {
  const code = (e as PostgrestError | undefined)?.code;
  throw new RemoteError(e?.message || "Network error", isPermanentError(code), code || undefined);
}

/** Wraps fetch failures (thrown, not returned, by supabase-js in some cases) as retryable. */
async function run<T>(p: PromiseLike<{ data: T; error: PostgrestError | null }>): Promise<T> {
  let res: { data: T; error: PostgrestError | null };
  try {
    res = await p;
  } catch (e) {
    throw new RemoteError(e instanceof Error ? e.message : "Network error", false);
  }
  if (res.error) fail(res.error);
  return res.data;
}

const q = (s: string) => `"${s.replace(/"/g, '\\"')}"`;

/** Numbers come back from PostgREST as JSON numbers already; nothing to normalise here. */
export class SupabaseRemote implements Remote {
  constructor(private sb: SupabaseClient) {}

  async pull(table: SyncedTable, after: Cursor | null, limit: number, windowFrom?: string): Promise<Row[]> {
    let query = this.sb.from(table).select("*").order("updated_at").order("id").limit(limit);
    if (after) {
      query = after.id
        ? query.or(`updated_at.gt.${q(after.at)},and(updated_at.eq.${q(after.at)},id.gt.${after.id})`)
        : query.gte("updated_at", after.at);
    }
    if (windowFrom && table === "food_logs") query = query.gte("log_date", windowFrom);
    return ((await run(query)) as Row[]) ?? [];
  }

  async pullTombstones(after: Cursor | null, limit: number): Promise<Tombstone[]> {
    let query = this.sb.from("deleted_rows").select("id, table_name, row_id, deleted_at").order("deleted_at").order("id").limit(limit);
    if (after) {
      const id = Number(after.id) || 0;
      query = id
        ? query.or(`deleted_at.gt.${q(after.at)},and(deleted_at.eq.${q(after.at)},id.gt.${id})`)
        : query.gte("deleted_at", after.at);
    }
    return ((await run(query)) as Tombstone[]) ?? [];
  }

  async fetchRows(table: SyncedTable, ids: string[]): Promise<Row[]> {
    if (!ids.length) return [];
    return ((await run(this.sb.from(table).select("*").in("id", ids))) as Row[]) ?? [];
  }

  async fetchRange(table: SyncedTable, column: string, from: string, to: string): Promise<Row[]> {
    const rows: Row[] = [];
    for (let offset = 0; ; offset += 1000) {
      const page = ((await run(this.sb.from(table).select("*").gte(column, from).lte(column, to).order("id").range(offset, offset + 999))) as Row[]) ?? [];
      rows.push(...page);
      if (page.length < 1000) return rows;
    }
  }

  async exec(op: Op): Promise<Row | null> {
    const sb = this.sb;
    switch (op.kind) {
      case "insert": {
        // the server stamps updated_at (it orders delta pulls); created_at keeps the device's time
        const { updated_at: _u, ...row } = op.row;
        void _u;
        // ON CONFLICT (id) DO NOTHING: an insert retried after its response was lost (a reload right after a
        // save) comes back empty instead of a 409 the browser logs as an error. Other unique keys still fail.
        // Needs only the INSERT policy; null tells the engine the row was already there.
        return ((await run(sb.from(op.table).upsert(row, { onConflict: "id", ignoreDuplicates: true }).select("*").maybeSingle())) as Row | null) ?? null;
      }
      case "update": {
        const rows = (await run(sb.from(op.table).update(op.patch).eq("id", op.id).select("*"))) as Row[];
        return rows?.[0] ?? null;
      }
      case "upsert": {
        // Update by natural key first, so an existing row keeps its id (a plain upsert would overwrite the id);
        // otherwise insert with the device's id.
        const { updated_at: _u, created_at: _c, id, ...row } = op.row;
        void _u;
        const keys = op.onConflict.split(",");
        const tryUpdate = async () => {
          let query = sb.from(op.table).update(row);
          for (const k of keys) query = query.eq(k, row[k] as string);
          return ((await run(query.select("*"))) as Row[])?.[0] ?? null;
        };
        const updated = await tryUpdate();
        if (updated) return updated;
        try {
          return (await run(sb.from(op.table).insert({ id, created_at: _c, ...row }).select("*").single())) as Row;
        } catch (e) {
          if (e instanceof RemoteError && e.code === "23505") return await tryUpdate(); // created meanwhile
          throw e;
        }
      }
      case "delete": {
        let query = sb.from(op.table).delete();
        for (const [k, v] of Object.entries(op.match)) query = query.eq(k, v as string);
        await run(query);
        return null;
      }
      case "rpc":
        await run(sb.rpc(op.fn, op.args));
        return null;
    }
  }

  subscribe(onChange: (table: string) => void, onStatus: (live: boolean) => void): () => void {
    const channel = this.sb
      .channel(`sync-${Math.random().toString(36).slice(2)}`)
      .on("postgres_changes", { event: "*", schema: "public" }, (payload) => onChange(payload.table))
      .subscribe((status) => onStatus(status === "SUBSCRIBED"));
    return () => {
      void this.sb.removeChannel(channel);
    };
  }
}
