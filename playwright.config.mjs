import { defineConfig } from '@playwright/test';

// PORT moves the checks off 4173 when something else is already listening there.
// scripts/preview.mjs and the access spec read the same variable.
const url = `http://127.0.0.1:${process.env.PORT || 4173}`;

export default defineConfig({
  testDir: './tests/browser',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: process.env.CI ? 2 : 4,
  timeout: 30_000,
  globalTimeout: 10 * 60_000,
  reporter: 'list',
  use: {
    baseURL: url,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    serviceWorkers: 'block',
    reducedMotion: 'reduce',
  },
  projects: ['chromium', 'firefox', 'webkit'].map(browserName => ({ name: browserName, use: { browserName } })),
  webServer: {
    command: 'node scripts/preview.mjs',
    url,
    reuseExistingServer: false,
  },
});
