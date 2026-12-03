// Undo safety for AI actions. Pure.

const time = (v: unknown) => (typeof v === "string" || v instanceof Date ? new Date(v).getTime() : NaN);

/**
 * True when the row was changed after the AI wrote it (someone edited, checked off or deleted it since), so
 * reverting would silently throw that change away. Compares the row's current updated_at with the one the AI
 * recorded in action_log.after. A missing snapshot or row counts as "not edited" / "gone" respectively.
 */
export function editedSince(current: { updated_at?: unknown } | null | undefined, after: unknown): boolean {
  if (!current) return true;
  const recorded = time((after as { updated_at?: unknown } | null)?.updated_at);
  const now = time(current.updated_at);
  if (Number.isNaN(recorded) || Number.isNaN(now)) return false;
  return now > recorded;
}
