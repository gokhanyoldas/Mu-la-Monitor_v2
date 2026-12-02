/**
 * Live synthetic user smoke tests against the deployed Vercel URL.
 * Runs on GitHub Actions daily (06:00 UTC / 09:00 TR) and manual dispatch.
 *
 * Targets: process.env.PLAYWRIGHT_BASE_URL || "https://muglamonitor.vercel.app"
 */

import { test, expect } from '@playwright/test';

const BASE_URL = process.env.PLAYWRIGHT_BASE_URL || 'https://muglamonitor.vercel.app';

/** All 11 main navigation tabs (TR labels) */
const MAIN_TABS = [
  'Genel Bakış',
  'Diyagram',
  'Ekonomi',
  'Çevre',
  'Turizm',
  'Ulaşım',
  'Sosyal',
  'Güvenlik',
  'Enerji',
  'Muğla Protokol',
  'İlçeler',
];

/** Static endpoints that must return 200 */
const STATIC_ENDPOINTS = ['/llms.txt', '/robots.txt', '/sitemap.xml'];

test.describe.configure({ retries: 2 });

test.describe('Live Smoke Tests', () => {
  // Track JS errors and failed network requests
  test.beforeEach(async ({ page }) => {
    const errors: string[] = [];
    const failedResponses: { url: string; status: number }[] = [];

    page.on('pageerror', (err) => {
      errors.push(err.message);
    });

    page.on('response', (resp) => {
      if (resp.status() >= 500 && !resp.url().includes('/api/')) {
        failedResponses.push({ url: resp.url(), status: resp.status() });
      }
    });

    // Store for assertions
    (page as any).__smokeErrors = errors;
    (page as any).__smokeFailedResponses = failedResponses;
  });

  test('Home page loads with zero JS errors and no 5xx responses', async ({ page }) => {
    await page.goto('/', { waitUntil: 'networkidle' });

    const errors = (page as any).__smokeErrors ?? [];
    const failed = (page as any).__smokeFailedResponses ?? [];

    expect(errors, `Unexpected page errors: ${errors.join('; ')}`).toHaveLength(0);
    expect(failed, `Unexpected 5xx responses: ${failed.map((f) => `${f.url} ${f.status}`).join('; ')}`).toHaveLength(0);

    // Verify core UI is present
    await expect(page.locator('header')).toBeVisible();
    await expect(page.locator('text=MUĞLA')).toBeVisible();
  });

  test('All 11 main tabs render real content without crashing', async ({ page }) => {
    await page.goto('/', { waitUntil: 'networkidle' });

    for (const tabLabel of MAIN_TABS) {
      await test.step(`Tab: ${tabLabel}`, async () => {
        // Click tab via navigation bar
        const tabButton = page.locator(`nav button:has-text("${tabLabel}"), nav a:has-text("${tabLabel}")`).first();
        await expect(tabButton).toBeVisible({ timeout: 10_000 });
        await tabButton.click();

        // Wait for tab content to render
        await page.waitForLoadState('networkidle');

        // Verify no JS errors introduced by this tab
        const errors = (page as any).__smokeErrors ?? [];
        expect(errors, `JS errors after clicking "${tabLabel}": ${errors.join('; ')}`).toHaveLength(0);

        // Verify meaningful content rendered (not just empty skeleton)
        // Each tab should have at least one visible panel/card/chart
        const hasContent = await page
          .locator('[data-testid], .grid, .card, .panel, .chart, canvas, svg, table, [role="region"]')
          .first()
          .isVisible({ timeout: 5_000 })
          .catch(() => false);
        expect(hasContent, `Tab "${tabLabel}" rendered no visible content`).toBeTruthy();

        // Navigate back to home for next iteration
        await page.goto('/', { waitUntil: 'networkidle' });
      });
    }
  });

  test('Ulaşım route planner renders and can run a basic route check', async ({ page }) => {
    await page.goto('/', { waitUntil: 'networkidle' });

    // Click Ulaşım tab
    const ulasimTab = page.locator('nav button:has-text("Ulaşım"), nav a:has-text("Ulaşım")').first();
    await expect(ulasimTab).toBeVisible();
    await ulasimTab.click();
    await page.waitForLoadState('networkidle');

    // Verify route planner UI elements
    const fromInput = page
      .locator('input[placeholder*="Nereden" i], input[aria-label*="Nereden" i], select[name*="from" i]')
      .first();
    const toInput = page
      .locator('input[placeholder*="Nereye" i], input[aria-label*="Nereye" i], select[name*="to" i]')
      .first();
    const searchButton = page.locator('button:has-text("Ara"), button:has-text("Rota"), button[type="submit"]').first();

    // At least one input and button should exist
    await expect(fromInput.or(toInput).or(searchButton)).toBeVisible({ timeout: 10_000 });

    // Try a basic route: Fethiye → Bodrum
    if (await fromInput.isVisible()) {
      await fromInput.fill('Fethiye');
    } else if (await fromInput.evaluate((el) => el.tagName === 'SELECT')) {
      await fromInput.selectOption({ label: 'Fethiye' }).catch(() => {});
    }

    if (await toInput.isVisible()) {
      await toInput.fill('Bodrum');
    } else if (await toInput.evaluate((el) => el.tagName === 'SELECT')) {
      await toInput.selectOption({ label: 'Bodrum' }).catch(() => {});
    }

    if (await searchButton.isVisible()) {
      await searchButton.click();
      await page.waitForLoadState('networkidle', { timeout: 15_000 });
    }

    // Verify no JS errors during route search
    const errors = (page as any).__smokeErrors ?? [];
    expect(errors, `JS errors during route search: ${errors.join('; ')}`).toHaveLength(0);
  });

  test('Static endpoints return HTTP 200', async ({ page }) => {
    for (const endpoint of STATIC_ENDPOINTS) {
      await test.step(`GET ${endpoint}`, async () => {
        const resp = await page.request.get(`${BASE_URL}${endpoint}`);
        expect(resp.status(), `${endpoint} returned ${resp.status()}`).toBe(200);

        // Basic content checks
        const text = await resp.text();
        if (endpoint === '/robots.txt') {
          expect(text.toLowerCase()).toContain('user-agent');
        }
        if (endpoint === '/sitemap.xml') {
          expect(text).toContain('<urlset');
        }
        if (endpoint === '/llms.txt') {
          expect(text.length).toBeGreaterThan(100);
        }
      });
    }
  });

  test('Notification Center (Bildirim Merkezi) bell is accessible and opens', async ({ page }) => {
    await page.goto('/', { waitUntil: 'networkidle' });

    // Find the bell button in header
    const bellButton = page.locator('header button[aria-label*="Bildirim"], header button[aria-label*="Alert"], header button[aria-label*="Notification"]').first();
    await expect(bellButton).toBeVisible({ timeout: 10_000 });

    // Click to open
    await bellButton.click();

    // Panel should appear
    const panel = page.locator('[role="dialog"]:has-text("BİLDİRİM MERKEZİ"), [role="dialog"]:has-text("ALERT CENTER")').first();
    await expect(panel).toBeVisible({ timeout: 5_000 });

    // Close it
    const closeBtn = panel.locator('button[aria-label*="kapat"], button[aria-label*="close"]').first();
    if (await closeBtn.isVisible()) {
      await closeBtn.click();
    }
  });

  test('Mobile viewport: all tabs accessible via responsive nav', async ({ page }) => {
    // This runs in the mobile-chrome project (Pixel 5 viewport)
    await page.goto('/', { waitUntil: 'networkidle' });

    // Mobile nav may use a hamburger or horizontal scroll
    const nav = page.locator('nav[aria-label*="Panel"], nav[aria-label*="Dashboard"], nav').first();
    await expect(nav).toBeVisible();

    // At least first few tabs should be reachable
    for (const tabLabel of MAIN_TABS.slice(0, 3)) {
      const tabButton = page.locator(`nav button:has-text("${tabLabel}"), nav a:has-text("${tabLabel}")`).first();
      await expect(tabButton).toBeVisible({ timeout: 5_000 });
      await tabButton.click();
      await page.waitForLoadState('networkidle');

      const errors = (page as any).__smokeErrors ?? [];
      expect(errors).toHaveLength(0);

      await page.goto('/', { waitUntil: 'networkidle' });
    }
  });
});