import { expect, test } from "@playwright/test";
import { qaEmail, signIn, watchErrors } from "./helpers";

const ROUTES = ["/today", "/plan", "/recipes", "/foods", "/pantry", "/grocery", "/chat", "/progress", "/settings"];

test.describe.configure({ mode: "serial" });

test("every page renders without errors or sideways scroll", async ({ page }, info) => {
  test.setTimeout(180_000);
  const errors = watchErrors(page);
  await signIn(page, qaEmail(info.project.name));
  for (const r of ROUTES) {
    // navigate in-app like a user (tab bar / sidebar / More), falling back to a full load
    const link = page.locator(`a[href="${r}"]:visible`).first();
    if (await link.count()) await link.click();
    else if (await page.locator('a[href="/more"]:visible').count()) { await page.locator('a[href="/more"]:visible').first().click(); await page.locator(`a[href="${r}"]:visible`).first().click(); }
    else await page.goto(r);
    await page.waitForURL(new RegExp(`${r}$`));
    await page.waitForTimeout(600);
    await expect(page.locator("main:visible")).toHaveCount(1);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, `${r} horizontal overflow`).toBeLessThanOrEqual(1);
    // anything wider than the screen inside main (a common iPhone bug)
    const wide = await page.evaluate(() =>
      [...document.querySelectorAll("main *")].filter((el) => (el as HTMLElement).offsetParent !== null || getComputedStyle(el).position === "fixed")
        .filter((el) => { const b = el.getBoundingClientRect(); return b.width > 0 && b.right > window.innerWidth + 1 && getComputedStyle(el).position !== "fixed"; })
        .filter((el) => !el.closest("[data-scroll-x], .overflow-x-auto, .overflow-x-scroll"))
        .slice(0, 3).map((el) => `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 60)}`),
    );
    expect(wide, `${r} elements past the right edge`).toEqual([]);
  }
  expect(errors).toEqual([]);
});
