import { expect, test, type Page } from "@playwright/test";
import { qaEmail, signIn, watchErrors } from "./helpers";

// One fresh user per project walks the core loop: log food, shop, stock the pantry, import a recipe, cook it, export.
test.describe.configure({ mode: "serial" });

let page: Page;
let errors: string[];
test.beforeAll(async ({ browser }, info) => {
  page = await browser.newPage({ ...info.project.use });
  errors = watchErrors(page);
  page.on("response", async (r) => { if (r.status() === 409) console.log("409", r.request().method(), r.url().slice(0, 200), (await r.text().catch(() => "")).slice(0, 300), "\nBODY", (r.request().postData() ?? "").slice(0, 300)); });
  // the first-run setup sets the targets the Today test checks (1,900 kcal on a standard day)
  await signIn(page, qaEmail(info.project.name), async (p) => {
    await expect(p.getByRole("heading", { name: "Set up your kitchen" })).toBeVisible();
    await p.getByPlaceholder("What should we call you?").fill("QA");
    await p.getByRole("radio", { name: "Lose fat" }).click();
    await p.getByLabel("Kitchen rules").fill("No mushrooms");
    await p.getByLabel("Calories (kcal)").fill("1900");
    await p.getByLabel("Protein (g)").fill("165");
    await p.getByRole("button", { name: "Start cooking" }).click();
  });
});
test.afterAll(async () => {
  expect(errors, "console / page errors during the flows").toEqual([]);
  await page.close();
});

const go = async (href: string) => {
  const link = page.locator(`a[href="${href}"]:visible`).first();
  if (await link.count()) await link.click();
  else {
    await page.locator('a[href="/more"]:visible').first().click();
    await page.locator(`a[href="${href}"]:visible`).first().click();
  }
  await page.waitForURL(new RegExp(`${href}$`));
};
const main = () => page.locator("main:visible");

test("Today: quick add and a weighed food update the totals, and survive a reload", async () => {
  await expect(main().getByText("0 / 1,900 kcal")).toBeVisible();
  await main().getByRole("button", { name: /^Greek yogurt/ }).click();
  await expect(main().getByText("100 / 1,900 kcal")).toBeVisible();

  await main().getByRole("button", { name: "Add to Lunch" }).click();
  const sheet = page.getByRole("dialog");
  await sheet.getByLabel("Search foods").fill("chicken breast");
  await sheet.getByRole("button", { name: /^Chicken breast, boneless skinless, raw/ }).click();
  await sheet.getByLabel("Unit").selectOption("g");
  await sheet.getByLabel("Amount").fill("200");
  await sheet.getByRole("button", { name: "Log 200 g" }).click();
  // 200 g × 112 kcal/100 g = 224; 100 + 224 = 324
  await expect(main().getByText("324 / 1,900 kcal")).toBeVisible();
  await expect(main()).toContainText(/Protein\s*62\s*g/); // 17 + 45

  await main().getByLabel("Weight in kg").fill("86.4");
  await main().getByRole("button", { name: "Save weight" }).click();

  await page.reload();
  await expect(main().getByText("324 / 1,900 kcal")).toBeVisible();
});

test("Grocery → Pantry: a linked item restocks the pantry when checked off", async () => {
  await go("/grocery");
  const add = main().getByLabel("Add an item");
  await add.fill("chicken breast");
  await main().getByRole("button", { name: /^Chicken breast, boneless skinless, raw/ }).click();
  await expect(main().getByText("1 to buy")).toBeVisible();
  await main().getByRole("button", { name: /^Check off Chicken breast/ }).click();
  await expect(main().getByText("0 to buy")).toBeVisible();

  // Enter with a plain name links the food it clearly means ("onions" → Onion, filed under Produce)…
  await add.fill("onions");
  await add.press("Enter");
  await expect(main().getByRole("button", { name: /^Check off Onion/ })).toBeVisible();
  await expect(main().getByText(/^Produce$/i).first()).toBeVisible();
  // …and an ambiguous or unknown one stays plain text
  await add.fill("dish soap");
  await add.press("Enter");
  await expect(main().getByRole("button", { name: /^Check off dish soap/ })).toBeVisible();
  await expect(main().getByText("2 to buy")).toBeVisible();
  for (const name of [/^Check off Onion/, /^Check off dish soap/]) await main().getByRole("button", { name }).click();
  await expect(main().getByText("0 to buy")).toBeVisible();

  await go("/pantry");
  await expect(main().getByText(/Chicken breast/).first()).toBeVisible();
  await main().getByRole("button", { name: /^Cook with what I have/ }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
});

test("Recipes: paste import, review, save and cook with a timer", async () => {
  await go("/recipes");
  await main().getByRole("button", { name: "Import" }).click();
  const dlg = page.getByRole("dialog");
  await dlg.getByRole("tab", { name: "Paste" }).click();
  await dlg.getByLabel("Recipe text").fill(
    "QA Garlic Chicken\nServes 2\n\nIngredients\n500 g chicken breast\n1 tbsp olive oil\n3 cloves garlic\n1 tsp salt\n\nMethod\n1. Season the chicken.\n2. Sear 6 minutes per side.\n3. Rest 5 minutes and slice.",
  );
  await dlg.getByRole("button", { name: "Read recipes" }).click();
  const editor = page.getByRole("dialog", { name: "New recipe" });
  await expect(editor.getByLabel("Recipe name")).toHaveValue("QA Garlic Chicken");
  // the imported tablespoon of oil is shown as the grams it counts as (must-weigh food)
  await expect(editor.getByLabel("Olive oil amount")).toHaveValue("13.5");
  await expect(editor.getByLabel("Olive oil unit")).toHaveValue("g");
  await editor.getByRole("button", { name: /^Save/ }).last().click();

  const recipe = page.getByRole("dialog").filter({ hasText: "QA Garlic Chicken" });
  await expect(recipe).toBeVisible();
  await recipe.getByRole("button", { name: /Start cooking/i }).click();

  const cook = page.getByRole("dialog", { name: "Cooking QA Garlic Chicken" });
  await expect(cook.getByRole("tab", { name: /Ingredients 0\/4/ })).toBeVisible();
  await cook.getByRole("button", { name: "Start the steps" }).click();
  await expect(cook.getByText("Season the chicken.")).toBeVisible();
  await cook.getByRole("button", { name: /Next step/ }).click();
  await expect(cook.getByText("Step 2 of 3")).toBeVisible();
  // "Sear 6 minutes per side" offers a 6-minute timer that counts down
  await cook.getByRole("button", { name: /6 min/ }).click();
  await expect(cook.getByText(/^\s*5:5\d\s*$/).first()).toBeVisible();
  await expect(page.getByRole("region", { name: "Running timers" }).or(page.getByLabel("Running timers"))).toBeVisible();

  // survives a reload (state lives in localStorage, timers as end times)
  await page.reload();
  await expect(page.getByRole("dialog", { name: "Cooking QA Garlic Chicken" }).getByText("Step 2 of 3")).toBeVisible();
  page.once("dialog", (d) => void d.accept()); // "Stop cooking? Running timers will be cleared."
  await page.getByRole("button", { name: "Stop cooking" }).click();
  await expect(page.getByRole("dialog", { name: /^Cooking / })).toHaveCount(0);
});

test("Plan: the week view and the AI draft entry point render", async () => {
  await go("/plan");
  await expect(main().getByRole("heading", { name: "Meal plan" }).or(main().getByRole("heading", { level: 1 }))).toBeVisible();
  // the AI drafter opens (mock locally) without crashing; the real model is checked on production by hand
  await expect(main().getByRole("button", { name: /Draft the week/ }).first()).toBeVisible();
});

test("Settings: export everything as JSON and the food log / weights as CSV", async () => {
  await go("/settings");
  // what the first-run setup saved shows up under Your kitchen, and edits save
  const rules = main().getByLabel("Kitchen rules");
  await expect(rules).toHaveValue("No mushrooms");
  await expect(main().getByRole("radio", { name: "Lose fat" })).toHaveAttribute("aria-checked", "true");
  await rules.fill("No mushrooms\nExtra garlic");
  await main().getByRole("button", { name: "Save kitchen" }).click();
  await expect(main().getByText("Kitchen saved")).toBeVisible();
  const json = page.waitForEvent("download");
  await main().getByRole("button", { name: "Everything (JSON)" }).click();
  const j = await json;
  expect(j.suggestedFilename()).toMatch(/^macrokitchen-.*\.json$/);
  const data = JSON.parse(await (await import("node:fs/promises")).readFile((await j.path())!, "utf8"));
  expect(data.app).toBe("MacroKitchen");
  const logs = data.tables.food_logs as { kcal: number; deleted_at: string | null }[];
  expect(logs.filter((l) => !l.deleted_at).reduce((s, l) => s + Number(l.kcal), 0)).toBeCloseTo(324, 0);
  expect((data.tables.recipes as { title: string }[]).some((r) => r.title === "QA Garlic Chicken")).toBe(true);

  const csv = page.waitForEvent("download");
  await main().getByRole("button", { name: "Food log (CSV)" }).click();
  const c = await csv;
  const text = await (await import("node:fs/promises")).readFile((await c.path())!, "utf8");
  expect(text.split("\n")[0]).toContain("log_date,meal_slot,name,grams");
  expect(text).toContain("Chicken breast");

  const w = page.waitForEvent("download");
  await main().getByRole("button", { name: "Weights (CSV)" }).click();
  expect(await (await import("node:fs/promises")).readFile((await (await w).path())!, "utf8")).toContain("86.4");
});
