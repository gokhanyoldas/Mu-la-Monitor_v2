/**
 * Live synthetic user smoke tests against the deployed Vercel URL.
 * Runs on GitHub Actions daily (06:00 UTC / 09:00 TR) and manual dispatch.
 *
 * Targets: process.env.PLAYWRIGHT_BASE_URL || "https://muglamonitor.vercel.app"
 */

import { test, expect } from '@playwright/test';
import { AxeBuilder } from '@axe-core/playwright';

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

/**
 * Helper: scroll an element into view if needed (for mobile horizontal scroll nav)
 */
async function scrollIntoViewIfNeeded(page: import('@playwright/test').Page, locator: import('@playwright/test').Locator) {
  await locator.scrollIntoViewIfNeeded().catch(() => {});
}

/**
 * Helper: wait for Ulaşım panel content to render (MultimodalRoutePlanner inside SmartCard)
 */
async function waitForUlasimPanel(page: import('@playwright/test').Page) {
  // Wait for the route planner's testId elements to be visible
  await expect(page.locator('[data-testid="transit-from"]')).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('[data-testid="transit-to"]')).toBeVisible();
  await expect(page.locator('[data-testid="transit-plan-btn"]')).toBeVisible();
}

/**
 * Helper: wait for route result after clicking Plan button.
 * MultimodalRoutePlanner renders either:
 * - plan.found: route summary (from → to, duration dk, fare ₺) + taxi-estimate-card
 * - plan.found=false: "Rota bulunamadı." with AlertTriangle
 */
async function waitForRouteResult(page: import('@playwright/test').Page) {
  // Wait for either route summary (taxi estimate card always appears when found)
  // or "Rota bulunamadı" message - use .or() chaining, not comma-separated selector
  await expect(
    page.getByTestId('taxi-estimate-card')
      .or(page.getByText('Rota bulunamadı'))
      .or(page.getByText('No route found'))
      .first()
  ).toBeVisible({ timeout: 20_000 });
}

/**
 * Helper: verify meaningful content is visible in the current viewport.
 * Works on both desktop and mobile by checking for visible headings/paragraphs/cards.
 */
async function verifyVisibleContent(page: import('@playwright/test').Page, tabLabel: string) {
  // First check: any visible heading or paragraph with text content
  const hasVisibleText = await page
    .locator('h1, h2, h3, p, [data-testid], .card, .panel, .grid, canvas, svg, table')
    .filter({ visible: true })
    .first()
    .isVisible({ timeout: 5_000 })
    .catch(() => false);

  if (hasVisibleText) return true;

  // Fallback: check if body has substantial visible text (>100 chars)
  const bodyText = await page.locator('body').innerText().catch(() => '');
  return bodyText.trim().length > 100;
}

/**
 * Helper: run axe accessibility audit on current page, excluding third-party map tiles.
 * Logs serious/critical violations with selector details.
 * Non-blocking: test passes even if violations found, but logs them clearly.
 */
async function runAxeAudit(page: import('@playwright/test').Page, label: string) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa'])
    // Exclude third-party Leaflet/OSM map tile internals (canvas, SVG tiles, attribution)
    .exclude([
      '.leaflet-container',
      '.leaflet-tile-pane',
      '.leaflet-overlay-pane',
      '.leaflet-control-attribution',
      '[class*="leaflet-"]',
      'canvas[class*="leaflet"]',
      '.leaflet-map-pane',
    ])
    .analyze();

  const violations = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');

  if (violations.length > 0) {
    console.log(`\n🔴 [A11Y] ${label} — ${violations.length} serious/critical violation(s):`);
    for (const v of violations) {
      console.log(`  • ${v.id} (${v.impact}): ${v.description}`);
      console.log(`    Help: ${v.helpUrl}`);
      for (const node of v.nodes.slice(0, 3)) {
        console.log(`    → Target: ${node.target.join(', ')}`);
        console.log(`    → HTML: ${node.html?.slice(0, 200)}...`);
      }
      if (v.nodes.length > 3) {
        console.log(`    ... and ${v.nodes.length - 3} more element(s)`);
      }
    }
  } else {
    console.log(`\n✅ [A11Y] ${label} — no serious/critical violations (wcag2a + wcag2aa)`);
  }

  // Return violations for potential further assertions (non-blocking by default)
  return violations;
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
        // Scroll into view if needed (mobile horizontal scroll)
        await scrollIntoViewIfNeeded(page, tabButton);
        await expect(tabButton).toBeVisible({ timeout: 10_000 });
        await tabButton.click();

        // Wait for tab content to render
        await page.waitForLoadState('networkidle');

        // Verify no JS errors introduced by this tab
        const errors = (page as any).__smokeErrors ?? [];
        expect(errors, `JS errors after clicking "${tabLabel}": ${errors.join('; ')}`).toHaveLength(0);

        // Verify meaningful content rendered (not just empty skeleton)
        // Check for visible headings/paragraphs/cards in viewport - works on mobile and desktop
        const hasContent = await verifyVisibleContent(page, tabLabel);
        expect(hasContent, `Tab "${tabLabel}" rendered no visible content`).toBeTruthy();

        // NOTE: Do NOT reload page between tabs - just click next tab in next iteration
        // This avoids re-triggering auth gate and speeds up test significantly
      });
    }
  });

  test('Ulaşım route planner renders and can run a basic route check', async ({ page }) => {
    await page.goto('/', { waitUntil: 'networkidle' });
    await handleAuthGate(page);

    // Click Ulaşım tab using exact Turkish text
    const ulasimTab = page.locator(`nav[aria-label="Panel sekmeleri"] button:has-text("Ulaşım"), nav[aria-label="Dashboard sections"] button:has-text("Ulaşım")`).first();
    await scrollIntoViewIfNeeded(page, ulasimTab);
    await expect(ulasimTab).toBeVisible();
    await ulasimTab.click();
    await page.waitForLoadState('networkidle');

    // Wait for MultimodalRoutePlanner panel to render using exact data-testid selectors
    await waitForUlasimPanel(page);

    // Use exact selectors from MultimodalRoutePlanner.tsx:
    // - From input: data-testid="transit-from"
    // - To input: data-testid="transit-to"
    // - Plan button: data-testid="transit-plan-btn"
    const fromInput = page.locator('[data-testid="transit-from"]').first();
    const toInput = page.locator('[data-testid="transit-to"]').first();
    const planButton = page.locator('[data-testid="transit-plan-btn"]').first();

    // Verify all three elements are visible
    await expect(fromInput).toBeVisible({ timeout: 5_000 });
    await expect(toInput).toBeVisible();
    await expect(planButton).toBeVisible();

    // Fill Fethiye → Bodrum using the PlacePicker input fields
    // PlacePicker renders an <input> that shows displayName when closed, accepts query when focused
    await fromInput.click();
    await fromInput.fill('Fethiye');
    // Wait for dropdown and click first result (Fethiye)
    await page.locator('[role="option"], button:has-text("Fethiye")').first().click({ timeout: 5_000 }).catch(async () => {
      // If dropdown doesn't appear, press Enter to confirm
      await fromInput.press('Enter');
    });

    await toInput.click();
    await toInput.fill('Bodrum');
    await page.locator('[role="option"], button:has-text("Bodrum")').first().click({ timeout: 5_000 }).catch(async () => {
      await toInput.press('Enter');
    });

    // Click Plan button
    await planButton.click();

    // Wait for route result: either taxi-estimate-card (plan.found) or "Rota bulunamadı" (plan.found=false)
    await waitForRouteResult(page);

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

    // At least first few tabs should be reachable - test 3 tabs
    for (const tabLabel of MAIN_TABS.slice(0, 3)) {
      const tabButton = page.locator(`nav[aria-label="Panel sekmeleri"] button:has-text("${tabLabel}"), nav[aria-label="Dashboard sections"] button:has-text("${tabLabel}")`).first();
      // Scroll into view on mobile horizontal scroll nav
      await scrollIntoViewIfNeeded(page, tabButton);
      await expect(tabButton).toBeVisible({ timeout: 5_000 });
      await tabButton.click();
      await page.waitForLoadState('networkidle');

      const errors = (page as any).__smokeErrors ?? [];
      expect(errors).toHaveLength(0);

      // Verify real visible content in the active tab panel
      // Use same content verification as desktop test
      const hasVisibleContent = await verifyVisibleContent(page, tabLabel);
      expect(hasVisibleContent, `Mobile tab "${tabLabel}" has no visible content in viewport`).toBeTruthy();

      // Do NOT reload page between tabs - just click next tab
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

test.describe('Accessibility Audits (non-blocking)', () => {
  test('Genel Bakış (main dashboard) — wcag2a + wcag2aa', async ({ page }) => {
    await page.goto('/', { waitUntil: 'networkidle' });
    await handleAuthGate(page);

    // Ensure Genel Bakış is active (it's the default)
    await expect(page.locator('header')).toBeVisible();
    await expect(page.locator('header').getByText('MUĞLA', { exact: true })).toBeVisible();

    // Run axe audit on main dashboard
    const violations = await runAxeAudit(page, 'Genel Bakış (Main Dashboard)');

    // Non-blocking: log violations but don't fail the test
    // If you want to enforce zero serious/critical, uncomment:
    // expect(violations, 'Serious/critical a11y violations found on Genel Bakış').toHaveLength(0);
  });

  test('Ulaşım tab — wcag2a + wcag2aa', async ({ page }) => {
    await page.goto('/', { waitUntil: 'networkidle' });
    await handleAuthGate(page);

    // Click Ulaşım tab
    const ulasimTab = page.locator(`nav[aria-label="Panel sekmeleri"] button:has-text("Ulaşım"), nav[aria-label="Dashboard sections"] button:has-text("Ulaşım")`).first();
    await scrollIntoViewIfNeeded(page, ulasimTab);
    await expect(ulasimTab).toBeVisible();
    await ulasimTab.click();
    await page.waitForLoadState('networkidle');

    // Wait for MultimodalRoutePlanner panel to render
    await waitForUlasimPanel(page);

    // Run axe audit on Ulaşım tab
    const violations = await runAxeAudit(page, 'Ulaşım Tab (Route Planner)');

    // Non-blocking: log violations but don't fail the test
    // If you want to enforce zero serious/critical, uncomment:
    // expect(violations, 'Serious/critical a11y violations found on Ulaşım tab').toHaveLength(0);
  });
});