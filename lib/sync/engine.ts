import {
  advanceCursor,
  backoffMs,
  type Cursor,
  pendingKeys,
  pullStart,
  remoteAction,
  rowKey,
  shouldApplyTombstone,
  type Tombstone,
} from "./merge";
import { LOG_WINDOW_DAYS, type LocalDB, type Op, type OutboxEntry, type Row, SYNCED, SYNCED_TABLES, type SyncedTable, getMeta, setMeta } from "./schema";

export class RemoteError extends Error {
  constructor(
    message: string,
    public permanent: boolean,
    public code?: string,
  ) {
    super(message);
  }
}

/** The server side of sync. The Supabase implementation lives in remote.ts; tests use an in-memory fake. */
export interface Remote {
  /** Rows changed after `after` (keyset on updated_at, id), oldest first. */
  pull(table: SyncedTable, after: Cursor | null, limit: number, windowFrom?: string): Promise<Row[]>;
  /** Tombstones after `after` (keyset on deleted_at, id), oldest first. */
  pullTombstones(after: Cursor | null, limit: number): Promise<Tombstone[]>;
  /** Current server copies of these rows (missing = gone). */
  fetchRows(table: SyncedTable, ids: string[]): Promise<Row[]>;
  /** Rows whose `column` is within [from, to] (on-demand history). */
  fetchRange(table: SyncedTable, column: string, from: string, to: string): Promise<Row[]>;
  /** Runs one outbox op; returns the server row for insert/update/upsert when there is one. */
  exec(op: Op): Promise<Row | null>;
  /** Realtime: calls back with the table name whenever something changes. Returns unsubscribe. */
  subscribe?(onChange: (table: string) => void, onStatus: (live: boolean) => void): () => void;
}

export interface SyncStatus {
  online: boolean;
  syncing: boolean;
  /** Realtime channel connected */
  live: boolean;
  pending: number;
  lastSyncAt: number | null;
  /** Most recent push failure (rejected change) */
  error: string | null;
}

const PAGE = 500;

export interface EngineOptions {
  now?: () => number;
  /** Local "today" (YYYY-MM-DD), used for the first-sync log window */
  today?: () => string;
  isOnline?: () => boolean;
  onRejected?: (label: string, message: string) => void;
}

function isoMinusDays(iso: string, days: number) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

export class SyncEngine {
  private listeners = new Set<(s: SyncStatus) => void>();
  private status: SyncStatus = { online: true, syncing: false, live: false, pending: 0, lastSyncAt: null, error: null };
  private running: Promise<void> | null = null;
  private again: Set<string> | "all" | null = null;
  private pushTimer: ReturnType<typeof setTimeout> | null = null;
  private now: () => number;
  private today: () => string;
  private isOnline: () => boolean;

  constructor(
    public db: LocalDB,
    public remote: Remote,
    private opts: EngineOptions = {},
  ) {
    this.now = opts.now ?? Date.now;
    this.today = opts.today ?? (() => new Date().toISOString().slice(0, 10));
    this.isOnline = opts.isOnline ?? (() => true);
  }

  // ── status ────────────────────────────────────────────────

  getStatus() {
    return this.status;
  }

  subscribe(fn: (s: SyncStatus) => void) {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }

  private set(patch: Partial<SyncStatus>) {
    this.status = { ...this.status, ...patch };
    for (const l of this.listeners) l(this.status);
  }

  async refreshPending() {
    this.set({ pending: await this.db.outbox.count(), online: this.isOnline() });
  }

  setLive(live: boolean) {
    this.set({ live });
  }

  // ── scheduling ────────────────────────────────────────────

  /** Push soon (coalesces bursts of local writes into one round of requests). */
  schedulePush(delay = 50) {
    if (this.stopped) return;
    void this.refreshPending().catch(() => {});
    if (this.pushTimer) return;
    this.pushTimer = setTimeout(() => {
      this.pushTimer = null;
      if (!this.stopped) void this.sync([]).catch(() => {});
    }, delay);
  }

  private stopped = false;

  /** Stop timers (sign-out, tests). */
  stop() {
    this.stopped = true;
    if (this.pushTimer) clearTimeout(this.pushTimer);
    this.pushTimer = null;
    this.listeners.clear();
  }

  /**
   * Push the outbox, then pull. `tables` limits the pull (Realtime tells us which table changed;
   * "deleted_rows" means tombstones); an empty list pushes only; undefined pulls everything.
   * Overlapping calls are merged.
   */
  sync(tables?: string[]): Promise<void> {
    if (this.running) {
      if (tables === undefined || this.again === "all") this.again = "all";
      else this.again = new Set([...(this.again ?? []), ...tables]);
      return this.running;
    }
    this.running = (async () => {
      let next: string[] | undefined = tables;
      for (;;) {
        await this.runOnce(next);
        if (!this.again) break;
        next = this.again === "all" ? undefined : [...this.again];
        this.again = null;
      }
    })().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async runOnce(tables?: string[]) {
    if (!this.isOnline()) {
      this.set({ online: false });
      await this.refreshPending();
      return;
    }
    this.set({ syncing: true, online: true });
    try {
      await this.push();
      const list = tables === undefined ? SYNCED_TABLES : SYNCED_TABLES.filter((t) => tables.includes(t));
      const tomb = tables === undefined || tables.includes("deleted_rows");
      if (list.length || tomb) await this.pull(list, tomb);
      this.set({ lastSyncAt: this.now() });
    } catch (e) {
      // network trouble mid-pull: try again on the next trigger
      if (!(e instanceof RemoteError) || !e.permanent) this.set({ online: this.isOnline() });
    } finally {
      this.set({ syncing: false });
      await this.refreshPending();
    }
  }

  // ── push ──────────────────────────────────────────────────

  /** Sends queued changes in order. Returns false if it stopped on a network error. */
  async push(): Promise<boolean> {
    for (;;) {
      const e = await this.db.outbox.orderBy("seq").first();
      if (!e) return true;
      if (e.nextAt > this.now()) return false;
      try {
        let res: Row | null;
        try {
          res = await this.remote.exec(e.op);
        } catch (err) {
          // an insert retried after its response was lost: the row is already there
          if (err instanceof RemoteError && err.code === "23505" && e.op.kind === "insert") res = null;
          else throw err;
        }
        await this.db.outbox.delete(e.seq!);
        await this.applyPushResult(e, res);
      } catch (err) {
        if (err instanceof RemoteError && err.permanent) {
          await this.db.outbox.delete(e.seq!);
          await this.revert(e);
          const label = e.label ?? "Change";
          this.set({ error: `${label}: ${err.message}` });
          this.opts.onRejected?.(label, err.message);
          continue;
        }
        const attempts = e.attempts + 1;
        await this.db.outbox.update(e.seq!, { attempts, nextAt: this.now() + backoffMs(attempts) });
        return false;
      }
    }
  }

  private async stillPending(table: string, id: string) {
    const all = await this.db.outbox.toArray();
    return pendingKeys(all).has(rowKey(table, id));
  }

  private async applyPushResult(e: OutboxEntry, res: Row | null) {
    const op = e.op;
    if (op.kind === "rpc" || op.kind === "delete") return;
    const t = this.db.t(op.table);
    if (!res) {
      if (op.kind === "insert") return; // duplicate insert: the next pull brings the server copy
      const id = op.kind === "update" ? op.id : op.row.id;
      if (await this.stillPending(op.table, id)) return;
      const [fresh] = await this.remote.fetchRows(op.table, [id]);
      if (fresh && !fresh.deleted_at) await t.put(fresh);
      else await t.delete(id);
      return;
    }
    const localId = op.kind === "update" ? op.id : op.row.id;
    if (op.kind === "upsert" && res.id !== localId) {
      // natural key already existed on the server under another id: adopt the server's row,
      // unless later queued ops (e.g. a delete) still refer to the local one
      if (await this.stillPending(op.table, localId)) return;
      await t.delete(localId);
    }
    if (await this.stillPending(op.table, res.id)) return;
    if (res.deleted_at) await t.delete(res.id);
    else await t.put(res);
  }

  /** A rejected change: drop the optimistic local copy and fall back to what the server has. */
  private async revert(e: OutboxEntry) {
    if (e.op.kind === "insert") {
      if (!(await this.stillPending(e.op.table, e.op.row.id))) await this.db.t(e.op.table).delete(e.op.row.id);
      return;
    }
    const byTable = new Map<SyncedTable, string[]>();
    for (const r of e.rows) byTable.set(r.table, [...(byTable.get(r.table) ?? []), r.id]);
    for (const [table, ids] of byTable) {
      let fresh: Row[] = [];
      try {
        fresh = await this.remote.fetchRows(table, ids);
      } catch {
        continue; // offline: the next full pull won't fix it, but the row will be corrected on its next server change
      }
      const found = new Map(fresh.map((r) => [r.id, r]));
      for (const id of ids) {
        if (await this.stillPending(table, id)) continue;
        const r = found.get(id);
        if (r && !r.deleted_at) await this.db.t(table).put(r);
        else await this.db.t(table).delete(id);
      }
    }
  }

  // ── pull ──────────────────────────────────────────────────

  async pull(tables: readonly SyncedTable[] = SYNCED_TABLES, withTombstones = true) {
    for (const table of tables) await this.pullTable(table);
    if (withTombstones) await this.pullTombstones();
  }

  private async pullTable(table: SyncedTable) {
    const key = `cursor:${table}`;
    let cursor = await getMeta<Cursor>(this.db, key);
    const spec = SYNCED[table];
    let windowFrom: string | undefined;
    if (!cursor && spec.windowColumn) {
      windowFrom = isoMinusDays(this.today(), LOG_WINDOW_DAYS);
    }
    let after = pullStart(cursor);
    for (;;) {
      const rows = await this.remote.pull(table, after, PAGE, windowFrom);
      if (!rows.length) break;
      await this.applyRemote(table, rows);
      cursor = advanceCursor(cursor, rows);
      const last = rows[rows.length - 1];
      after = { at: last.updated_at as string, id: last.id };
      if (rows.length < PAGE) break;
    }
    if (cursor) await setMeta(this.db, key, cursor);
    if (windowFrom) await setMeta(this.db, `window:${table}`, windowFrom);
  }

  private async applyRemote(table: SyncedTable, rows: Row[]) {
    const t = this.db.t(table);
    await this.db.transaction("rw", t, this.db.outbox, async () => {
      const pending = pendingKeys(await this.db.outbox.toArray());
      const puts: Row[] = [];
      const dels: string[] = [];
      for (const r of rows) {
        const a = remoteAction(table, r, pending);
        if (a.type === "put") puts.push(a.row);
        else if (a.type === "delete") dels.push(a.id);
      }
      if (puts.length) await t.bulkPut(puts);
      if (dels.length) await t.bulkDelete(dels);
    });
  }

  private async pullTombstones() {
    const key = "cursor:deleted_rows";
    let cursor = await getMeta<Cursor>(this.db, key);
    // First sync starts from the oldest tombstone (they're pruned after 90 days, so it's a small read):
    // a device clock can't be trusted to pick a starting point on the server's timeline.
    let after = pullStart(cursor);
    for (;;) {
      const rows = await this.remote.pullTombstones(after, PAGE);
      if (!rows.length) break;
      await this.db.transaction("rw", [this.db.outbox, ...SYNCED_TABLES.map((t) => this.db.t(t))], async () => {
        const pending = pendingKeys(await this.db.outbox.toArray());
        for (const tb of rows) {
          if (!(tb.table_name in SYNCED)) continue;
          const t = this.db.t(tb.table_name as SyncedTable);
          const local = await t.get(tb.row_id);
          if (shouldApplyTombstone(tb, local, pending)) await t.delete(tb.row_id);
        }
      });
      const asRows = rows.map((r) => ({ id: String(r.id).padStart(20, "0"), deleted_at: r.deleted_at }) as Row);
      cursor = advanceCursor(cursor, asRows, "deleted_at");
      const last = asRows[asRows.length - 1];
      after = { at: last.deleted_at as string, id: last.id };
      if (rows.length < PAGE) break;
    }
    if (cursor) await setMeta(this.db, key, cursor);
  }

  // ── on-demand history ─────────────────────────────────────

  /** Makes sure rows older than the first-sync window are local (e.g. viewing food logs from last year). */
  async ensureWindow(table: SyncedTable, from: string): Promise<void> {
    const spec = SYNCED[table];
    if (!spec.windowColumn) return;
    const loaded = await getMeta<string>(this.db, `window:${table}`);
    if (!loaded || from >= loaded || !this.isOnline()) return;
    const to = isoMinusDays(loaded, 1);
    const rows = await this.remote.fetchRange(table, spec.windowColumn, from, to);
    await this.applyRemote(table, rows);
    await setMeta(this.db, `window:${table}`, from);
  }
}
