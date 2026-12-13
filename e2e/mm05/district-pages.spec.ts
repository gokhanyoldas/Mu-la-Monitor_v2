/**
 * MM-05-3: 13 ilçe için doğrudan /ilce/:slug URL'leri.
 * Her sayfa: başlık (h1), üst breadcrumb ve temiz render doğrulaması.
 * Not: "Menteşe" /ilce/mentese ile /ilce/Menteşe'e çözülür ve
 * DistrictPage "Muğla Merkez" adını gösterir (bilinen veri eşleşmesi).
 */
import { test, expect } from '@playwright/test';
import { mockSupabaseRequests, DISTRICTS } from './lib';

test.beforeEach(async ({ page }) => {
  await mockSupabaseRequests(page);
});

test('13 ilçe /ilce/:slug sayfaları geçerli (başlık + breadcrumb + temiz render)', async ({ page }) => {
  for (const district of DISTRICTS) {
    await test.step(`İlçe: ${district.name}`, async () => {
      await page.goto(`/ilce/${district.slug}`);

      // Temel başlık: "{NAME} / MUĞLA"
      const h1 = page.locator('h1');
      await expect(h1).toBeVisible({ timeout: 15_000 });
      await expect(h1).toContainText(district.name.toUpperCase());
      await expect(h1).toContainText('/ MUĞLA');

      // Üst breadcrumb: "Ana" butonu + ilçe adı
      await expect(page.getByRole('button', { name: 'Ana', exact: true })).toBeVisible();
      await expect(page.locator('body')).toContainText(district.name);

      // Temiz render: "İlçe bulunamadı" yok
      await expect(page.getByText('İlçe bulunamadı')).toHaveCount(0);
    });
  }
});
