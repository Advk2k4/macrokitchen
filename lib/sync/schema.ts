import Dexie, { type Table } from "dexie";

/**
 * Local mirror of the synced Supabase tables (IndexedDB via Dexie).
 *
 * Every page reads from here (through useLiveQuery), and every write lands here first and is queued in
 * the outbox. The sync engine pushes the outbox and pulls server changes (delta by updated_at), so the
 * app works offline and other devices' edits appear within about a second via Realtime.
 */

export type Row = { id: string; updated_at?: string; deleted_at?: string | null; [k: string]: unknown };

export interface TableSpec {
  /** Dexie index list after the primary key */
  indexes: string;
  /** Natural key used by upserts (the server may own a different id for the same key) */
  natural?: string[];
  /** Only the last N days are pulled on first sync; older rows load on demand */
  windowColumn?: string;
}

export const SYNCED: Record<string, TableSpec> = {
  foods: { indexes: "household_id, barcode" },
  food_units: { indexes: "food_id" },
  staples: { indexes: "food_id" },
  recipes: { indexes: "updated_at" },
  recipe_ingredients: { indexes: "recipe_id, food_id" },
  batches: { indexes: "recipe_id" },
  photos: { indexes: "[entity_type+entity_id]" },
  food_logs: { indexes: "log_date, batch_id", windowColumn: "log_date" },
  body_weights: { indexes: "date", natural: ["user_id", "date"] },
  combos: { indexes: "sort" },
  combo_items: { indexes: "combo_id" },
  nutrition_targets: { indexes: "day_type" },
  training_schedule: { indexes: "weekday", natural: ["user_id", "weekday"] },
  day_overrides: { indexes: "date", natural: ["user_id", "date"] },
  pantry_items: { indexes: "food_id" },
  grocery_items: { indexes: "food_id" },
  meal_plan_entries: { indexes: "date" },
  stores: { indexes: "sort" },
};

export type SyncedTable = keyof typeof SYNCED & string;
export const SYNCED_TABLES = Object.keys(SYNCED) as SyncedTable[];

/** Days of food logs pulled on first sync */
export const LOG_WINDOW_DAYS = 30;

export type Op =
  | { kind: "insert"; table: SyncedTable; row: Row }
  | { kind: "update"; table: SyncedTable; id: string; patch: Record<string, unknown> }
  | { kind: "upsert"; table: SyncedTable; row: Row; onConflict: string }
  | { kind: "delete"; table: SyncedTable; match: Record<string, unknown> }
  | { kind: "rpc"; fn: string; args: Record<string, unknown> };

export interface OutboxEntry {
  seq?: number;
  op: Op;
  /** Rows this op touches; pulls won't overwrite them while the op is queued, and a rejected op refetches them */
  rows: { table: SyncedTable; id: string }[];
  /** Short human label for errors ("Save recipe") */
  label?: string;
  attempts: number;
  nextAt: number;
  createdAt: number;
}

export interface Meta {
  key: string;
  value: unknown;
}

export class LocalDB extends Dexie {
  outbox!: Table<OutboxEntry, number>;
  meta!: Table<Meta, string>;

  constructor(name = "macrokitchen") {
    super(name);
    const stores: Record<string, string> = { outbox: "++seq", meta: "key" };
    for (const [t, spec] of Object.entries(SYNCED)) stores[t] = spec.indexes ? `id, ${spec.indexes}` : "id";
    this.version(1).stores(stores);
  }

  t<T extends Row = Row>(name: SyncedTable): Table<T, string> {
    return this.table(name);
  }
}

let db: LocalDB | null = null;

export function getDB(): LocalDB {
  if (!db) db = new LocalDB();
  return db;
}

/** For tests */
export function setDB(next: LocalDB | null) {
  db = next;
}

export async function getMeta<T>(d: LocalDB, key: string): Promise<T | undefined> {
  return (await d.meta.get(key))?.value as T | undefined;
}

export async function setMeta(d: LocalDB, key: string, value: unknown) {
  await d.meta.put({ key, value });
}

/** Wipes every local table (sign-out or a different account signing in). */
export async function clearLocal(d: LocalDB) {
  await d.transaction("rw", d.tables, async () => {
    for (const t of d.tables) await t.clear();
  });
}
