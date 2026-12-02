import { describe, expect, it } from "vitest";
import type { PantryLike } from "../pantry/engine";
import { groupList, mergePlanned, plannedNeeds, qtyText, restockFor, roundToPurchase, type GFood, type GItem, type PlanRecipe } from "./engine";

const food = (id: string, over: Partial<GFood> = {}): GFood => ({ id, name: id, category: "Other", default_store: "regular", pantry_mode: "exact", food_units: [], ...over });
const chicken = food("chicken", { name: "Chicken thigh", category: "Meat & Seafood", shelf_life: { fridge: 2, freezer: 270 }, food_units: [{ unit: "pack (~1 kg)", grams: 1000, is_purchase_unit: true }] });
const egg = food("egg", { name: "Egg", category: "Eggs & Dairy", shelf_life: { fridge: 35 }, food_units: [{ unit: "egg", grams: 50, is_purchase_unit: false }, { unit: "dozen", grams: 600, is_purchase_unit: true }] });
const yogurt = food("yogurt", { name: "Greek yogurt", category: "Eggs & Dairy", food_units: [{ unit: "tub (907 g)", grams: 907, is_purchase_unit: true }] });
const chilli = food("chilli", { name: "Kashmiri chilli", category: "Spices & Masalas", default_store: "indian", pantry_mode: "status", shelf_life: { pantry: 365 } });
const onion = food("onion", { name: "Onion", category: "Produce" });
const foods = new Map([chicken, egg, yogurt, chilli, onion].map((f) => [f.id, f]));

const pantry = (over: Partial<PantryLike>): PantryLike => ({ id: Math.random().toString(36).slice(2), food_id: null, name: "x", location: "fridge", qty_g: null, status: null, purchased_on: null, opened_on: null, expires_on: null, ...over });

const chicken65: PlanRecipe = {
  id: "c65",
  title: "Chicken 65",
  base_servings: 3,
  recipe_ingredients: [
    { name: "Chicken thigh", food_id: "chicken", raw_grams: 500 },
    { name: "Egg", food_id: "egg", raw_grams: 50 },
    { name: "Kashmiri chilli", food_id: "chilli", raw_grams: 5 },
    { name: "Curry leaves", food_id: null, raw_grams: null },
    { name: "Coriander to garnish", food_id: "onion", raw_grams: 10, optional: true },
  ],
};

describe("purchase-unit rounding", () => {
  it("rounds up to whole packs with a little slack", () => {
    expect(roundToPurchase(chicken, 1500)).toEqual({ qty_g: 2000, display_qty: 2, display_unit: "pack (~1 kg)" });
    expect(roundToPurchase(chicken, 1030)).toEqual({ qty_g: 1000, display_qty: 1, display_unit: "pack (~1 kg)" });
    expect(roundToPurchase(egg, 100)).toEqual({ qty_g: 600, display_qty: 1, display_unit: "dozen" });
  });
  it("otherwise rounds grams up", () => {
    expect(roundToPurchase(onion, 183)).toEqual({ qty_g: 190, display_qty: null, display_unit: null });
    expect(roundToPurchase(onion, 720)).toEqual({ qty_g: 750, display_qty: null, display_unit: null });
    expect(roundToPurchase(null, 3)).toMatchObject({ qty_g: 10 });
  });
  it("formats quantities", () => {
    expect(qtyText({ qty_g: 1200, display_qty: 2, display_unit: "dozen" })).toBe("2 × dozen · 1.2 kg");
    expect(qtyText({ qty_g: 450, display_qty: null, display_unit: null })).toBe("450 g");
    expect(qtyText({ qty_g: null, display_qty: null, display_unit: null })).toBe("");
  });
});

describe("generator", () => {
  const entries = [
    { recipe_id: "c65", servings: 6, status: "planned" as const, date: "2026-12-03" }, // 2×
    { recipe_id: "c65", servings: 3, status: "planned" as const, date: "2026-12-05" }, // 1×
    { recipe_id: "c65", servings: 3, status: "cooked" as const, date: "2026-12-04" },
    { recipe_id: "c65", servings: 3, status: "planned" as const, date: "2026-12-20" }, // out of range
  ];

  it("scales by servings, adds up per food, subtracts pantry, skips Have spices and optional items", () => {
    const stock = [pantry({ food_id: "chicken", qty_g: 400 }), pantry({ food_id: "chilli", status: "have" })];
    const needs = plannedNeeds(entries, [chicken65], stock, foods, "2026-12-02", "2026-12-08");
    expect(needs.map((n) => [n.name, n.needG])).toEqual([
      ["Chicken thigh", 1100],
      ["Curry leaves", null],
      ["Egg", 150],
    ]);
  });

  it("lists Low/Out spices without a quantity", () => {
    const needs = plannedNeeds(entries, [chicken65], [pantry({ food_id: "chilli", status: "low" })], foods, "2026-12-02", "2026-12-08");
    expect(needs.find((n) => n.food_id === "chilli")).toMatchObject({ needG: null });
  });

  it("replaces old plan rows, keeps manual rows for the same food, rounds to packs", () => {
    const list: GItem[] = [
      { id: "old", food_id: "onion", name: "Onion", qty_g: 200, display_qty: null, display_unit: null, store: "regular", category: "Produce", source: "plan", source_recipe_id: null, checked: false, restock_on_check: true, note: null },
      { id: "mine", food_id: "egg", name: "Egg", qty_g: 600, display_qty: 1, display_unit: "dozen", store: "regular", category: "Eggs & Dairy", source: "manual", source_recipe_id: null, checked: false, restock_on_check: true, note: null },
      { id: "done", food_id: "chicken", name: "Chicken thigh", qty_g: 1000, display_qty: null, display_unit: null, store: "regular", category: "Meat & Seafood", source: "plan", source_recipe_id: null, checked: true, restock_on_check: true, note: null },
    ];
    const changes = mergePlanned(
      [
        { food_id: "chicken", name: "Chicken thigh", needG: 1100, recipeIds: ["c65"] },
        { food_id: "egg", name: "Egg", needG: 150, recipeIds: ["c65"] },
        { food_id: null, name: "Curry leaves", needG: null, recipeIds: ["c65"] },
      ],
      list,
      foods,
    );
    expect(changes.deletes).toEqual(["old"]);
    expect(changes.updates).toEqual([]); // a dozen already covers 150 g
    expect(changes.inserts.map((i) => [i.name, i.display_qty, i.display_unit, i.qty_g, i.category, i.source_recipe_id])).toEqual([
      ["Chicken thigh", 2, "pack (~1 kg)", 2000, "Meat & Seafood", "c65"],
      ["Curry leaves", null, null, null, "Other", "c65"],
    ]);
  });
});

describe("grouping", () => {
  const stores = [
    { id: "s1", name: "Patel Brothers", kind: "indian", sort: 0 },
    { id: "s2", name: "Trader Joe's", kind: "regular", sort: 1 },
    { id: "s3", name: "Costco", kind: "custom", sort: 2 },
  ];
  it("groups by store order then aisle order", () => {
    const g = groupList(
      [
        { name: "Yogurt", store: "regular", category: "Eggs & Dairy" },
        { name: "Onion", store: "regular", category: "Produce" },
        { name: "Chicken", store: "s3", category: "Meat & Seafood" },
        { name: "Hing", store: "indian", category: "Spices & Masalas" },
        { name: "Apple", store: "regular", category: "Produce" },
      ],
      stores,
    );
    expect(g.map((s) => [s.label, s.count])).toEqual([
      ["Patel Brothers", 1],
      ["Trader Joe's", 3],
      ["Costco", 1],
    ]);
    expect(g[1].categories.map((c) => [c.category, c.items.map((i) => i.name)])).toEqual([
      ["Produce", ["Apple", "Onion"]],
      ["Eggs & Dairy", ["Yogurt"]],
    ]);
  });
});

describe("restock on check", () => {
  const today = "2026-12-02";
  const item = (over: Partial<GItem>) => ({ food_id: "chicken", name: "Chicken", qty_g: 1000, restock_on_check: true, ...over });

  it("adds a fresh lot with an estimated expiry", () => {
    expect(restockFor(item({}), chicken, [], today, "fridge")).toEqual({
      kind: "insert",
      values: { food_id: "chicken", name: "Chicken thigh", location: "fridge", qty_g: 1000, status: null, purchased_on: today, opened_on: null, expires_on: "2026-12-04", expiry_source: "auto" },
    });
  });

  it("refills an emptied lot instead of adding a second row", () => {
    const empty = pantry({ id: "p1", food_id: "chicken", qty_g: 0, status: "low", location: "freezer" });
    expect(restockFor(item({}), chicken, [empty], today, "fridge")).toEqual({
      kind: "update",
      id: "p1",
      patch: { qty_g: 1000, status: null, purchased_on: today, opened_on: null, expires_on: "2027-08-29", expiry_source: "auto" },
    });
  });

  it("uses the purchase unit when no quantity was given; status foods flip to Have", () => {
    expect(restockFor(item({ food_id: "yogurt", qty_g: null }), yogurt, [], today, "fridge")).toMatchObject({ kind: "insert", values: { qty_g: 907 } });
    const out = pantry({ id: "sp", food_id: "chilli", status: "out", location: "pantry" });
    expect(restockFor(item({ food_id: "chilli", qty_g: null }), chilli, [out], today, "pantry")).toMatchObject({ kind: "update", id: "sp", patch: { status: "have", expires_on: "2027-12-02" } });
  });

  it("does nothing when restock is off, the item has no food, or there's no quantity to add", () => {
    expect(restockFor(item({ restock_on_check: false }), chicken, [], today, "fridge")).toBeNull();
    expect(restockFor(item({ food_id: null }), null, [], today, "fridge")).toBeNull();
    expect(restockFor(item({ food_id: "onion", qty_g: null }), onion, [], today, "fridge")).toBeNull();
  });
});
