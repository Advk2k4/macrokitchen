// Pure sync rules, kept separate so they're easy to test.

import type { OutboxEntry, Row } from "./schema";

/** Rows pulled again on every delta pull, to catch transactions that committed late with an earlier updated_at. */
export const OVERLAP_MS = 10_000;

export interface Cursor {
  /** updated_at (or deleted_at for tombstones) of the last row seen, as the server sent it */
  at: string;
  /** id of the last row seen at that timestamp (tie-breaker) */
  id: string;
}

export const rowKey = (table: string, id: string) => `${table}:${id}`;

/** Keys of rows with queued local changes: pulls must not overwrite them. */
export function pendingKeys(outbox: OutboxEntry[]): Set<string> {
  const s = new Set<string>();
  for (const e of outbox) for (const r of e.rows) s.add(rowKey(r.table, r.id));
  return s;
}

/** Where a delta pull starts: a little before the last cursor, so late commits aren't missed. */
export function pullStart(cursor: Cursor | undefined): Cursor | null {
  if (!cursor) return null;
  const t = Date.parse(cursor.at);
  if (!Number.isFinite(t)) return null;
  return { at: new Date(t - OVERLAP_MS).toISOString(), id: "" };
}

const ts = (s: string | null | undefined) => (s ? Date.parse(s) : NaN);

/** Keyset order on (timestamp, id). */
export function cursorAfter(a: Cursor, b: Cursor | null | undefined): boolean {
  if (!b) return true;
  const ta = ts(a.at);
  const tb = ts(b.at);
  if (ta !== tb) return ta > tb;
  return a.id > b.id;
}

/** The furthest cursor between the current one and a page of rows. */
export function advanceCursor(cur: Cursor | undefined, rows: Row[], column = "updated_at"): Cursor | undefined {
  let best = cur;
  for (const r of rows) {
    const at = r[column] as string | undefined;
    if (!at) continue;
    const c = { at, id: String(r.id) };
    if (cursorAfter(c, best)) best = c;
  }
  return best;
}

export type RemoteAction = { type: "put"; row: Row } | { type: "delete"; id: string } | { type: "skip" };

/** What to do locally with a row from the server. Soft-deleted rows are removed from the local mirror. */
export function remoteAction(table: string, row: Row, pending: Set<string>): RemoteAction {
  if (pending.has(rowKey(table, row.id))) return { type: "skip" };
  if (row.deleted_at) return { type: "delete", id: row.id };
  return { type: "put", row };
}

export interface Tombstone {
  id: number | string;
  table_name: string;
  row_id: string;
  deleted_at: string;
}

/**
 * A hard delete from the server applies unless we have queued changes for the row, or the local copy is
 * newer than the delete (the row was recreated after it, e.g. re-saved with the same id).
 */
export function shouldApplyTombstone(t: Tombstone, local: Row | undefined, pending: Set<string>): boolean {
  if (pending.has(rowKey(t.table_name, t.row_id))) return false;
  if (!local) return false;
  const lu = ts(local.updated_at);
  return !Number.isFinite(lu) || lu <= ts(t.deleted_at);
}

/** Retry delay after a network failure: 2 s, 4 s, 8 s … capped at 2 minutes. */
export function backoffMs(attempts: number): number {
  return Math.min(120_000, 2000 * 2 ** Math.max(0, attempts - 1));
}

/**
 * Postgres errors that will fail the same way on every retry (bad data, constraint, permission, raised
 * exception). Network errors, timeouts, auth refreshes and 5xx are retried.
 */
export function isPermanentError(code: string | undefined | null): boolean {
  if (!code) return false;
  if (/^PGRST1\d\d$/.test(code)) return true; // request parse errors
  if (!/^[0-9A-Z]{5}$/.test(code)) return false;
  return ["22", "23", "42", "P0", "2B", "44"].includes(code.slice(0, 2));
}

/** A natural-key match (user_id + date etc.) */
export function sameNaturalKey(a: Row, b: Record<string, unknown>, keys: string[]): boolean {
  return keys.every((k) => a[k] === b[k]);
}
