# MM-05 — Gerçek Kullanıcı Seyahatleri & Kalite Güvencesi Test Planı

**Stage:** MM-05 (Real User Journeys & Quality Assurance)
**Çalışma yönü:** `test/mm-05-real-user-journeys` (asla `main` push/merge)

---

## 1. Test kapsamı

| # | Kapsam | Test dosyası | Zorunlu davranış |
|---|--------|---------------|-------------------|
| 1 | Rotan doğrulama: Fethiye → Bodrum | `e2e/mm05/route-verification.spec.ts` | `MultimodalRoutePlanner` içinde Fethiye → Bodrum araması **geçerli rota sonucu** verir (`taxi-estimate-card` / `plan.found`) ve `"Rota bulunamadı"` + hata banner'ları görünmez. |
| 2 | Mobil sekme kapsamı | `e2e/mm05/mobile-tab-coverage.spec.ts` | Mobil viewport (390×844) / `/vatandas`; public sekme butonları gezilir; yatay taşma (`scrollWidth - clientWidth <= 0`) yok; gated sekmeler (`Diyagram`, `Muğla Protokol`) gizli. |
| 3 | 13 ilçe `/ilce/:slug` doğrulaması | `e2e/mm05/district-pages.spec.ts` | 13 ilçe (bodrum, marmaris, fethiye, milas, mentese, datca, koycegiz, ortaca, dalaman, seydikemer, ula, yatagan, kavaklidere) için doğrudan URL; başlık (`{NAME}` + `/ MUĞLA`), üst breadcrumb ve temiz render. |
| 4 | Leaflet harita + TopoJSON | `e2e/mm05/leaflet-topo-map.spec.ts` | Ulaşım sekmesi rota haritası (Leaflet) başlatılır; `public/data/mugla-districts.topo.json` (TopoJSON, `type:"Topology"`) istenir ve 13 ilçe katmanı yüklenir; zoom kontrolleri (`leaflet-control-zoom-in/out`) vardır. |
| 5 | Erişilebilirlik gate | `e2e/mm05/a11y-runtime-integrity.spec.ts` | Kritik rotalarda Axe (`wcag2a`+`wcag2aa`); `critical` etki ihlalleri CI'da fail olur. |
| 6 | Runtime & ağ bütünlüğü | `e2e/mm05/a11y-runtime-integrity.spec.ts` | Kritik sayfalarda uncaught `pageerror`, `console.error` ve `5xx` yanıt sıfır olmalı. |
| 7 | Rol sınırlandırmaları | `e2e/mm05/roles.spec.ts` (+ `src/test/mm05-no-hardcoded-secrets.test.ts`) | `citizen` / `analyst` / `admin` izole test kimlikleri **yalnızca** `MM05_TEST_*_EMAIL` / `MM05_TEST_*_PASSWORD` ortam değişkenlerinden okunur; ayar yoksa skip + açık rapor. |
| 8 | CI artifact'ları | `.github/workflows/mm05-real-user-journeys.yml`, `.github/workflows/playwright-smoke.yml` | Playwright HTML raporu, failure screenshot'ları ve trace dosyaları GitHub Actions artifact olarak yüklenir. |
| 9 | Gizli bilgi koruması | `src/test/mm05-no-hardcoded-secrets.test.ts` | e2e/src'te `SUPABASE_SERVICE_ROLE`/`service_role` veya hardcoded şifre yok. |

### Notlar (bilinen çözümler)

- `/ilce/:slug` rotası desteklendi (`src/App.tsx`: `<Route path="/ilce/:slug" ...>`).
- "Menteşe" (`/ilce/mentese`) `getDistrictBySlug` tarafından `Muğla Merkez` ilçesine çözülür; bu bilinen veri eşleşmesi testte izlenir.
- Guest (misafir) görünümünde nav'ta public sekme butonları (8) + İlçeler seçici (1) = 9 nav giriş noktası bulunur; `Diyagram` ve `Muğla Protokol` gated (staff-only) ve gizlidir.
- `MultimodalRoutePlanner` haritasına TopoJSON'ten yüklenen 13 ilçe katmanı eklendi (`src/lib/muglaDistrictsTopo.ts`, `topojson-client` runtime bağımlılığı).
- Gerçek a11y hataları düzeltildi: `CategoryCard` iç içe `<button>` (React `validateDOMNesting` uyarısı + axe `button-name` critical), `IntelligenceFeed` filtre butonu ikon-only (eriksiz accessible name).

---

## 2. Ortam gereksinimleri

Testler `PLAYWRIGHT_BASE_URL` ile hedeflenir. Yerel çalıştırmada:

```bash
# 1) .env (gitignore) — build için placeholder değerler gerekir
printf 'VITE_SUPABASE_URL=https://ci-placeholder.supabase.co\nVITE_SUPABASE_ANON_KEY=ci-placeholder\n' > .env

# 2) build + preview sunucusu
npm run build
npx vite preview --port 3000 --strictPort   # http://localhost:3000

# 3) MM-05 testleri
PLAYWRIGHT_BASE_URL=http://localhost:3000 npx playwright test e2e/mm05

# 4) kapsam dışı testler de hedeflenebilir (canlı URL default'udur)
npx playwright test
```

- Supabase alan adları test ortamında mocklenir (`e2e/mm05/lib.ts` → `mockSupabaseRequests`): yerel build'te placeholder `VITE_SUPABASE_URL` ile derlenir, istenen istekler `200 []` döner. Bu, test altyapısı bir mockudur; üretim verisi bozulmaz.
- Rol testleri için aşağıdaki env değişkenleri (local/CI'da genellikle yok) → skip + açık rapor:
  - `MM05_TEST_CITIZEN_EMAIL`, `MM05_TEST_CITIZEN_PASSWORD`
  - `MM05_TEST_ANALYST_EMAIL`, `MM05_TEST_ANALYST_PASSWORD`
  - `MM05_TEST_ADMIN_EMAIL`, `MM05_TEST_ADMIN_PASSWORD`
- Gerçek şifre/anahtar asla kodda yazılmaz (kontrol: `src/test/mm05-no-hardcoded-secrets.test.ts`).

## 3. Test komutları ve sonuçlar

Yaptığım çalışma sonuçları (yerel, base URL `http://localhost:3000`, proje `chromium-desktop`):

- **Playwright MM-05 subseti** — `npx playwright test e2e/mm05 --project=chromium-desktop`:
  - Toplam 7 test, **6 passed, 1 skipped** (skip: `roles.spec.ts` — `MM05_TEST_*` ortam değişkenleri yok).
  - a11y + runtime integrity (kritik rotalar: `/`, `/vatandas`, `/osint`, `/sosyal-istihbarat`, `/ilce/bodrum`): critical axe ihlali yok; uncaught pageerror, `console.error` ve 5xx yok.
  - district: 13 ilçe adımının tamamı (başlık + breadcrumb + temiz render).
  - leaflet/topo: rota haritası Leaflet ile başlatıldı, zoom kontrolleri mevcut, TopoJSON isteği alındı (13 geometri), `data-mugla-district-layer-count="13"`.
  - route: Fethiye → Bodrum geçerli rota sonucu (`taxi-estimate-card`) verdi, `"Rota bulunamadı"` görünmedi.
  - transfer alternatifleri: Fethiye → Bodrum için `transfer-alternatives` / `transfer-alternative` testid'leri ve `Aktarma:` adım metni görünür.
  - mobile: 9 nav giriş noktası (8 public sekme + İlçeler), gated sekmeler gizli, yatay taşma yok.
- **Vitest** — `npm test`: 76 test dosyası, **665 test passed** (665/665).
- Yeni `src/test/transit-transfer-graph.test.ts` (8 test): `src/utils/transitTransferGraph.ts` otomatik transfer keşfi (Menteşe → Dalaman Havalimanı'nda Gökova Kavşağı aktarma noktası ve Fethiye'in gerisinde; Fethiye → Bodrum; doğrudan 0-transfer; fake lineCode yok).
- **Typecheck** — `npm run typecheck`: exit 0 (tsc app + node).
- **Lint** — `npm run lint`: exit 0 (eslint, uyarı yok).
- **Build** — `npm run build`: `✓ built in ~4.5s`.
- **Tam Playwright suite'i** (`npx playwright test`): 850 sn timeout ile tamamlanamadı (32 test, retry'larla >14 dk). Bileşen bazlı sonuçlar:
  - MM-05 spec'leri: 6 passed / 1 skipped (yukarıda).
  - Workflow Playwright adımı (`npx playwright test e2e/mm05`, CI eşleşik komut): 14 test, **12 passed, 2 skipped** (skip: `roles.spec.ts` — `MM05_TEST_*` ortam değişkenleri yok; her iki proje için).
  - Önceden var olan `e2e/live-smoke.spec.ts` bazı testleri yerel build üzerinde gerçekten başarısız (eskri beklemeler: "11 ana sekme" varsayımı guest'te 8 public sekme + İlçeler; `Diyagram`/`Muğla Protokol` gated olduğundan gizli; route plan testi eski toleranslı beklentiyi kullanıyor.

## 4. Bilinen kalanlar / gerçek hatalar

1. **Menteşe → "Muğla Merkez"**: `/ilce/mentese` ve `/ilce/menteşe` `getDistrictBySlug` tarafında `Muğla Merkez` ilçesine çözülür (mevcut veri modeli). Bu bilinen bir veri eşleşmesidir, rota testleri ayrı.
2. **Rol testleri local'de skip**: `MM05_TEST_*` ortam değişkenleri yoksa skip; gerçek kimliklerle çalışacaksa login akışı ve rol bazlı sekme görünürlüğü (citizen: gated sekmeler gizli; analyst/admin: tüm sekmeler + admin için yönetim linki) kontrol edilecek.
3. **Vercel Web Analytics gating**: `src/main.tsx` artık yalnızca Vercel host'larında (hostname `vercel.app` veya `*.vercel.app`) `inject()` çalıştırır (`src/lib/vercelAnalytics.ts` → `isVercelHostname`). Vercel dışı sunucularda (CI `vite preview`) `/_vercel/insights/script.js` isteği 404/HTML yanıt alıyordu; bu istek "Kritik sayfalarda uncaught pageerror, console error ve 5xx yok" testini bozuyordu. Gating düzeltmesi testlenmiştir (`src/test/vercel-analytics-gating.test.ts`).
4. **TopoJSON runtime yükleme**: `public/data/mugla-districts.topo.json` uygulama tarafından artık rota planlayıcı haritasına yükleniyor (`src/lib/muglaDistrictsTopo.ts`). Üretim scripti (`scripts/generate-mugla-topojson.ts`) aynen korunur; dosya değişmedi.
