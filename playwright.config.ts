import { defineConfig, devices } from "@playwright/test";

/**
 * Browser tests run against a production build talking to the real Supabase
 * project, signed in as two isolated test users (E2E_A_*, E2E_B_* in
 * .env.local, never committed). e2e/global-setup.ts wipes those users' own
 * data first, through RLS as each user, so runs are repeatable and can never
 * touch another account.
 *
 *   pnpm build && pnpm test:e2e
 */
const PORT = Number(process.env.E2E_PORT ?? 3100);

export default defineConfig({
  testDir: "./e2e",
  globalSetup: "./e2e/global-setup.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: [["list"]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    ...devices["Desktop Chrome"],
    channel: process.env.E2E_BROWSER_CHANNEL ?? "chrome",
  },
  webServer: {
    command: `pnpm start --port ${PORT}`,
    url: `http://localhost:${PORT}/login`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
