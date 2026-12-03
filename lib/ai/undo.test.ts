import { describe, expect, it } from "vitest";
import { editedSince } from "./undo";

describe("undo safety", () => {
  const after = { id: "r1", updated_at: "2026-12-02T20:00:00.123456+00:00" };
  it("allows undo when nothing changed since the AI wrote it", () => {
    expect(editedSince({ updated_at: "2026-12-02T20:00:00.123456+00:00" }, after)).toBe(false);
    expect(editedSince({ updated_at: "2026-12-02T20:00:00.123Z" }, after)).toBe(false);
  });
  it("blocks undo when the row was edited later, or is gone", () => {
    expect(editedSince({ updated_at: "2026-12-02T20:05:00+00:00" }, after)).toBe(true);
    expect(editedSince(null, after)).toBe(true);
  });
  it("doesn't block on a missing snapshot", () => {
    expect(editedSince({ updated_at: "2026-12-02T20:05:00+00:00" }, null)).toBe(false);
  });
});
