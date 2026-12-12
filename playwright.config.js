/**
 * @file playwright.config.js
 * @description Playwright E2E configuration. The site is served locally by
 * `wrangler dev` (same static-assets Worker that is deployed); tests never
 * touch the production URL, and all non-local requests are stubbed in the
 * spec via page.route.
 */
import { defineConfig, devices } from '@playwright/test';

const PORT = 8787;
const BASE_URL = `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: { baseURL: BASE_URL, trace: 'on-first-retry' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: `npx wrangler dev --ip 127.0.0.1 --port ${PORT} --show-interactive-dev-session=false`,
    url: BASE_URL,
    reuseExistingServer: false,
    timeout: 120_000,
    env: { WRANGLER_SEND_METRICS: 'false' },
  },
});
