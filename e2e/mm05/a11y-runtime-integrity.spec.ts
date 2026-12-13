/**
 * MM-05-5: Erişilebilirlik gate (kritik etki = critical ihlalleri CI'da
 * fail olur) ve MM-05-6: Runtime & ağ bütünlüğü (uncaught pageerror,
 * console error ve 5xx yanıtlar kritik sayfalarda sıfır olmalı).
 */
import { test, expect } from '@playwright/test';
import { AxeBuilder } from '@axe-core/playwright';
import { mockSupabaseRequests } from './lib';

const CRITICAL_ROUTES = ['/', '/vatandas', '/osint', '/sosyal-istihbarat', '/ilce/bodrum'];

/** Leaflet/OSM tile iç stillerini at (a11y denetlemesinden hariç). */
function leafletExcludes() {
  return [
    '.leaflet-container',
    '.leaflet-tile-pane',
    '.leaflet-overlay-pane',
    '.leaflet-control-attribution',
    '[class*="leaflet-"]',
  ];
}

async function runCriticalAxe(page: import('@playwright/test').Page, label: string) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa'])
    .exclude(leafletExcludes())
    .analyze();
  const critical = results.violations.filter((v) => v.impact === 'critical');
  if (critical.length > 0) {
    const details = critical
      .map((v) => `${v.id} (${v.impact}): ${v.help} — nodes: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)
      .join('\n');
    throw new Error(`[${label}] critical axe violations:\n${details}`);
  }
}

test.beforeEach(async ({ page }) => {
  await mockSupabaseRequests(page);
});

test('Kritik rotalarda critical etkili axe ihlalleri yok', async ({ page }) => {
  for (const route of CRITICAL_ROUTES) {
    await test.step(`Axe: ${route}`, async () => {
      await page.goto(route);
      await page.waitForLoadState('networkidle');
      await runCriticalAxe(page, route);
    });
  }
});

test('Kritik sayfalarda uncaught pageerror, console error ve 5xx yok', async ({ page }) => {
  const errors: string[] = [];
  const failedResponses: { url: string; status: number }[] = [];

  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
  });
  page.on('response', (resp) => {
    if (resp.status() >= 500) failedResponses.push({ url: resp.url(), status: resp.status() });
  });

  for (const route of CRITICAL_ROUTES) {
    await test.step(`Runtime: ${route}`, async () => {
      await page.goto(route);
      await page.waitForLoadState('networkidle');
      // Bekleme süresi: ağ istekleri ve lazy chunk yüklemeleri tamamlansın.
      await page.waitForTimeout(1000);
    });
  }

  expect(errors, `Beklenmeyen hata kayıtları:\n${errors.join('\n')}`).toHaveLength(0);
  expect(failedResponses, `5xx yanıtlar:\n${failedResponses.map((f) => `${f.status} ${f.url}`).join('\n')}`).toHaveLength(0);
});
