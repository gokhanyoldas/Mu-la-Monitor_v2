/**
 * MM-05-1: Gerçek kullanıcı rotası doğrulaması.
 * Ulaşım sekmesi içindeki MultimodalRoutePlanner'da Fethiye → Bodrum
 * araması geçerli bir rota sonucu (taxi-estimate-card) verir ve
 * "Rota bulunamadı" / hata banner'ları görünmez.
 */
import { test, expect } from '@playwright/test';
import { mockSupabaseRequests } from './lib';

test.beforeEach(async ({ page }) => {
  await mockSupabaseRequests(page);
});

/** PlacePicker'daki bir adımı (örn. "Fethiye") seçer. */
async function selectPlace(page: import('@playwright/test').Page, input: import('@playwright/test').Locator, name: string) {
  await input.click();
  await input.fill(name);
  // PlacePicker seçenek düğümü metnin başlangıç harfi eşleşen adla başlamalıdır.
  const option = page.locator('button', { hasText: new RegExp('^' + name) }).first();
  await expect(option).toBeVisible({ timeout: 8_000 });
  await option.click();
}

test('Fethiye → Bodrum rotası geçerli rota sonucu verir, hata banner görünmez', async ({ page }) => {
  await page.goto('/vatandas');
  await page.waitForLoadState('networkidle');

  // Ulaşım sekmesini seç
  const ulasimTab = page.locator('nav[aria-label="Panel sekmeleri"] button', { hasText: 'Ulaşım' }).first();
  await expect(ulasimTab).toBeVisible({ timeout: 10_000 });
  await ulasimTab.click();

  // Planlayıcı girdileri görünmeli
  const fromInput = page.locator('[data-testid="transit-from"]');
  const toInput = page.locator('[data-testid="transit-to"]');
  const planButton = page.locator('[data-testid="transit-plan-btn"]');
  await expect(fromInput).toBeVisible({ timeout: 10_000 });
  await expect(toInput).toBeVisible();
  await expect(planButton).toBeVisible();

  // from = Fethiye, to = Bodrum
  await selectPlace(page, fromInput, 'Fethiye');
  await selectPlace(page, toInput, 'Bodrum');

  // Seçilen yerler Fethiye ve Bodrum olmalı
  await expect(fromInput).toHaveValue('Fethiye');
  await expect(toInput).toHaveValue('Bodrum');

  // Plan'a bas
  await planButton.click();

  // Geçerli rota sonucu: taxi-estimate-card (plan.found) görünmeli
  await expect(page.getByTestId('taxi-estimate-card')).toBeVisible({ timeout: 20_000 });

  // "Rota bulunamadı" asla görünmemeli
  await expect(page.getByText('Rota bulunamadı')).toHaveCount(0);

  // Rota özeti içinde Fethiye → Bodrum bilgisi geçmeli
  await expect(page.locator('body')).toContainText('Fethiye → Bodrum');

  // Otomatik keşfedilen transfer alternatifleri görünmeli (Fethiye → Bodrum
  // için en az bir aktarma noktası içeren alternatifler, adım ayrıştırılmış).
  await expect(page.getByTestId('transfer-alternatives')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('body')).toContainText('Aktarma:');
});
