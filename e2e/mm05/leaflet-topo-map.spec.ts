/**
 * MM-05-4: Leaflet haritası doğrulaması.
 * - Ulaşım sekmesi içindeki rota haritası (Leaflet) başlatılır.
 * - Harita, public/data/mugla-districts.topo.json (TopoJSON) dosyasından
 *   13 ilçe katmanı çeker (GeoJSON değil).
 * - Harita etkileşimli kontrollerere (zoom butonları) sahip.
 */
import { test, expect } from '@playwright/test';
import { mockSupabaseRequests } from './lib';

test.beforeEach(async ({ page }) => {
  await mockSupabaseRequests(page);
});

test("Rota haritası Leaflet ile başlatılır, TopoJSON'ten 13 ilçe katmanı yüklenir, zoom kontrolleri vardır", async ({ page }) => {
  // TopoJSON isteğini kaydet (race önlemeli: istek baştan kayıtlı olsun)
  const topoRequests: string[] = [];
  page.on('request', (req) => {
    if (req.url().includes('/data/mugla-districts.topo.json')) {
      topoRequests.push(req.url());
    }
  });

  await page.goto('/vatandas');
  await page.waitForLoadState('networkidle');

  // Ulaşım sekmesine geç (MultimodalRoutePlanner + rota haritası burada)
  const ulasimTab = page.locator('nav[aria-label="Panel sekmeleri"] button', { hasText: 'Ulaşım' }).first();
  await expect(ulasimTab).toBeVisible({ timeout: 10_000 });
  await ulasimTab.click();

  // Harita container'ı (data-testid="route-map")
  const routeMap = page.locator('[data-testid="route-map"]');
  await expect(routeMap).toBeVisible({ timeout: 15_000 });

  // Leaflet haritası başlatıldı (container .leaflet-container class'ını alır)
  await expect(routeMap).toHaveClass(/leaflet-container/);

  // Etkileşimli map kontrolleri: zoom in/out butonları
  const zoomControl = routeMap.locator('.leaflet-control-zoom');
  await expect(zoomControl).toBeVisible();
  await expect(zoomControl.locator('.leaflet-control-zoom-in')).toBeVisible();
  await expect(zoomControl.locator('.leaflet-control-zoom-out')).toBeVisible();

  // TopoJSON isteği yapıldı ve /data/mugla-districts.topo.json'ten yükleniyor
  await expect
    .poll(async () => topoRequests.length, { timeout: 15_000 })
    .toBeGreaterThan(0);
  expect(topoRequests[0]).toContain('/data/mugla-districts.topo.json');

  // Dosya gerçekten TopoJSON: type="Topology", 13 geometri
  const topoResponse = await page.request.get('/data/mugla-districts.topo.json');
  expect(topoResponse.status()).toBe(200);
  const topo = (await topoResponse.json()) as {
    type: string;
    objects: { districts: { geometries: unknown[] } };
  };
  expect(topo.type).toBe('Topology');
  expect(topo.objects.districts.geometries).toHaveLength(13);

  // 13 ilçe katmanı haritaya eklendi (test hook: dataset)
  await expect(routeMap).toHaveAttribute('data-mugla-district-layer-count', '13');
});
