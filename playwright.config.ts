import { defineConfig, devices } from "@playwright/test";

// QA end-to-end suite. Runs against the local dev server (next dev on :3000) and LOCAL Supabase only;
// each project signs in a fresh throwaway user through the real login screen (code read from Mailpit).
export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: { baseURL: "http://localhost:3000", trace: "retain-on-failure" },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } } },
    { name: "iphone", use: { ...devices["iPhone 15"], viewport: { width: 390, height: 844 }, browserName: "webkit" } },
  ],
});
