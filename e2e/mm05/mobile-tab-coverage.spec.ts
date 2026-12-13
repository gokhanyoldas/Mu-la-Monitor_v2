/**
 * MM-05-2: Mobil viewport'ta /vatandas üzerindeki tüm public sekme
 * butonları gezilir; yatay taşma (horizontal overflow) yok ve
 * gated sekmeler (Diyagram, Muğla Protokol) gizli kalır.
 */
import { test, expect } from '@playwright/test';
import { mockSupabaseRequests, PUBLIC_TABS, GATED_TABS, EXPECTED_NAV_BUTTON_COUNT } from './lib';

// Bu spec mobil viewport garantisi (Pixel 5 benzeri 390px).
test.use({ viewport: { width: 390, height: 844 } });

test.beforeEach(async ({ page }) => {
  await mockSupabaseRequests(page);
});

test('Mobilde public sekme butonları görünür, gated sekmeler gizli, yatay taşma yok', async ({ page }) => {
  await page.goto('/vatandas');
  await page.waitForLoadState('networkidle');

  const nav = page.locator('nav[aria-label="Panel sekmeleri"]');
  await expect(nav).toBeVisible();

  // Nav buton sayısı: 8 public sekme + 1 İlçeler seçici = 9
  const buttons = nav.locator('button');
  await expect(buttons).toHaveCount(EXPECTED_NAV_BUTTON_COUNT);

  // Gated sekmeler public/guest görünümünde gizli
  for (const gated of GATED_TABS) {
    await expect(page.getByRole('button', { name: gated, exact: true })).toHaveCount(0);
  }

  // Public sekme butonları görünür
  for (const label of PUBLIC_TABS) {
    const btn = page.locator('nav[aria-label="Panel sekmeleri"] button', { hasText: label }).first();
    await expect(btn).toBeVisible({ timeout: 10_000 });
  }

  // Her public sekme gezilir: tıklanın ardında aria-current ve taşma kontrolü
  for (const label of PUBLIC_TABS) {
    const btn = page.locator('nav[aria-label="Panel sekmeleri"] button', { hasText: label }).first();
    await btn.click();
    await expect(btn).toHaveAttribute('aria-current', 'page');

    // Temiz render: sayfa içinde görünür içerik olmalı
    const bodyText = await page.locator('body').innerText();
    expect(bodyText.trim().length).toBeGreaterThan(100);

    // Yatay taşma yok (scrollWidth <= clientWidth)
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow, `Yatay taşma: ${overflow}px (viewport ${await page.evaluate(() => window.innerWidth)}px)`).toBeLessThanOrEqual(0);
  }
});
