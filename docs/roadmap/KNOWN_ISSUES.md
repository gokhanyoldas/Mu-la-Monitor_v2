# Muğla Monitor 2.5 — Bilinen Hatalar ve Riskler

> Bu belge bilinen hataları, teknik borçları, güvenlik risklerini ve çözüm planlarını içerir. Her oturum sonunda güncellenmelidir.

---

## Kritik (Production Etkileyen)

### ISSUE-001: Dynamic Import @/ Alias Runtime Hatası
- **Durum**: ✅ Çözüldü (PR #79), production doğrulandı
- **Etki**: `muglamonitor.vercel.app/?tab=sosyal` ve diğer lazy-loaded paneller "Failed to resolve module specifier" hatası veriyordu
- **Kök Neden**: Vite/Rollup dynamic import içinde template literal (`${SECTIONS}/...`) kullanıldığında `@/` alias'ını rewrite edemiyor
- **Fix**: Relative paths (`../../components/dashboard/sections/...`) kullanıldı
- **Doğrulama**: Vercel production deployment (ec3b4d1) ile test edildi — çalışıyor
- **İlgili**: PR #79, `src/pages/dashboard/tabContent.tsx`, `src/pages/Index.tsx`

---

## Yüksek (Güvenlik/Veri Doğruluğu)

### ISSUE-002: verify_jwt=false Edge Functions Güvenlik Denetimi Eksik
- **Durum**: 🔄 MM-03'te denetlendi, MM-04'te aksiyon planı uygulanacak
- **Etki**: Bazı Edge Functions JWT doğrulaması olmadan çalışıyor; kamusal/hassas ayrımı net değil
- **Risk**: Yetkisiz veri erişimi, API kötüye kullanımı
- **Plan**: Her fonksiyon tek tek incelendi (RLS_AUDIT.md). 3 kategori belirlendi:
  1. **Gerçekten Public** (3 fonksiyon): `verify_jwt=false` doğru
  2. **İç Servis / Cron** (14 fonksiyon): `verify_jwt=false` doğru (internal secret ile korumalı)
  3. **Kullanıcı/Karışık** (5 fonksiyon): `verify_jwt=true` olanlar korumalı, `ai-summary`/`dispatch-digest` mixed mode korumalı
- **Aksiyon**: MM-04'te `mock-data-injector` production'dan kaldırılacak, secret rotation planı yapılacak

### ISSUE-003: RLS Politıkları Tablo Bazında Doğrulanmamış
- **Durum**: ✅ MM-03'te denetlendi — Tüm tablolar RLS enabled, anon yazma yok, least privilege uygulanmış
- **Etki**: `live_data_cache` gibi tablolar herkese açık okunabilir; profil, konum, vatandaş bildirimi verileri yanlışlıkla public olabilir
- **Risk**: KVKK ihlali, kullanıcı verisi sızıntısı
- **Sonuç**: RLS_AUDIT.md'de 25 tablo matrisi belgelendi. Tüm tablolar güvenli. `district_pulse` view `security_invoker=true`.

### ISSUE-004: Veri Durumu/Türü Standardizasyonu Yok
- **Durum**: ⏳ Aşama 6'da ele alınacak
- **Etki**: Arayüzde "canlı veri" yazan yerler aslında cached/reference olabiliyor; ölçüm/tahmin ayrımı yok
- **Risk**: Kullanıcı yanlış bilgiyle karar verebilir
- **Plan**: `status: live|cached|reference|unavailable`, `dataType: measurement|forecast|event|analysis` alanları eklenecek (DEC-006)

### ISSUE-005: PostGIS Etkinliği Doğrulanmamış
- **Durum**: ⏳ Aşama 3'te ele alınacak
- **Etki**: Spatial query, GiST index, geometry/geography alanları kullanılamıyor
- **Risk**: Coğrafi veri performansı ve doğruluğu düşük
- **Plan**: `SELECT postgis_version();` ile kontrol; etkinse migration, değilse GeoJSON dosya tabanlı geçiş

---

## Orta (Performans/Kullanım Deneyimi)

### ISSUE-006: Mahalle GeoJSON Dosyaları Lazy Loading Yok
- **Durum**: ⏳ Aşama 3/9'da ele alınacak
- **Etki**: Tüm mahalle sınırları tek seferde yükleniyor; harita ilk yüklemesi yavaş, bellek tüketimi yüksek
- **Plan**: Viewport-based lazy loading, TopoJSON/GeoJSON simplify (tolerance), cluster için Supercluster

### ISSUE-007: URL State ile Harita State Senkronizasyonu Eksik
- **Durum**: ⏳ Aşama 2/11'de ele alınacak
- **Etki**: Harita merkezi, zoom, aktif katmanlar, seçili ilçe/mahalle URL'de taşınmıyor; paylaşım/kaydetme yok
- **Plan**: `useMapViewport` hook, `useMonitorUrlState` genişletmesi, hash veya query param bazlı state

### ISSUE-008: Guest/Citizen Rol Ayırımı Auth Akışında Net Değil
- **Durum**: ✅ MM-02'de çözüldü — `useAuth.tsx` Guest/Citizen/Analyst/Admin, RouteGuards ile route bazlı koruma
- **Etki**: `guest` = sadece açık içerik, `citizen` = kişiselleştirme + vatandaş bildirimi, `analyst/admin` = kurumsal

### ISSUE-009: Trafik Verisi TomTom Lisans/Kota Kontrolü Eksik
- **Durum**: ⏳ Aşama 4'te ele alınacak
- **Etki**: TomTom API kota aşımı, cache stratejisi belirsiz, lisans koşulları doğrulanmamış
- **Plan**: TomTom Developer Portal'da kota/kullanım kontrolü, cache TTL, fallback stratejisi (cached/unavailable gösterimi)

### ISSUE-010: Deprem Verisi Duplicate Kayıtlar
- **Durum**: ⏳ Aşama 5'te ele alınacak
- **Etki**: AFAD, Kandilli, USGS aynı depremi farklı ID'lerle gönderiyor; haritada birden fazla pin çıkıyor
- **Plan**: `event_id` + `origin_time` + `location` (0.01° tolerans) bazında deduplikasyon; kaynak listesi merge (DEC-010)

### ISSUE-011: Yangın Verisi Uydu Hotspot / Teyitli Ayrımı Yok
- **Durum**: ⏳ Aşama 5'te ele alınacak
- **Etki**: FIRMS hotspot verisi "yangın" gibi gösteriliyor; kontrol atesleri, endüstri ısıtıcıları yanlış alarm yaratıyor
- **Plan**: `source: "satellite_hotspot"` vs `source: "official_fire_report"` ayrımı; UI'da "Olası" / "Teyitli" rozetleri (DEC-011)

### ISSUE-012: Container Ortamında SWC Native Binding Cache Hatası
- **Durum**: ⚠️ Ortam sorunu (kod değil)
- **Etki**: `npm run build` container'da çalışmıyor; Vercel'de sorun yok
- **Workaround**: Yerel build yerine Vercel Preview kullanılmalı
- **Not**: Bu proje kodu ile ilgili bir hata DEĞİL; sadece konteyner izin/iptal sorunu

---

## Düşük (Kod Kalitesi/Teknik Borç)

### ISSUE-013: Test Dosyalarında @/ Import Kullanımı
- **Durum**: ⏳ Temizlik sırasında ele alınacak
- **Etki**: Test dosyalarında dynamic import `@/` alias kullanıyor; Vite test ortamında çalışıyor ama production build prensibiyle tutarsız
- **Plan**: Testlerde relative path veya path alias config ile çözüm

### ISSUE-014: Eski `user` Rolü Kalan Referanslar
- **Durum**: ✅ MM-02'de çözüldü — `useAuth.tsx` `user` → `citizen` mapping, AuthContext güncellendi
- **Etki**: `useAuth.tsx`, veritabanı enum'larında eski `user` rolü referansları vardı; `citizen` ile eşleştirme tamamlandı

### ISSUE-015: Veri Kalitesi Dashboard Eksik
- **Durum**: ⏳ Aşama 6/13'te ele alınacak (MM-02'de AdminDashboard/DataQualityPage iskeleti oluşturuldu)
- **Etki**: Veri kaynakları, son güncellenme, hata oranları, stale eşikleri görselleştirilmiyor
- **Plan**: `/yonetim/veri-kalitesi` sayfası, sourceId envanteri, health check endpoint'leri

---

## Çözümlenmiş (Geçmiş)

### FIXED-001: RSS/Atom Parsing feedsmith v3.x Upgrade
- **Tarih**: 2026-12-08 (commit 4462400, 4d921bd, 4140ddb)
- **Sorun**: Regex-based XML parsing kırılgan, malformed XML crash yapıyordu
- **Çözüm**: `feedsmith@^3.1.0` ile RFC-compliant parsing; RSS 2.0, Atom 1.0, JSON Feed desteği

### FIXED-002: xmldom Critical Vulnerability
- **Tarih**: 2026-12-08 (commit 3e64197)
- **Sorun**: `xmldom@0.6.0` critical CVE, unmaintained
- **Çözüm**: `xmldom` dependency'si tamamen kaldırıldı; pure JS `isXmlWellFormed()` kullanıldı

### FIXED-003: Quality Gate ve Editorial Constitution
- **Tarih**: 2026-12-08 (PR #77/78)
- **Sorun**: Boş/az veri digest'ler gitmesi, telemetri sızıntısı
- **Çözüm**: `taste.md` anayasası, ≥2 verified items quality gate, fallback chain, yasaklı pattern'ler

### FIXED-004: Dynamic Import @/ Alias Runtime Hatası
- **Tarih**: 2026-12-08 (PR #79, commit ec3b4d1)
- **Sorun**: Vite dynamic import template literal içinde `@/` alias rewrite edemiyor
- **Çözüm**: Relative paths (`../../components/...`) kullanıldı; production doğrulandı

### FIXED-005: Auth/Route Mimarisi (MM-02)
- **Tarih**: 2026-12-08 (commit b0b8e05)
- **Sorun**: Guest/Citizen/Analyst/Admin rol modeli, route guard'ları, citizen/admin sayfaları eksik
- **Çözüm**: `useAuth.tsx`, `RouteGuards.tsx`, `App.tsx` yeniden yapılandırıldı; citizen/admin sayfaları oluşturuldu

### FIXED-006: RLS ve Edge Function Güvenlik Denetimi (MM-03)
- **Tarih**: 2026-12-08 (branch feature/mm-2-5-rls-security)
- **Sorun**: Tablo bazlı RLS, Edge Function `verify_jwt`, JWT/rol/secret kontrolleri denetlenmemiş
- **Çözüm**: `RLS_AUDIT.md` oluşturuldu — 25 tablo matrisi, 22 Edge Function kategorize edildi, least privilege doğrulandı

---

## Issue Ekleme Şablonu

```
### ISSUE-XXX: [Kısa Başlık]
- **Durum**: 🔄/⏳/✅/⚠️
- **Etki**: [Ne etkileniyor]
- **Kök Neden**: [Neden kaynaklı]
- **Risk**: [Ne riskler var]
- **Plan**: [Nasıl çözülecek / hangi aşamada]
- **İlgili**: [Dosyalar, PR, commit]
```