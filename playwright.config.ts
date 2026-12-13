import { defineConfig, devices } from '@playwright/test';

/**
 * Playwright config for $0/month synthetic user smoke tests against the live Vercel deployment.
 * Runs on GitHub Actions scheduled workflow (daily 06:00 UTC / 09:00 TR) and manual dispatch.
 */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: [
    ['html', { outputFolder: 'playwright-report', open: 'never' }],
    ['github'],
  ],
  use: {
    // Bazı ortamlarda güvenilmez/MITM proxy CA kullanılır; test ağ istekleri
    // bu flag ile yorumlanır (uygulama davranışı etkilenmez).
    ignoreHTTPSErrors: true,
    baseURL: process.env.PLAYWRIGHT_BASE_URL || 'https://muglamonitor.vercel.app',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
  },
  projects: [
    {
      name: 'chromium-desktop',
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'mobile-chrome',
      use: { ...devices['Pixel 5'] },
    },
  ],
  expect: {
    toHaveScreenshot: { threshold: 0.2 },
  },
  timeout: 60_000,
});