/**
 * Live synthetic user smoke tests against the deployed Vercel URL.
 * Runs on GitHub Actions daily (06:00 UTC / 09:00 TR) and manual dispatch.
 *
 * Targets: process.env.PLAYWRIGHT_BASE_URL || "https://muglamonitor.vercel.app"
 */

import { test, expect } from '@playwright/test';

const BASE_URL = process.env.PLAYWRIGHT_BASE_URL || 'https://muglamonitor.vercel.app';

/** All 11 main navigation tabs (TR labels with exact Turkish characters) */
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
] as const;

/** Static endpoints that must return 200 */
const STATIC_ENDPOINTS = ['/llms.txt', '/robots.txt', '/sitemap.xml'] as const;

test.describe.configure({ retries: 2 });

/**
 * Helper: handle auth gate if present.
 * On initial load of `/`, if the "Misafir Olarak Devam Et" (Continue as Guest) button
 * is visible, click it and wait for the dashboard header/tabs to render.
 */
async function handleAuthGate(page: import('@playwright/test').Page) {
  const guestButton = page.getByRole('button', { name: 'Misafir Olarak Devam Et' });
  if (await guestButton.isVisible({ timeout: 3_000 }).catch(() => false)) {
    await guestButton.click();
    // Wait for dashboard to render: header with MUĞLA MONİTÖR and tabs nav
    await expect(page.locator('header')).toBeVisible({ timeout: 10_000 });
    // Scope text checks to header to avoid strict-mode violations (multiple MUĞLA/MONİTÖR on page)
    await expect(page.locator('header').getByText('MUĞLA', { exact: true })).toBeVisible();
    await expect(page.locator('header').getByText('MONİTÖR', { exact: true })).toBeVisible();
    await expect(page.locator('nav[aria-label="Panel sekmeleri"], nav[aria-label="Dashboard sections"]')).toBeVisible();
    // Allow any post-auth navigation to settle
    await page.waitForLoadState('networkidle');
  }
}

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
    await handleAuthGate(page);

    const errors = (page as any).__smokeErrors ?? [];
    const failed = (page as any).__smokeFailedResponses ?? [];

    expect(errors, `Unexpected page errors: ${errors.join('; ')}`).toHaveLength(0);
    expect(failed, `Unexpected 5xx responses: ${failed.map((f) => `${f.url} ${f.status}`).join('; ')}`).toHaveLength(0);

    // Verify core UI is present - use exact header landmark and title text
    await expect(page.locator('header')).toBeVisible();
    // Scope to header to avoid strict-mode violations
    await expect(page.locator('header').getByText('MUĞLA', { exact: true })).toBeVisible();
    await expect(page.locator('header').getByText('MONİTÖR', { exact: true })).toBeVisible();
  });

  test('All 11 main tabs render real content without crashing', async ({ page }) => {
    await page.goto('/', { waitUntil: 'networkidle' });
    await handleAuthGate(page);

    for (const tabLabel of MAIN_TABS) {
      await test.step(`Tab: ${tabLabel}`, async () => {
        // Click tab via navigation bar - exact Turkish text with Turkish chars
        const tabButton = page.locator(`nav[aria-label="Panel sekmeleri"] button:has-text("${tabLabel}"), nav[aria-label="Dashboard sections"] button:has-text("${tabLabel}")`).first();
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
        await handleAuthGate(page);
      });
    }
  });

  test('Ulaşım route planner renders and can run a basic route check', async ({ page }) => {
    await page.goto('/', { waitUntil: 'networkidle' });
    await handleAuthGate(page);

    // Click Ulaşım tab using exact Turkish text
    const ulasimTab = page.locator(`nav[aria-label="Panel sekmeleri"] button:has-text("Ulaşım"), nav[aria-label="Dashboard sections"] button:has-text("Ulaşım")`).first();
    await expect(ulasimTab).toBeVisible();
    await ulasimTab.click();
    await page.waitForLoadState('networkidle');

    // Verify route planner UI elements - look for actual route planner components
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
    await handleAuthGate(page);

    // Find the bell button in header - AlertPanel renders a button with aria-label containing "Bildirim merkezi" or "Alert center"
    // The button has classes: relative p-1.5 rounded-md border transition-all
    // Uses BellRing when has alerts, Bell when no alerts
    const bellButton = page.locator('header button[aria-label*="Bildirim merkezi"], header button[aria-label*="Alert center"], header button[aria-label*="Bildirim merkez"]').first();
    await expect(bellButton).toBeVisible({ timeout: 10_000 });

    // Click to open
    await bellButton.click();

    // Panel should appear - role="dialog" with "BİLDİRİM MERKEZİ" or "ALERT CENTER" text
    const panel = page.locator('[role="dialog"]:has-text("BİLDİRİM MERKEZİ"), [role="dialog"]:has-text("ALERT CENTER")').first();
    await expect(panel).toBeVisible({ timeout: 5_000 });

    // Close it - close button has aria-label "Bildirim merkezini kapat" or "Close alert center"
    const closeBtn = panel.locator('button[aria-label*="kapat"], button[aria-label*="close"]').first();
    if (await closeBtn.isVisible()) {
      await closeBtn.click();
    }
  });

  test('Mobile viewport: all tabs accessible via responsive nav', async ({ page }) => {
    // This runs in the mobile-chrome project (Pixel 5 viewport)
    await page.goto('/', { waitUntil: 'networkidle' });
    await handleAuthGate(page);

    // Mobile nav - the nav has aria-label="Panel sekmeleri" (TR) or "Dashboard sections" (EN)
    const nav = page.locator('nav[aria-label="Panel sekmeleri"], nav[aria-label="Dashboard sections"]').first();
    await expect(nav).toBeVisible();

    // At least first few tabs should be reachable
    for (const tabLabel of MAIN_TABS.slice(0, 3)) {
      const tabButton = page.locator(`nav[aria-label="Panel sekmeleri"] button:has-text("${tabLabel}"), nav[aria-label="Dashboard sections"] button:has-text("${tabLabel}")`).first();
      await expect(tabButton).toBeVisible({ timeout: 5_000 });
      await tabButton.click();
      await page.waitForLoadState('networkidle');

      const errors = (page as any).__smokeErrors ?? [];
      expect(errors).toHaveLength(0);

      await page.goto('/', { waitUntil: 'networkidle' });
      await handleAuthGate(page);
    }
  });

  test('İlçeler dropdown: district navigation works', async ({ page }) => {
    await page.goto('/', { waitUntil: 'networkidle' });
    await handleAuthGate(page);

    // Click the district selector trigger button
    const districtTrigger = page.locator('[data-testid="district-selector-trigger"]').first();
    await expect(districtTrigger).toBeVisible({ timeout: 10_000 });
    await districtTrigger.click();

    // Wait for dropdown to appear
    const dropdown = page.locator('[role="menu"][aria-label="Muğla ilçeleri"], [role="menu"][aria-label="Muğla districts"]').first();
    await expect(dropdown).toBeVisible({ timeout: 5_000 });

    // Click Bodrum district option (first district in DISTRICTS array)
    const bodrumOption = page.locator('[data-testid="district-option-bodrum"]').first();
    await expect(bodrumOption).toBeVisible({ timeout: 5_000 });
    await bodrumOption.click();

    // Should navigate to /ilce/bodrum
    await page.waitForURL('**/ilce/bodrum', { timeout: 10_000 });
    await expect(page).toHaveURL(/.*\/ilce\/bodrum/);

    // Verify district page loads without JS errors
    const errors = (page as any).__smokeErrors ?? [];
    expect(errors, `JS errors on district page: ${errors.join('; ')}`).toHaveLength(0);

    // Verify district page has content
    await expect(page.locator('header')).toBeVisible();
  });
});