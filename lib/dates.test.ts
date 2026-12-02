import { describe, expect, it } from "vitest";
import { isoDate, logicalDate } from "./dates";

describe("logicalDate", () => {
  it("treats 1:30 am as the previous day with a 3 am rollover", () => {
    expect(isoDate(logicalDate(new Date(2026, 11, 2, 1, 30), 3))).toBe("2026-12-01");
  });
  it("keeps 3:00 am on the same day", () => {
    expect(isoDate(logicalDate(new Date(2026, 11, 2, 3, 0), 3))).toBe("2026-12-02");
  });
  it("handles month and year boundaries", () => {
    expect(isoDate(logicalDate(new Date(2027, 0, 1, 2, 0), 3))).toBe("2026-12-31");
  });
  it("rollover 0 means plain local date", () => {
    expect(isoDate(logicalDate(new Date(2026, 11, 2, 0, 5), 0))).toBe("2026-12-02");
  });
});

import { addDays, parseIso } from "./dates";
describe("addDays", () => {
  it("crosses months, years and DST", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(addDays("2026-03-08", 1)).toBe("2026-03-09"); // US DST start
    expect(parseIso("2026-12-01").getDate()).toBe(1);
  });
});
