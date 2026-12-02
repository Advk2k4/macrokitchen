import { configDefaults, defineConfig } from "vitest/config";

// Unit tests only; e2e/ is the Playwright suite (npm run test:e2e).
export default defineConfig({
  test: { exclude: [...configDefaults.exclude, "e2e/**"] },
});
