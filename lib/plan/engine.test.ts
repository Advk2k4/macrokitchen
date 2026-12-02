import { describe, expect, it } from "vitest";
import { plannedNeeds } from "../grocery/engine";
import { batchPerServing, cookFactor, draftEntries, groupPos, groupsOf, plannedFor, prepEntries, shiftEntries, weekDays, weekLabel, weekStart, type PlanEntry } from "./engine";

let n = 0;
const id = () => `id${++n}`;
const entry = (over: Partial<PlanEntry>): PlanEntry => ({
  id: id(),
  household_id: "h",
  date: "2026-12-07",
  slot: "lunch",
  recipe_id: "c65",
  batch_id: null,
  title: null,
  servings: 1,
  for_user_ids: ["me"],
  batch_group_id: null,
  status: "planned",
  ...over,
});

describe("weeks", () => {
  it("starts on Monday", () => {
    expect(weekStart("2026-12-02")).toBe("2026-11-30"); // Wednesday
    expect(weekStart("2026-11-30")).toBe("2026-11-30"); // Monday
    expect(weekStart("2026-12-06")).toBe("2026-11-30"); // Sunday belongs to the week before
  });
  it("lists 7 days and labels across months", () => {
    expect(weekDays("2026-12-28")).toEqual(["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"]);
    expect(weekLabel("2026-12-07")).toBe("Dec 7 – 13");
    expect(weekLabel("2026-12-28")).toBe("Dec 28 – Jan 3");
  });
});

describe("batch-prep groups", () => {
  const base = { household_id: "h", recipe_id: "c65", title: null, servings: 1, for_user_ids: ["me"] };

  it("spreads one prep over Mon–Wed lunches, cook day first", () => {
    const rows = prepEntries(base, [{ date: "2026-12-09", slot: "lunch" }, { date: "2026-12-07", slot: "lunch" }, { date: "2026-12-08", slot: "lunch" }, { date: "2026-12-07", slot: "lunch" }], "g1");
    expect(rows.map((r) => r.date)).toEqual(["2026-12-07", "2026-12-08", "2026-12-09"]);
    expect(rows.every((r) => r.batch_group_id === "g1" && r.status === "planned")).toBe(true);
  });

  it("a single meal is not a group", () => {
    expect(prepEntries(base, [{ date: "2026-12-07", slot: "dinner" }], "g1")[0].batch_group_id).toBeNull();
  });

  it("summarises groups and cooks the whole prep at once", () => {
    const es = [entry({ date: "2026-12-08", batch_group_id: "g", servings: 2 }), entry({ date: "2026-12-07", batch_group_id: "g", servings: 2 }), entry({ date: "2026-12-09", batch_group_id: "g", servings: 2 }), entry({ batch_group_id: "solo" })];
    const g = groupsOf(es);
    expect(g.size).toBe(1);
    expect(g.get("g")).toMatchObject({ dates: ["2026-12-07", "2026-12-08", "2026-12-09"], totalServings: 6, cooked: false });
    expect(groupPos(es[0], g)).toEqual({ n: 2, of: 3 });
    expect(cookFactor(es[1], g, 3)).toBe(2); // 6 servings of a 3-serving recipe
    expect(cookFactor(es[3], g, 4)).toBe(0.25);
  });
});

describe("planned macros", () => {
  const per = () => ({ kcal: 400, protein_g: 40 });
  it("counts my share of shared meals, ignores skipped and other people's", () => {
    const es = [
      entry({ slot: "lunch", servings: 1 }),
      entry({ slot: "dinner", servings: 2, for_user_ids: ["me", "shreeya"] }), // 1 serving each
      entry({ slot: "breakfast", status: "skipped" }),
      entry({ slot: "snack", for_user_ids: ["shreeya"] }),
      entry({ date: "2026-12-08" }),
    ];
    expect(plannedFor(es, "2026-12-07", "me", per)).toEqual({ kcal: 800, protein_g: 80, meals: 2 });
  });
  it("leftovers use the batch's per-serving numbers when known", () => {
    expect(batchPerServing({ total_kcal: 1600, total_protein_g: 180, servings: 4 })).toEqual({ kcal: 400, protein_g: 45 });
    expect(batchPerServing({ total_kcal: 1600, total_protein_g: 180, servings: null })).toBeNull();
  });
});

describe("repeat a week", () => {
  it("shifts by 7 days, resets status, keeps groups under new ids, drops leftovers and skipped", () => {
    const es = [
      entry({ batch_group_id: "g", status: "cooked", batch_id: "b1" }),
      entry({ date: "2026-12-08", batch_group_id: "g", batch_id: "b1" }),
      entry({ recipe_id: null, batch_id: "b0", title: "Leftover dal" }),
      entry({ status: "skipped" }),
      entry({ recipe_id: null, title: "Eating out", slot: "dinner" }),
    ];
    const out = shiftEntries(es, 7, () => "g2");
    expect(out.map((e) => [e.date, e.status, e.batch_id, e.batch_group_id])).toEqual([
      ["2026-12-14", "planned", null, "g2"],
      ["2026-12-15", "planned", null, "g2"],
      ["2026-12-14", "planned", null, null],
    ]);
  });
});

describe("grocery generator and cooked preps", () => {
  it("skips meals whose batch is already cooked", () => {
    const recipe = { id: "c65", title: "C65", base_servings: 1, recipe_ingredients: [{ name: "Chicken", food_id: "chicken", raw_grams: 200 }] };
    const es = [entry({ batch_id: "b1" }), entry({ date: "2026-12-08" })];
    const need = plannedNeeds(es, [recipe], [], new Map([["chicken", { pantry_mode: "exact" as const }]]), "2026-12-07", "2026-12-13");
    expect(need[0].needG).toBe(200);
  });
});

describe("draftEntries", () => {
  it("groups a recipe repeated within two days into one prep, and leaves the rest alone", () => {
    let n = 0;
    const rows = draftEntries(
      "h",
      [
        { date: "2026-12-09", slot: "dinner", recipe_id: "A", servings: 1 },
        { date: "2026-12-07", slot: "lunch", recipe_id: "A", servings: 1 },
        { date: "2026-12-08", slot: "lunch", recipe_id: "A", servings: 1 },
        { date: "2026-12-07", slot: "dinner", recipe_id: "B", servings: 2 },
        { date: "2026-12-12", slot: "lunch", recipe_id: "A", servings: 1 },
      ],
      ["u1"],
      () => `g${++n}`,
    );
    expect(rows.map((r) => [r.date, r.slot, r.recipe_id, r.batch_group_id])).toEqual([
      ["2026-12-07", "lunch", "A", "g1"],
      ["2026-12-07", "dinner", "B", null],
      ["2026-12-08", "lunch", "A", "g1"],
      ["2026-12-09", "dinner", "A", "g1"],
      ["2026-12-12", "lunch", "A", null],
    ]);
    expect(rows.every((r) => r.status === "planned" && r.for_user_ids[0] === "u1" && r.household_id === "h")).toBe(true);
    expect(rows[1].servings).toBe(2);
  });
});
