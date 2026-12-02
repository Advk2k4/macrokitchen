import { execFileSync } from "node:child_process";
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { qaEmail, signIn, watchErrors } from "./helpers";

// Two "devices" (browser contexts) signed in as the same user. Desktop only: it's about the sync layer, not layout.
test.describe.configure({ mode: "serial" });
test.skip(({ browserName }) => browserName !== "chromium", "sync runs once, on desktop");

const sql = (q: string) => execFileSync("psql", ["postgresql://postgres:postgres@127.0.0.1:54322/postgres", "-Atc", q], { encoding: "utf8" }).trim();

let ctxA: BrowserContext, ctxB: BrowserContext, A: Page, B: Page;
let email: string;
const errs: string[][] = [];

async function device(browser: Browser) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  errs.push(watchErrors(page));
  await signIn(page, email);
  await page.locator('a[href="/grocery"]:visible').first().click();
  await page.waitForURL(/\/grocery$/);
  return { ctx, page };
}
const list = (p: Page) => p.locator("main:visible");

test.beforeAll(async ({ browser }) => {
  email = qaEmail("sync");
  ({ ctx: ctxA, page: A } = await device(browser));
  await new Promise((r) => setTimeout(r, 1200)); // auth sends one code per address per second
  ({ ctx: ctxB, page: B } = await device(browser));
});
test.afterAll(async () => {
  // the rollback test expects exactly one "Not saved" rejection and nothing else
  for (const e of errs) expect(e.filter((m) => !/status of 403|42501|row-level security/i.test(m))).toEqual([]);
  await ctxA?.close();
  await ctxB?.close();
});

test("a change on one device appears on the other without a reload (Realtime)", async () => {
  await list(A).getByLabel("Add an item").fill("QA sync basil");
  await list(A).getByLabel("Add an item").press("Enter");
  await expect(list(A).getByText("1 to buy")).toBeVisible();
  await expect(list(B).getByRole("button", { name: "QA sync basil", exact: true })).toBeVisible({ timeout: 8000 });

  await list(B).getByRole("button", { name: "Check off QA sync basil" }).click();
  await expect(list(A).getByText("0 to buy")).toBeVisible({ timeout: 8000 });
});

test("offline edits queue, show a banner, and sync on reconnect", async () => {
  await ctxB.setOffline(true);
  await B.evaluate(() => window.dispatchEvent(new Event("offline")));
  await list(B).getByLabel("Add an item").fill("QA offline lemons");
  await list(B).getByLabel("Add an item").press("Enter");
  await expect(B.getByRole("status").filter({ hasText: /Offline: 1 change will sync/ })).toBeVisible();
  // still shows locally (optimistic), not on the other device yet
  await expect(list(B).getByRole("button", { name: "QA offline lemons", exact: true })).toBeVisible();
  await A.waitForTimeout(1500);
  await expect(list(A).getByRole("button", { name: "QA offline lemons", exact: true })).toHaveCount(0);

  await ctxB.setOffline(false);
  await B.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(list(A).getByRole("button", { name: "QA offline lemons", exact: true })).toBeVisible({ timeout: 10000 });
  await expect(B.getByRole("status").filter({ hasText: /Offline/ })).toHaveCount(0);
});

test("a row deleted on the server disappears everywhere (tombstones)", async () => {
  sql(`delete from grocery_items where name = 'QA offline lemons' and household_id in (select household_id from household_members m join auth.users u on u.id = m.user_id where u.email = '${email}')`);
  await expect(list(A).getByRole("button", { name: "QA offline lemons", exact: true })).toHaveCount(0, { timeout: 10000 });
  await expect(list(B).getByRole("button", { name: "QA offline lemons", exact: true })).toHaveCount(0, { timeout: 10000 });
});

test("a change the server rejects is rolled back with a 'Not saved' banner", async () => {
  await ctxB.setOffline(true);
  await B.evaluate(() => window.dispatchEvent(new Event("offline")));
  await list(B).getByLabel("Add an item").fill("QA rejected item");
  await list(B).getByLabel("Add an item").press("Enter");
  await expect(list(B).getByRole("button", { name: "QA rejected item", exact: true })).toBeVisible();
  // while B is offline, the user is removed from the household, so the queued insert will fail RLS
  sql(`update household_members set deleted_at = now() where user_id = (select id from auth.users where email = '${email}')`);
  await ctxB.setOffline(false);
  await B.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(B.getByRole("alert").filter({ hasText: /Not saved/ })).toBeVisible({ timeout: 10000 });
  await expect(list(B).getByRole("button", { name: "QA rejected item", exact: true })).toHaveCount(0);
  expect(sql(`select count(*) from grocery_items where name = 'QA rejected item'`)).toBe("0");
});
