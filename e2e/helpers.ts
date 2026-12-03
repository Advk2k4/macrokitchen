import { expect, type Page } from "@playwright/test";

const MAIL = "http://127.0.0.1:54324";

/** Signs a fresh local user in through the login screen, reading the 6-digit code from Mailpit. */
export async function signIn(page: Page, email: string, setup?: (page: Page) => Promise<void>) {
  // the Next dev-tools badge floats over the tab bar's first item in dev; production has no badge
  await page.addInitScript(() => {
    const hide = () => document.head?.insertAdjacentHTML("beforeend", "<style>nextjs-portal{display:none!important}</style>");
    if (document.head) hide(); else document.addEventListener("DOMContentLoaded", hide);
  });
  await page.goto("/login");
  const btn = page.getByRole("button", { name: "Email me a sign-in code" });
  // typing before React hydrates is lost, so retype until the button notices
  await expect(async () => {
    await page.getByPlaceholder("you@example.com").fill(email);
    await expect(btn).toBeEnabled({ timeout: 500 });
  }).toPass({ timeout: 20_000 });
  const inbox = async () => (await (await fetch(`${MAIL}/api/v1/search?query=to:${encodeURIComponent(email)}`)).json()).messages ?? [];
  // signing the same address in twice (two "devices") must read the new email, not the earlier, used code
  const before = new Set((await inbox()).map((m: { ID: string }) => m.ID));
  // auth allows one code per address per second, so a quick second request can be refused: ask again
  await expect(async () => {
    if (await btn.isVisible()) await btn.click();
    await expect(page.getByLabel("Sign-in code")).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 20_000, intervals: [1200] });
  let code: string | undefined;
  for (let i = 0; i < 25 && !code; i++) {
    await page.waitForTimeout(400);
    const fresh = (await inbox()).find((m: { ID: string }) => !before.has(m.ID));
    if (!fresh) continue;
    const msg = await (await fetch(`${MAIL}/api/v1/message/${fresh.ID}`)).json();
    code = msg.HTML.match(/>\s*(\d{6})\s*</)?.[1];
  }
  if (!code) throw new Error("no OTP email");
  await page.getByLabel("Sign-in code").fill(code);
  // six digits submit on their own. A new account lands on the first-run setup: fill it in, or skip it.
  // (/today shows briefly before the app redirects a new account, so wait for a screen that has rendered)
  const setupScreen = page.getByRole("heading", { name: "Set up your kitchen" });
  await expect(setupScreen.or(page.locator('nav a[href="/today"]:visible').first())).toBeVisible({ timeout: 20_000 });
  if (await setupScreen.isVisible()) {
    if (setup) await setup(page);
    else await page.getByRole("button", { name: "Skip for now" }).click();
    await page.waitForURL(/\/today/);
  }
}

export const qaEmail = (project: string) => `qa-e2e-${project}-${Date.now()}@example.test`;

/** Collects uncaught page errors and console errors (ignoring noise from dev tooling). */
export function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (e) => {
    // WebKit reports a fetch cancelled by a test's own page.reload() this way; the app gets it as a normal
    // network error (supabase-js returns it, the outbox retries), so it isn't an uncaught app error.
    if (/due to access control checks/.test(e.message)) return;
    errors.push(`pageerror: ${e.message}`);
  });
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    const t = m.text();
    if (/Download the React DevTools|\[HMR\]|favicon|net::ERR_ABORTED|Failed to load resource.*(404|401)/i.test(t)) return;
    errors.push(`console: ${t}`);
  });
  return errors;
}
