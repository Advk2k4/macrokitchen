// Local-first writes: change the local mirror and queue the server op in one transaction, then nudge the
// engine to push. Pages see the change instantly (useLiveQuery); the server catches up when online.

import type { SyncEngine } from "./engine";
import { getDB, type LocalDB, type Op, type OutboxEntry, type Row, SYNCED, type SyncedTable } from "./schema";

let engine: SyncEngine | null = null;
export const setEngine = (e: SyncEngine | null) => void (engine = e);
export const getEngine = () => engine;

const nowIso = () => new Date().toISOString();
/** UUID v4; randomUUID needs a secure context, so plain-http LAN testing falls back to getRandomValues. */
export function newId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

function entry(op: Op, rows: OutboxEntry["rows"], label?: string): OutboxEntry {
  return { op, rows, label, attempts: 0, nextAt: 0, createdAt: Date.now() };
}

/** Run local writes + queue ops atomically, then schedule a push. */
export async function commit(tables: SyncedTable[], fn: (db: LocalDB, queue: (op: Op, rows: OutboxEntry["rows"], label?: string) => void) => Promise<void>) {
  const db = getDB();
  const queued: OutboxEntry[] = [];
  await db.transaction("rw", [db.outbox, ...tables.map((t) => db.t(t))], async () => {
    await fn(db, (op, rows, label) => queued.push(entry(op, rows, label)));
    if (queued.length) await db.outbox.bulkAdd(queued);
  });
  if (queued.length) engine?.schedulePush();
}

/** Insert new rows (ids generated here if missing). Returns the local rows. */
export async function insertRows<T extends Row>(table: SyncedTable, rows: (Omit<T, "id"> & { id?: string })[], label?: string): Promise<T[]> {
  const ts = nowIso();
  const full = rows.map((r) => ({ created_at: ts, ...r, id: r.id ?? newId(), updated_at: ts, deleted_at: null }) as unknown as T);
  await commit([table], async (db, queue) => {
    await db.t(table).bulkPut(full);
    for (const r of full) queue({ kind: "insert", table, row: r }, [{ table, id: r.id }], label);
  });
  return full;
}

export async function updateRow<T extends Row>(table: SyncedTable, id: string, patch: Partial<T>, label?: string): Promise<T | undefined> {
  let out: T | undefined;
  await commit([table], async (db, queue) => {
    const t = db.t<T>(table);
    const cur = await t.get(id);
    if (!cur) return;
    out = { ...cur, ...patch, updated_at: nowIso() };
    await t.put(out);
    queue({ kind: "update", table, id, patch: patch as Record<string, unknown> }, [{ table, id }], label);
  });
  return out;
}

export async function updateRows(table: SyncedTable, ids: string[], patch: Record<string, unknown>, label?: string) {
  await commit([table], async (db, queue) => {
    const t = db.t(table);
    for (const id of ids) {
      const cur = await t.get(id);
      if (!cur) continue;
      await t.put({ ...cur, ...patch, updated_at: nowIso() });
      queue({ kind: "update", table, id, patch }, [{ table, id }], label);
    }
  });
}

/** Upsert by the table's natural key (e.g. one weight per user per day). Reuses the local row's id when present. */
export async function upsertRow<T extends Row>(table: SyncedTable, values: Omit<T, "id">, label?: string): Promise<T> {
  const keys = SYNCED[table].natural;
  if (!keys) throw new Error(`${table} has no natural key`);
  let out!: T;
  await commit([table], async (db, queue) => {
    const t = db.t<T>(table);
    const all = await t.toArray();
    const cur = all.find((r) => keys.every((k) => r[k] === (values as Record<string, unknown>)[k]));
    const ts = nowIso();
    out = { ...(cur ?? { created_at: ts }), ...values, id: cur?.id ?? newId(), updated_at: ts, deleted_at: null } as unknown as T;
    await t.put(out);
    queue({ kind: "upsert", table, row: out, onConflict: keys.join(",") }, [{ table, id: out.id }], label);
  });
  return out;
}

/** Hard delete. Tables with a natural key delete by that key, so it works even before the server id is known. */
export async function deleteRow(table: SyncedTable, id: string, label?: string) {
  await commit([table], async (db, queue) => {
    const t = db.t(table);
    const cur = await t.get(id);
    await t.delete(id);
    const keys = SYNCED[table].natural;
    const match = keys && cur ? Object.fromEntries(keys.map((k) => [k, cur[k]])) : { id };
    queue({ kind: "delete", table, match }, [{ table, id }], label);
  });
}

/** Soft delete (kept on the server for Undo / history), removed from the local mirror. Returns the removed rows. */
export async function softDelete<T extends Row>(table: SyncedTable, ids: string[], label?: string): Promise<T[]> {
  const removed: T[] = [];
  const at = nowIso();
  await commit([table], async (db, queue) => {
    const t = db.t<T>(table);
    for (const id of ids) {
      const cur = await t.get(id);
      if (cur) removed.push(cur);
      await t.delete(id);
      queue({ kind: "update", table, id, patch: { deleted_at: at } }, [{ table, id }], label);
    }
  });
  return removed;
}

/** Undo a soft delete: put the rows back and clear deleted_at on the server. */
export async function restoreRows<T extends Row>(table: SyncedTable, rows: T[], label?: string) {
  await commit([table], async (db, queue) => {
    const t = db.t<T>(table);
    for (const r of rows) {
      await t.put({ ...r, deleted_at: null, updated_at: nowIso() });
      queue({ kind: "update", table, id: r.id, patch: { deleted_at: null } }, [{ table, id: r.id }], label);
    }
  });
}

/** Cache rows that came straight from the server (e.g. a food imported through an API route). No outbox op. */
export async function putLocal(table: SyncedTable, rows: Row[]) {
  if (!rows.length) return;
  await getDB().t(table).bulkPut(rows.filter((r) => !r.deleted_at));
}
