import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { RemoteError, SyncEngine, type Remote } from "./engine";
import { type Cursor, cursorAfter, isPermanentError, pullStart, shouldApplyTombstone, type Tombstone } from "./merge";
import { deleteRow, insertRows, restoreRows, setEngine, softDelete, updateRow, upsertRow } from "./mutate";
import { LocalDB, type Op, type Row, SYNCED, type SyncedTable, setDB } from "./schema";

/** In-memory server: a clock, tables, tombstones, and switches for offline / rejection. */
class FakeServer implements Remote {
  clock = Date.parse("2026-12-02T10:00:00Z");
  tables: Record<string, Map<string, Row>> = {};
  tombs: Tombstone[] = [];
  offline = false;
  reject: ((op: Op) => RemoteError | null) | null = null;
  execCount = 0;

  tick() {
    this.clock += 1000;
    return new Date(this.clock).toISOString();
  }
  t(name: string) {
    return (this.tables[name] ??= new Map());
  }
  /** Simulates another device writing directly on the server */
  write(table: string, row: Row) {
    const at = this.tick();
    const cur = this.t(table).get(row.id);
    this.t(table).set(row.id, { created_at: at, deleted_at: null, ...cur, ...row, updated_at: at });
  }
  hardDelete(table: string, id: string) {
    this.t(table).delete(id);
    this.tombs.push({ id: this.tombs.length + 1, table_name: table, row_id: id, deleted_at: this.tick() });
  }
  private net() {
    if (this.offline) throw new RemoteError("Failed to fetch", false);
  }
  private page<T>(rows: T[], col: (r: T) => string, id: (r: T) => string, after: Cursor | null, limit: number) {
    return rows
      .filter((r) => !after || cursorAfter({ at: col(r), id: id(r) }, after))
      .sort((a, b) => (cursorAfter({ at: col(a), id: id(a) }, { at: col(b), id: id(b) }) ? 1 : -1))
      .slice(0, limit);
  }
  async pull(table: SyncedTable, after: Cursor | null, limit: number, windowFrom?: string) {
    this.net();
    let rows = [...this.t(table).values()];
    const wc = SYNCED[table].windowColumn;
    if (windowFrom && wc) rows = rows.filter((r) => (r[wc] as string) >= windowFrom);
    return this.page(rows, (r) => r.updated_at!, (r) => r.id, after, limit);
  }
  async pullTombstones(after: Cursor | null, limit: number) {
    this.net();
    const pad = (t: Tombstone) => String(t.id).padStart(20, "0");
    return this.page(this.tombs, (t) => t.deleted_at, pad, after ? { ...after, id: after.id } : null, limit);
  }
  async fetchRows(table: SyncedTable, ids: string[]) {
    this.net();
    return ids.map((id) => this.t(table).get(id)).filter(Boolean) as Row[];
  }
  async fetchRange(table: SyncedTable, column: string, from: string, to: string) {
    this.net();
    return [...this.t(table).values()].filter((r) => (r[column] as string) >= from && (r[column] as string) <= to);
  }
  async exec(op: Op) {
    this.net();
    this.execCount++;
    const err = this.reject?.(op);
    if (err) throw err;
    if (op.kind === "insert") {
      if (this.t(op.table).has(op.row.id)) throw new RemoteError("duplicate key", true, "23505");
      const { updated_at: _u, ...row } = op.row;
      void _u;
      this.write(op.table, row as Row);
      return this.t(op.table).get(op.row.id)!;
    }
    if (op.kind === "update") {
      if (!this.t(op.table).has(op.id)) return null;
      this.write(op.table, { id: op.id, ...op.patch });
      return this.t(op.table).get(op.id)!;
    }
    if (op.kind === "upsert") {
      const keys = op.onConflict.split(",");
      const existing = [...this.t(op.table).values()].find((r) => keys.every((k) => r[k] === op.row[k]));
      const { updated_at: _u, ...row } = op.row;
      void _u;
      this.write(op.table, { ...row, id: existing?.id ?? op.row.id } as Row);
      return this.t(op.table).get(existing?.id ?? op.row.id)!;
    }
    if (op.kind === "delete") {
      for (const r of [...this.t(op.table).values()]) {
        if (Object.entries(op.match).every(([k, v]) => r[k] === v)) this.hardDelete(op.table, r.id);
      }
      return null;
    }
    return null;
  }
}

let db: LocalDB;
let server: FakeServer;
let engine: SyncEngine;
let online = true;
let n = 0;

beforeEach(() => {
  db = new LocalDB(`test-${++n}`);
  setDB(db);
  server = new FakeServer();
  online = true;
  engine = new SyncEngine(db, server, { now: () => server.clock + 60_000, today: () => "2026-12-02", isOnline: () => online });
  setEngine(engine);
});

afterEach(async () => {
  engine.stop();
  await engine.sync([]).catch(() => {});
  setEngine(null);
  db.close();
  await db.delete();
});

const user = "u1";
const log = (over: Partial<Row> = {}): Row => ({ id: crypto.randomUUID(), user_id: user, log_date: "2026-12-02", name: "Eggs", kcal: 140, ...over });

describe("merge rules", () => {
  it("starts delta pulls 10 s before the cursor", () => {
    expect(pullStart(undefined)).toBeNull();
    expect(pullStart({ at: "2026-12-02T10:00:10.000Z", id: "x" })).toEqual({ at: "2026-12-02T10:00:00.000Z", id: "" });
  });

  it("orders cursors by timestamp then id, across timestamp formats", () => {
    expect(cursorAfter({ at: "2026-12-02T10:00:01+00:00", id: "a" }, { at: "2026-12-02T10:00:00.000Z", id: "z" })).toBe(true);
    expect(cursorAfter({ at: "2026-12-02T10:00:00+00:00", id: "b" }, { at: "2026-12-02T10:00:00.000Z", id: "a" })).toBe(true);
    expect(cursorAfter({ at: "2026-12-02T10:00:00+00:00", id: "a" }, { at: "2026-12-02T10:00:00.000Z", id: "a" })).toBe(false);
  });

  it("classifies errors", () => {
    expect(isPermanentError("23503")).toBe(true); // FK violation
    expect(isPermanentError("42501")).toBe(true); // RLS
    expect(isPermanentError("P0002")).toBe(true); // raised
    expect(isPermanentError("PGRST301")).toBe(false); // JWT expired: retry after refresh
    expect(isPermanentError("")).toBe(false); // network
    expect(isPermanentError("57014")).toBe(false); // statement timeout
  });

  it("skips tombstones for rows with pending edits or recreated later", () => {
    const t: Tombstone = { id: 1, table_name: "food_logs", row_id: "r", deleted_at: "2026-12-02T10:00:00Z" };
    expect(shouldApplyTombstone(t, { id: "r", updated_at: "2026-12-02T09:00:00Z" }, new Set())).toBe(true);
    expect(shouldApplyTombstone(t, { id: "r", updated_at: "2026-12-02T11:00:00Z" }, new Set())).toBe(false);
    expect(shouldApplyTombstone(t, { id: "r", updated_at: "2026-12-02T09:00:00Z" }, new Set(["food_logs:r"]))).toBe(false);
    expect(shouldApplyTombstone(t, undefined, new Set())).toBe(false);
  });
});

describe("SyncEngine", () => {
  it("first sync pulls everything visible, with food logs limited to the last 30 days", async () => {
    server.write("recipes", { id: "r1", title: "Chicken 65" });
    server.write("food_logs", log({ id: "new", log_date: "2026-11-20" }));
    server.write("food_logs", log({ id: "old", log_date: "2026-09-01" }));
    await engine.sync();
    expect((await db.t("recipes").get("r1"))?.title).toBe("Chicken 65");
    expect(await db.t("food_logs").get("new")).toBeTruthy();
    expect(await db.t("food_logs").get("old")).toBeUndefined();

    // viewing an old day loads that range on demand
    await engine.ensureWindow("food_logs", "2026-09-01");
    expect(await db.t("food_logs").get("old")).toBeTruthy();
  });

  it("delta pull only fetches changes, and applies edits, soft deletes and hard deletes from other devices", async () => {
    server.write("recipes", { id: "r1", title: "Dal" });
    server.write("recipes", { id: "r2", title: "Rajma" });
    server.write("recipes", { id: "r3", title: "Paneer" });
    await engine.sync();
    expect(await db.t("recipes").count()).toBe(3);

    server.write("recipes", { id: "r1", title: "Dal tadka" });
    server.write("recipes", { id: "r2", deleted_at: new Date(server.clock).toISOString() });
    server.hardDelete("recipes", "r3");
    await engine.sync();
    expect((await db.t("recipes").get("r1"))?.title).toBe("Dal tadka");
    expect(await db.t("recipes").get("r2")).toBeUndefined();
    expect(await db.t("recipes").get("r3")).toBeUndefined();
  });

  it("paginates large pulls", async () => {
    for (let i = 0; i < 1203; i++) server.write("foods", { id: `f${String(i).padStart(5, "0")}`, name: `Food ${i}` });
    await engine.sync();
    expect(await db.t("foods").count()).toBe(1203);
  });

  it("offline writes apply locally, queue, and sync in order when back online", async () => {
    online = false;
    server.offline = true;
    const [a] = await insertRows("food_logs", [log({ name: "Oats" })]);
    await updateRow("food_logs", a.id, { kcal: 300 });
    await engine.sync();
    expect((await db.t("food_logs").get(a.id))?.kcal).toBe(300);
    expect(await db.outbox.count()).toBe(2);
    expect(server.t("food_logs").size).toBe(0);

    online = true;
    server.offline = false;
    await engine.sync();
    expect(await db.outbox.count()).toBe(0);
    expect(server.t("food_logs").get(a.id)?.kcal).toBe(300);
    // local copy replaced by the server's (server timestamps)
    expect((await db.t("food_logs").get(a.id))?.updated_at).toBe(server.t("food_logs").get(a.id)?.updated_at);
  });

  it("a network failure mid-push keeps the op and backs off", async () => {
    await insertRows("food_logs", [log()]);
    server.offline = true;
    await engine.sync();
    const [e] = await db.outbox.toArray();
    expect(e.attempts).toBe(1);
    expect(e.nextAt).toBeGreaterThan(server.clock);
    server.offline = false;
    server.clock += 5000;
    await engine.sync();
    expect(await db.outbox.count()).toBe(0);
  });

  it("pulls don't overwrite rows with queued local edits", async () => {
    server.write("recipes", { id: "r1", title: "Dal" });
    await engine.sync();
    online = false;
    await updateRow("recipes", "r1", { title: "Mine" });
    server.write("recipes", { id: "r1", title: "Theirs", notes: "x" });
    await engine.pull(["recipes"]);
    expect((await db.t("recipes").get("r1"))?.title).toBe("Mine");

    // once pushed, the server is last-write-wins on the fields we changed
    online = true;
    await engine.sync();
    expect(server.t("recipes").get("r1")?.title).toBe("Mine");
    expect((await db.t("recipes").get("r1"))?.notes).toBe("x");
  });

  it("a rejected insert is dropped and removed locally; later ops still go through", async () => {
    const rejected: string[] = [];
    engine = new SyncEngine(db, server, { now: () => server.clock + 60_000, onRejected: (l, m) => rejected.push(`${l}: ${m}`) });
    setEngine(engine);
    server.reject = (op) => (op.kind === "insert" && op.row.name === "Bad" ? new RemoteError("violates check constraint", true, "23514") : null);
    const [bad] = await insertRows("food_logs", [log({ name: "Bad" })], "Log food");
    const [good] = await insertRows("food_logs", [log({ name: "Good" })]);
    await engine.sync();
    expect(await db.t("food_logs").get(bad.id)).toBeUndefined();
    expect(await db.t("food_logs").get(good.id)).toBeTruthy();
    expect(rejected).toEqual(["Log food: violates check constraint"]);
    expect(engine.getStatus().error).toContain("Log food");
  });

  it("a rejected update reverts to the server copy", async () => {
    server.write("recipes", { id: "r1", title: "Dal" });
    await engine.sync();
    server.reject = () => new RemoteError("permission denied", true, "42501");
    await updateRow("recipes", "r1", { title: "Hacked" });
    expect((await db.t("recipes").get("r1"))?.title).toBe("Hacked");
    await engine.sync();
    expect((await db.t("recipes").get("r1"))?.title).toBe("Dal");
  });

  it("a duplicate insert after a lost response counts as success", async () => {
    const [a] = await insertRows("food_logs", [log()]);
    server.write("food_logs", { ...a, updated_at: undefined } as Row); // the first attempt actually landed
    await engine.sync();
    expect(await db.outbox.count()).toBe(0);
    expect(await db.t("food_logs").get(a.id)).toBeTruthy();
  });

  it("natural-key upserts adopt the server's id when the key already exists", async () => {
    server.write("body_weights", { id: "server-id", user_id: user, date: "2026-12-02", kg: 86.4 });
    online = false; // offline device never saw it
    const local = await upsertRow("body_weights", { user_id: user, date: "2026-12-02", kg: 86.1 });
    expect(local.id).not.toBe("server-id");
    online = true;
    await engine.sync();
    const rows = await db.t("body_weights").toArray();
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe("server-id");
    expect(rows[0].kg).toBe(86.1);
  });

  it("hard deletes by natural key reach the server row even if ids differ", async () => {
    server.write("day_overrides", { id: "s1", user_id: user, date: "2026-12-02", day_type: "high" });
    online = false;
    const o = await upsertRow("day_overrides", { user_id: user, date: "2026-12-02", day_type: "high" });
    await deleteRow("day_overrides", o.id);
    online = true;
    await engine.sync();
    expect(server.t("day_overrides").size).toBe(0);
    expect(await db.t("day_overrides").count()).toBe(0);
  });

  it("soft delete + undo round-trips", async () => {
    const [a] = await insertRows("food_logs", [log()]);
    await engine.sync();
    const removed = await softDelete("food_logs", [a.id]);
    expect(await db.t("food_logs").get(a.id)).toBeUndefined();
    await restoreRows("food_logs", removed);
    await engine.sync();
    expect(await db.t("food_logs").get(a.id)).toBeTruthy();
    expect(server.t("food_logs").get(a.id)?.deleted_at).toBeNull();
  });

  it("tombstones don't remove a row we're still editing offline", async () => {
    server.write("recipes", { id: "r1", title: "Dal" });
    await engine.sync();
    await updateRow("recipes", "r1", { title: "Edited" });
    server.offline = true;
    await engine.sync(); // push fails, op stays queued
    server.offline = false;
    server.hardDelete("recipes", "r1");
    await engine.pull();
    expect(await db.t("recipes").get("r1")).toBeTruthy();
  });

  it("merges overlapping sync calls", async () => {
    server.write("recipes", { id: "r1", title: "Dal" });
    await Promise.all([engine.sync(), engine.sync(["recipes"]), engine.sync(["deleted_rows"])]);
    expect(await db.t("recipes").count()).toBe(1);
  });
});
