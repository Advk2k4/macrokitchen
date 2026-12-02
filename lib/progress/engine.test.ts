import { describe, expect, it } from "vitest";
import { addDays } from "../dates";
import { movingAverage, projectGoal, trendSlope, weeklyReport, type DayTarget } from "./engine";

describe("weight trend", () => {
  it("averages the last 7 days of weigh-ins", () => {
    const t = movingAverage([
      { date: "2026-11-01", kg: 90 },
      { date: "2026-11-03", kg: 89 },
      { date: "2026-11-07", kg: 88 },
      { date: "2026-11-08", kg: 87 },
    ]);
    expect(t.map((p) => p.kg)).toEqual([90, 89.5, 89, 88]); // 11-08 window starts 11-02
  });

  it("slope in kg/day needs a few days of data", () => {
    const pts = Array.from({ length: 15 }, (_, i) => ({
      date: addDays("2026-11-01", i),
      kg: 90 - i * 0.1,
    }));
    expect(trendSlope(pts, "2026-11-15")).toBeCloseTo(-0.1, 5);
    expect(trendSlope(pts.slice(0, 3), "2026-11-03")).toBeNull();
  });
});

describe("projectGoal", () => {
  it("projects a date at the current rate", () => {
    expect(projectGoal(85, -0.5 / 7, 80, "2026-12-02")).toEqual({
      kind: "date",
      date: addDays("2026-12-02", 70),
      weeks: 10,
    });
  });
  it("handles reached, flat, the wrong way and missing data", () => {
    expect(projectGoal(80.1, -0.1, 80, "2026-12-02").kind).toBe("reached");
    expect(projectGoal(85, -0.001, 80, "2026-12-02").kind).toBe("flat");
    expect(projectGoal(85, 0.05, 80, "2026-12-02").kind).toBe("away");
    expect(projectGoal(85, null, 80, "2026-12-02").kind).toBe("unknown");
    expect(projectGoal(null, -0.1, 80, "2026-12-02").kind).toBe("unknown");
    expect(projectGoal(85, -0.005, 80, "2026-12-02").kind).toBe("flat"); // > 2 years
  });
  it("works for gaining toward a goal too", () => {
    expect(projectGoal(70, 0.25 / 7, 72, "2026-12-02")).toMatchObject({
      kind: "date",
      weeks: 8,
    });
  });
});

describe("weeklyReport", () => {
  const dates = Array.from({ length: 7 }, (_, i) => addDays("2026-11-30", i)); // Mon 30 Nov → Sun 6 Dec
  const high = (d: string) => ["2026-11-30", "2026-12-02"].includes(d);
  const targetFor = (d: string): DayTarget => (high(d) ? { dayType: "high", kcal: 2200, protein_g: 175 } : { dayType: "standard", kcal: 1900, protein_g: 165 });

  it("averages logged days only, counts hits, splits by day type, skips the future", () => {
    const eaten = new Map([
      ["2026-11-30", { kcal: 2150, protein_g: 172 }], // high: kcal ok, protein hit (within 5 g)
      ["2026-12-01", { kcal: 2300, protein_g: 120 }], // standard: over, missed
      ["2026-12-02", { kcal: 1500, protein_g: 180 }], // high: under, hit
    ]);
    const r = weeklyReport(dates, "2026-12-03", eaten, targetFor, () => "standard");
    expect(r.days.map((d) => d.date)).toEqual(dates.slice(0, 4));
    expect(r.logged).toBe(3);
    expect(r.avgKcal).toBe(1983);
    expect(r.avgProtein).toBe(157);
    expect(r.avgTargetKcal).toBe(2100);
    expect(r.proteinHit).toBe(2);
    expect(r.kcalOk).toBe(1);
    const hi = r.byType.find((t) => t.dayType === "high")!;
    expect(hi).toMatchObject({
      days: 2,
      logged: 2,
      avgKcal: 1825,
      proteinHit: 2,
      kcalOk: 1,
      targetKcal: 2200,
    });
    const st = r.byType.find((t) => t.dayType === "standard")!;
    expect(st).toMatchObject({
      days: 2,
      logged: 1,
      avgKcal: 2300,
      proteinHit: 0,
    });
  });

  it("empty week", () => {
    const r = weeklyReport(dates, "2026-12-06", new Map(), targetFor, () => "standard");
    expect(r.logged).toBe(0);
    expect(r.avgKcal).toBeNull();
    expect(r.byType.reduce((s, t) => s + t.days, 0)).toBe(7);
  });
});
