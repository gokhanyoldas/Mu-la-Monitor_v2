/**
 * MM-05-6: Mobil header regression testleri (390×844 ve 320×844).
 *
 * Kapsam:
 * - Misafir ve oturum açmış görünümlerde documentElement.scrollWidth <= innerWidth.
 * - Görünüm (AccessibilityToolbar) popover'ı viewport içinde kalır ve
 *   Uzman / Sade'ye geç / A+ / AÇIK içeriği tıklanabilir görünür.
 * - Hesap menüsü viewport içinde kalır; mobilde standalone Çıkış Yap gizli,
 *   tam e-posta menü içinde görünür.
 * - Mobilde çan ikonu yalnızca bir tanesi (AlertCenter) görünür;
 *   masaüstünde ikisi de görünür ve erişilebilir adları farklıdır.
 */
import { test, expect, type Page } from '@playwright/test';

const AUTH_STORAGE_KEYS = [
  // CI: playwright-mm05 workflow placeholder Supabase projesi
  'sb-ci-placeholder-auth-token',
  // Canlı/proxy preview projeleri
  'sb-ntheudveohozxdjgcvif-auth-token',
  // Yerel placeholder preview (http://localhost:54321)
  'sb-localhost-auth-token',
];

const TEST_EMAIL = 'mobile.header.test@example.com';

function createFakeSession(email: string) {
  const b64url = (value: string) =>
    Buffer.from(value, 'utf-8').toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    sub: '00000000-0000-4000-8000-000000000001',
    email,
    email_verified: true,
    app_metadata: { provider: 'email', roles: ['user'] },
    user_metadata: { full_name: 'Test Kullanıcı' },
    role: 'authenticated',
    aud: 'authenticated',
    iat: now,
    exp: now + 60 * 60 * 24 * 365,
  };
  const token = `${b64url(JSON.stringify({ alg: 'none', typ: 'JWT' }))}.${b64url(
    JSON.stringify(payload)
  )}.signature`;

  return {
    access_token: token,
    refresh_token: 'playwright-fake-refresh-token',
    expires_at: now + 60 * 60 * 24 * 365,
    token_type: 'bearer',
    user: {
      id: '00000000-0000-4000-8000-000000000001',
      email,
      email_confirmed_at: new Date(now * 1000).toISOString(),
      app_metadata: { provider: 'email', roles: ['user'] },
      user_metadata: { full_name: 'Test Kullanıcı' },
      aud: 'authenticated',
    },
  };
}

async function mockSupabaseRequests(page: Page): Promise<void> {
  await page.route(/supabase\.co|localhost:54321/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: '[]',
    })
  );
}

async function signInFakeUser(page: Page): Promise<void> {
  await page.addInitScript(
    ({ keys, session }) => {
      for (const key of keys) {
        try {
          window.localStorage.setItem(key, JSON.stringify(session));
        } catch {
          // Storage kullanılamıyorsa sessizce atla.
        }
      }
    },
    { keys: AUTH_STORAGE_KEYS, session: createFakeSession(TEST_EMAIL) }
  );
}

async function expectNoHorizontalOverflow(page: Page, label: string): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth
  );
  expect(
    overflow,
    `${label}: yatay taşma ${overflow}px (viewport ${await page.evaluate(() => window.innerWidth)}px)`
  ).toBeLessThanOrEqual(0);
}

async function expectWithinViewport(page: Page, locator: ReturnType<Page['locator']>, label: string): Promise<void> {
  const box = await locator.boundingBox();
  expect(box, `${label}: konum bulunamadı`).not.toBeNull();
  const viewport = await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }));
  expect(box!.x, `${label}: sol kenar viewport dışında`).toBeGreaterThanOrEqual(0);
  expect(box!.y, `${label}: üst kenar viewport dışında`).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width, `${label}: sağ kenar viewport dışında`).toBeLessThanOrEqual(viewport.width);
  expect(box!.y + box!.height, `${label}: alt kenar viewport dışında`).toBeLessThanOrEqual(viewport.height);
}

async function assertDisplayMenuContents(page: Page): Promise<void> {
  const panel = page.getByTestId('display-menu-panel');
  await expect(panel).toBeVisible();

  // Popover içindeki tüm işlemler görünürlü ve tıklanabilir olmalı.
  await expect(panel.getByTestId('view-mode-toggle')).toBeVisible();
  await expect(panel.getByTestId('font-increase-btn')).toBeVisible();
  await expect(panel.getByTestId('font-decrease-btn')).toBeVisible();
  await expect(panel.getByTestId('contrast-toggle-btn')).toBeVisible();

  await expect(panel.getByText('Uzman', { exact: true }).first()).toBeVisible();
  await expect(panel.getByText("Sade'ye geç")).toBeVisible();
  await expect(panel.getByText('A+')).toBeVisible();

  // Yüksek kontrast açılınca AÇIK durumu de panel içinde görünür.
  await panel.getByTestId('contrast-toggle-btn').click();
  await expect(panel.getByText('AÇIK')).toBeVisible();
  await panel.getByTestId('contrast-toggle-btn').click();
}

test.use({ viewport: { width: 390, height: 844 } });

test('Misafir 390px: taşma yok, Görünüm menüsü viewport içinde, tek çan görünür', async ({ page }) => {
  await mockSupabaseRequests(page);
  await page.goto('/');
  await expect(page.getByTestId('header-login-btn')).toBeVisible({ timeout: 15_000 });

  await expectNoHorizontalOverflow(page, 'misafir ilk render');

  // Mobilde çan ikonu yalnızca uygulama içi bildirim merkezi (tek işlevsel çan).
  await expect(page.getByTestId('notification-bell')).toBeHidden();
  await expect(page.getByTestId('alert-center-button')).toBeVisible();

  await page.getByTestId('display-menu-trigger').click();
  await assertDisplayMenuContents(page);
  await expectWithinViewport(page, page.getByTestId('display-menu-panel'), 'Görünüm paneli');
  await expectNoHorizontalOverflow(page, 'misafir Görünüm popover açılışından sonra');

  await page.keyboard.press('Escape');
  await expect(page.getByTestId('display-menu-panel')).toBeHidden();
});

test('Oturum açmış 390px: taşma yok, hesap menüsü viewport içinde, tek çan görünür', async ({ page }) => {
  await signInFakeUser(page);
  await mockSupabaseRequests(page);
  await page.goto('/');
  await expect(page.getByTestId('header-account-trigger')).toBeVisible({ timeout: 15_000 });

  await expectNoHorizontalOverflow(page, 'oturum açmış ilk render');

  // Mobilde standalone Çıkış Yap gizli; tam e-posta menü içinde sunulur.
  await expect(page.getByTestId('header-signout-btn')).toBeHidden();
  await expect(page.getByTestId('header-user-badge')).toBeHidden();
  await expect(page.getByTestId('notification-bell')).toBeHidden();
  await expect(page.getByTestId('alert-center-button')).toBeVisible();

  await page.getByTestId('header-account-trigger').click();
  const menu = page.getByTestId('header-account-menu');
  await expect(menu).toBeVisible();
  await expectWithinViewport(page, menu, 'Hesap menüsü');
  await expect(menu.getByText(TEST_EMAIL)).toBeVisible();
  await expect(menu.getByRole('button', { name: 'Çıkış Yap' })).toBeVisible();
  await expectNoHorizontalOverflow(page, 'oturum açmış hesap menüsü açılışından sonra');
  await page.keyboard.press('Escape');

  await page.getByTestId('display-menu-trigger').click();
  await assertDisplayMenuContents(page);
  await expectWithinViewport(page, page.getByTestId('display-menu-panel'), 'Görünüm paneli (oturum açmış)');
  await expectNoHorizontalOverflow(page, 'oturum açmış Görünüm popover açılışından sonra');
});

test("Oturum açmış 320px: hesap ve Görünüm popover'ları viewport içinde kalır", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await signInFakeUser(page);
  await mockSupabaseRequests(page);
  await page.goto('/');
  await expect(page.getByTestId('header-account-trigger')).toBeVisible({ timeout: 15_000 });

  await expectNoHorizontalOverflow(page, '320px ilk render');

  await page.getByTestId('header-account-trigger').click();
  await expectWithinViewport(page, page.getByTestId('header-account-menu'), '320px hesap menüsü');
  await expectNoHorizontalOverflow(page, '320px hesap menüsü açılışından sonra');
  await page.keyboard.press('Escape');

  await page.getByTestId('display-menu-trigger').click();
  await expectWithinViewport(page, page.getByTestId('display-menu-panel'), '320px Görünüm paneli');
  await expectNoHorizontalOverflow(page, '320px Görünüm paneli açılışından sonra');
});

test('Masaüstü 1280px: iki çan ayrı ve farkli erisilebilir adlarla gorunur', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await signInFakeUser(page);
  await mockSupabaseRequests(page);
  await page.goto('/');
  await expect(page.getByTestId('header-account-trigger')).toBeVisible({ timeout: 15_000 });

  await expectNoHorizontalOverflow(page, 'masaustu ilk render');

  const notificationBell = page.getByTestId('notification-bell').locator('button');
  const alertCenter = page.getByTestId('alert-center-button');
  await expect(notificationBell).toBeVisible();
  await expect(alertCenter).toBeVisible();

  const notificationLabel = (await notificationBell.getAttribute('aria-label')) ?? '';
  const alertLabel = (await alertCenter.getAttribute('aria-label')) ?? '';
  expect(notificationLabel.trim()).not.toBe(alertLabel.trim());
  expect(notificationLabel.length).toBeGreaterThan(0);
  expect(alertLabel.length).toBeGreaterThan(0);
});