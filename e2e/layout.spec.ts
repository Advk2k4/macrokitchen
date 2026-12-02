import { expect, test } from "@playwright/test";
import { qaEmail, signIn } from "./helpers";

// iPhone 390×844 only: nothing reachable ends up under the bottom tab bar, and tap targets are big enough.
test.skip(({ browserName }) => browserName !== "webkit", "phone layout");
const ROUTES = ["/today", "/plan", "/recipes", "/foods", "/pantry", "/grocery", "/chat", "/progress", "/settings", "/more"];

test("phone layout: content clears the tab bar and tap targets are at least 40px", async ({ page }, info) => {
  test.setTimeout(180_000);
  await signIn(page, qaEmail(info.project.name));
  const small: string[] = [];
  for (const r of ROUTES) {
    await page.goto(r);
    await expect(page.locator("main:visible")).toHaveCount(1);
    await page.waitForTimeout(800);
    const res = await page.evaluate(async () => {
      const bar = [...document.querySelectorAll("nav")].find((n) => { const s = getComputedStyle(n); const b = n.getBoundingClientRect(); return s.position === "fixed" && b.bottom >= window.innerHeight - 1 && b.width > 0; });
      const barTop = bar ? bar.getBoundingClientRect().top : window.innerHeight;
      window.scrollTo(0, document.documentElement.scrollHeight);
      await new Promise((r) => setTimeout(r, 300));
      const main = [...document.querySelectorAll("main")].find((m) => (m as HTMLElement).offsetParent !== null || m.getClientRects().length)!;
      const els = [...main.querySelectorAll("button, a[href], input, select, textarea")].filter((e) => (e as HTMLElement).offsetParent !== null && getComputedStyle(e).visibility !== "hidden");
      const lastBottom = Math.max(0, ...els.map((e) => e.getBoundingClientRect().bottom));
      const tiny = [...els, ...(bar ? bar.querySelectorAll("a, button") : [])]
        .filter((e) => !(e instanceof HTMLInputElement && ["checkbox", "radio"].includes(e.type)))
        .filter((e) => !(e.tagName === "A" && e.parentElement?.tagName === "P")) // a link inside a sentence (WCAG 2.5.8 exception)
        .map((e) => ({ e, b: e.getBoundingClientRect() }))
        .filter(({ b }) => b.width > 0 && (b.height < 40 || b.width < 40))
        .map(({ e, b }) => `${e.tagName.toLowerCase()} "${(e.getAttribute("aria-label") ?? e.textContent ?? "").trim().slice(0, 30)}" ${Math.round(b.width)}×${Math.round(b.height)}`);
      return { hasBar: !!bar, barTop, lastBottom, barHeight: bar ? bar.getBoundingClientRect().height : 0, tiny };
    });
    expect(res.hasBar, `${r}: bottom tab bar present`).toBe(true);
    expect(res.lastBottom, `${r}: last control (${res.lastBottom}px) is above the tab bar (${res.barTop}px) when scrolled to the end`).toBeLessThanOrEqual(res.barTop + 1);
    small.push(...res.tiny.map((t) => `${r} ${t}`));
  }
  expect([...new Set(small)], "tap targets under 40px").toEqual([]);
});
