/**
 * MM-05-7: Rol sınırlandırmaları.
 * citizen / analyst / admin izole test kimlikleri YALAIZ ortam
 * değişkenlerinden okunur (asla hardcoded). Ortam değişkenleri
 * yoksa test otomatik olarak skip edilir ve raporlanır.
 *
 * Beklenen davranış (useAuth / DashboardHeader gating):
 * - citizen (rol "user"): 7 public sekme görünür; Diyagram ve Muğla Protokol gizli.
 * - analyst: 9 sekme (Diyagram + Muğla Protokol görünür).
 * - admin: 9 sekme + "Yönetim Paneli" linki.
 */
import { test, expect } from '@playwright/test';

const ROLE_ENV: Record<'citizen' | 'analyst' | 'admin', { email: string; password: string }> = {
  citizen: { email: 'MM05_TEST_CITIZEN_EMAIL', password: 'MM05_TEST_CITIZEN_PASSWORD' },
  analyst: { email: 'MM05_TEST_ANALYST_EMAIL', password: 'MM05_TEST_ANALYST_PASSWORD' },
  admin: { email: 'MM05_TEST_ADMIN_EMAIL', password: 'MM05_TEST_ADMIN_PASSWORD' },
};

const PUBLIC_TAB_LABELS = [
  'Sosyal',
  'Ekonomi',
  'Çevre',
  'Turizm',
  'Ulaşım',
  'Güvenlik',
  'Enerji',
] as const;

const GATED_TAB_LABELS = [
  'Diyagram',
  'Muğla Protokol',
] as const;

const ALL_TAB_LABELS = [...PUBLIC_TAB_LABELS, ...GATED_TAB_LABELS];

test('Rol sınırlandırmaları: izole test kimlikleri env değişkenleriyle sağlanıyorsa çalışır, aksi halde skip', async ({ page }) => {
  const missing: string[] = [];
  for (const role of Object.keys(ROLE_ENV) as Array<keyof typeof ROLE_ENV>) {
    if (!process.env[ROLE_ENV[role].email] || !process.env[ROLE_ENV[role].password]) {
      missing.push(ROLE_ENV[role].email);
    }
  }
  if (missing.length > 0) {
    test.skip(true, `MM-05 test role credentials not set (missing: ${missing.join(', ')})`);
  }

  // Ortam değişkenleri mevcut: gerçek kimliklerle giriş yapılır.
  for (const role of ['citizen', 'analyst', 'admin'] as const) {
    const email = process.env[ROLE_ENV[role].email]!;
    const password = process.env[ROLE_ENV[role].password]!;
    await test.step(`Rol: ${role}`, async () => {
      await page.goto('/');
      const emailInput = page.locator('input[type="email"]').first();
      const passwordInput = page.locator('input[type="password"]').first();
      await expect(emailInput).toBeVisible({ timeout: 15_000 });
      await emailInput.fill(email);
      await passwordInput.fill(password);
      await page.getByRole('button', { name: 'GİRİŞ YAP' }).first().click();

      // Sekme butonlarının rol bazlı görünürlüğü
      await expect(page.locator('nav[aria-label="Panel sekmeleri"]')).toBeVisible({ timeout: 20_000 });
      if (role === 'citizen') {
        for (const label of PUBLIC_TAB_LABELS) {
          await expect(page.getByRole('button', { name: label, exact: true })).toBeVisible({ timeout: 10_000 });
        }
        for (const label of GATED_TAB_LABELS) {
          await expect(page.getByRole('button', { name: label, exact: true })).toHaveCount(0);
        }
      } else {
        for (const label of ALL_TAB_LABELS) {
          await expect(page.getByRole('button', { name: label, exact: true })).toBeVisible({ timeout: 10_000 });
        }
      }
      if (role === 'admin') {
        await expect(page.getByTestId('header-management-link')).toBeVisible();
      }
    });
  }
});
