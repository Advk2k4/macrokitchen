import { describe, expect, it } from "vitest";
import { fmtClock, fmtDuration, isRinging, stepTimers, timeLeft } from "./engine";

describe("stepTimers", () => {
  it("finds plain durations", () => {
    expect(stepTimers({ text: "Simmer for 10 minutes, stirring." })).toEqual([{ sec: 600, label: "10 minutes" }]);
  });
  it("times ranges at the upper end", () => {
    expect(stepTimers({ text: "Air fry at 200°C for 12-15 min until charred" })[0]).toEqual({ sec: 900, label: "12–15 min" });
    expect(stepTimers({ text: "cook 3 to 4 mins a side" })[0].sec).toBe(240);
  });
  it("reads words, hours, seconds and halves", () => {
    expect(stepTimers({ text: "Marinate for an hour or two hours if you can" }).map((t) => t.sec)).toEqual([3600, 7200]);
    expect(stepTimers({ text: "rest half an hour" })[0].sec).toBe(1800);
    expect(stepTimers({ text: "Fry 30 seconds" })[0].sec).toBe(30);
    expect(stepTimers({ text: "bake 1.5 hrs" })[0].sec).toBe(5400);
  });
  it("puts the recipe's own timer first and drops duplicates", () => {
    expect(stepTimers({ text: "Pressure cook 8 min.", timer_sec: 480 })).toEqual([{ sec: 480, label: "8 min" }]);
    expect(stepTimers({ text: "Cook 5 min, then 2 min more", timer_sec: 900 }).map((t) => t.sec)).toEqual([900, 300, 120]);
  });
  it("ignores things that aren't durations", () => {
    expect(stepTimers({ text: "Add 2 tbsp oil and 1 minced onion" })).toEqual([]);
    expect(stepTimers({ text: "Heat to 180 degrees" })).toEqual([]);
  });
});

describe("formatting", () => {
  it("clock", () => {
    expect(fmtClock(125)).toBe("2:05");
    expect(fmtClock(3725)).toBe("1:02:05");
    expect(fmtClock(-3)).toBe("0:00");
    expect(fmtClock(59.2)).toBe("1:00");
  });
  it("duration", () => {
    expect(fmtDuration(600)).toBe("10 min");
    expect(fmtDuration(90)).toBe("1 min 30 s");
    expect(fmtDuration(45)).toBe("45 s");
    expect(fmtDuration(5400)).toBe("1 h 30 min");
  });
  it("time left and ringing", () => {
    const t = {
      id: "a",
      label: "x",
      step: 0,
      endsAt: 10_000,
      pausedLeft: null,
      total: 10,
    };
    expect(timeLeft(t, 4_000)).toBe(6);
    expect(isRinging(t, 9_999)).toBe(false);
    expect(isRinging(t, 10_000)).toBe(true);
    expect(isRinging({ ...t, done: true }, 20_000)).toBe(false);
    expect(timeLeft({ ...t, endsAt: null, pausedLeft: 42 }, 0)).toBe(42);
  });
});
