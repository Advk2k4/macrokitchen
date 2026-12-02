import { expect, type Page } from "@playwright/test";

const MAIL = "http://127.0.0.1:54324";

/** Signs a fresh local user in through the login screen, reading the 6-digit code from Mailpit. */
export async function signIn(page: Page, email: string) {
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
  await btn.click();
  await expect(page.getByPlaceholder("123456")).toBeVisible();
  let code: string | undefined;
  for (let i = 0; i < 20 && !code; i++) {
    await page.waitForTimeout(400);
    const list = await (await fetch(`${MAIL}/api/v1/search?query=to:${encodeURIComponent(email)}`)).json();
    if (!list.messages?.length) continue;
    const msg = await (await fetch(`${MAIL}/api/v1/message/${list.messages[0].ID}`)).json();
    code = msg.HTML.match(/>\s*(\d{6})\s*</)?.[1];
  }
  if (!code) throw new Error("no OTP email");
  await page.getByPlaceholder("123456").fill(code);
  // six digits submit on their own
  await page.waitForURL(/\/today/);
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
