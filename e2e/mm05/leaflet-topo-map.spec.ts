/**
 * MM-05-4: MapLibre haritası doğrulaması.
 * - Ulaşım sekmesi içindeki rota haritası (MapLibre GL JS, OpenFreeMap Dark) başlatılır.
 * - Harita, MUGLA_DISTRICTS_GEOJSON (13 ilçe GeoJSON) ile 13 ilçe overlay'ı çizer.
 * - Harita etkileşimli zoom kontrollerine sahiptir.
 * - Chromium'da WebGL yoksa map-unavailable fallback'i görüntülenir; bu durumda
 *   harita assertion'ları atlanır (headless GPU'suz ortam için temiz çıkış).
 */
import { test, expect } from '@playwright/test';
import { mockSupabaseRequests } from './lib';

test.beforeEach(async ({ page }) => {
  await mockSupabaseRequests(page);
});

test('Rota haritası MapLibre ile başlatılır, 13 ilçe overlayı ve zoom kontrolleri vardır', async ({ page }) => {
  await page.goto('/vatandas');
  await page.waitForLoadState('networkidle');

  // Ulaşım sekmesine geç (MultimodalRoutePlanner + rota haritası burada)
  const ulasimTab = page.locator('nav[aria-label="Panel sekmeleri"] button', { hasText: 'Ulaşım' }).first();
  await expect(ulasimTab).toBeVisible({ timeout: 10_000 });
  await ulasimTab.click();

  // Harita sarmalayıcısı (data-testid="route-map")
  const routeMap = page.locator('[data-testid="route-map"]');
  await expect(routeMap).toBeVisible({ timeout: 15_000 });

  // WebGL yoksa MapLibre map-unavailable fallback'ini doğrula ve harita
  // assertion'larını atla (headless Chromium GPU'suz olabilir).
  const unavailable = routeMap.locator('[data-testid="map-unavailable"]');
  if (await unavailable.isVisible().catch(() => false)) {
    await expect(unavailable).toBeVisible();
    test.skip(true, 'Chromiumda WebGL yok; map-unavailable fallback doğrulandı.');
    return;
  }

  // Gerçek MapLibre kontenerı: data-testid + .maplibregl-map sınıfı
  const mapContainer = routeMap.locator('[data-testid="maplibre-map-container"]');
  await expect(mapContainer).toHaveCount(1);
  await expect(mapContainer).toHaveClass(/maplibregl-map/);
  await expect(mapContainer).not.toHaveClass(/leaflet-container/);

  // 13 ilçe katmanı verisi (MapLibre geojson source + overlay layers)
  await expect(mapContainer).toHaveAttribute('data-mugla-district-layer-count', '13', {
    timeout: 15_000,
  });
  await expect(mapContainer).toHaveAttribute('data-mugla-district-source', 'mugla-districts-source');

  // Etkileşimli zoom kontrolleri (MapLibre dark-glass testid'leri)
  const zoomIn = routeMap.locator('[data-testid="map-zoom-in"]');
  const zoomOut = routeMap.locator('[data-testid="map-zoom-out"]');
  await expect(zoomIn).toBeVisible();
  await expect(zoomOut).toBeVisible();
  await expect(zoomIn).toHaveAttribute('aria-label', /Yakınlaştır|Zoom in/);
  await expect(zoomOut).toHaveAttribute('aria-label', /Uzaklaştır|Zoom out/);
});