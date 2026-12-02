/**
 * The "logical" day: before `rolloverHour` (default 3 am) still counts as yesterday,
 * so a 1 am snack lands on the day you were actually eating.
 */
export function logicalDate(now: Date = new Date(), rolloverHour = 3): Date {
  const d = new Date(now);
  d.setHours(d.getHours() - rolloverHour);
  return d;
}

/** Local YYYY-MM-DD (not UTC). */
export function isoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** Shift a YYYY-MM-DD date by whole days (local time, DST-safe). */
export function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  return isoDate(new Date(y, m - 1, d + days));
}

/** YYYY-MM-DD → local Date at midnight. */
export function parseIso(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
}
