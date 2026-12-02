// Cooking mode helpers: timers found in step text, countdown formatting. Pure, so it's unit-tested.

export interface StepTimer {
  /** seconds */
  sec: number;
  /** what the step text said, e.g. "10–12 min" */
  label: string;
}

const UNIT_SEC: Record<string, number> = {
  s: 1,
  sec: 1,
  secs: 1,
  second: 1,
  seconds: 1,
  m: 60,
  min: 60,
  mins: 60,
  minute: 60,
  minutes: 60,
  h: 3600,
  hr: 3600,
  hrs: 3600,
  hour: 3600,
  hours: 3600,
};
const WORDS: Record<string, number> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  fifteen: 15,
  twenty: 20,
  thirty: 30,
  half: 0.5,
};

const NUM = String.raw`(\d+(?:\.\d+)?|½|${Object.keys(WORDS).join("|")})`;
// "10 min", "10-12 minutes", "10 to 12 mins", "1½ hours", "half an hour", "30 seconds", "1 hr"
const RE = new RegExp(String.raw`\b${NUM}(?:\s*(?:-|–|to)\s*${NUM})?\s*(?:an?\s+)?(seconds?|secs?|minutes?|mins?|hours?|hrs?|hr)\b`, "gi");

function num(s: string): number {
  if (s === "½") return 0.5;
  const w = WORDS[s.toLowerCase()];
  if (w != null) return w;
  return parseFloat(s.replace("½", ".5"));
}

/**
 * Timers for a step: the recipe's own timer_sec first, then every duration mentioned in the text.
 * A range ("10–12 min") times the upper end, since you check early anyway. Duplicates are dropped.
 */
export function stepTimers(step: { text: string; timer_sec?: number | null }): StepTimer[] {
  const out: StepTimer[] = [];
  const seen = new Set<number>();
  const push = (sec: number, label: string) => {
    sec = Math.round(sec);
    if (!(sec >= 5) || sec > 24 * 3600 || seen.has(sec)) return;
    seen.add(sec);
    out.push({ sec, label });
  };
  if (step.timer_sec) push(step.timer_sec, fmtDuration(step.timer_sec));
  for (const m of step.text.matchAll(RE)) {
    const [whole, a, b, unit] = m;
    const per = UNIT_SEC[unit.toLowerCase()] ?? 60;
    const hi = b ? num(b) : num(a);
    if (!Number.isFinite(hi)) continue;
    push(
      hi * per,
      whole
        .trim()
        .replace(/\s+/g, " ")
        .replace(/\s*-\s*/, "–"),
    );
  }
  return out;
}

/** 3725 → "1:02:05", 125 → "2:05", negative → "0:00". */
export function fmtClock(sec: number): string {
  const s = Math.max(0, Math.ceil(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const mm = h ? String(m).padStart(2, "0") : String(m);
  return `${h ? `${h}:` : ""}${mm}:${String(r).padStart(2, "0")}`;
}

/** 600 → "10 min", 90 → "1 min 30 s", 45 → "45 s", 5400 → "1 h 30 min". */
export function fmtDuration(sec: number): string {
  const s = Math.round(sec);
  if (s < 60) return `${s} s`;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return [h && `${h} h`, m && `${m} min`, !h && r && `${r} s`].filter(Boolean).join(" ");
}

export interface RunningTimer {
  id: string;
  label: string;
  step: number;
  /** epoch ms when it rings; null while paused */
  endsAt: number | null;
  /** seconds left when paused */
  pausedLeft: number | null;
  total: number;
  /** rang and was acknowledged */
  done?: boolean;
}

export const timeLeft = (t: RunningTimer, now: number) => (t.endsAt != null ? (t.endsAt - now) / 1000 : (t.pausedLeft ?? 0));
export const isRinging = (t: RunningTimer, now: number) => !t.done && t.endsAt != null && t.endsAt <= now;
