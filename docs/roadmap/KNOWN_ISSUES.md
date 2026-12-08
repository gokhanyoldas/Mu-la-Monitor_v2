# Muğla Monitor 2.5 — Bilinen Hatalar ve Riskler

> Bu belge bilinen hataları, teknik borçları, güvenlik risklerini ve çözüm planlarını içerir. Her oturum sonunda güncellenmelidir.

---

## Kritik (Production Etkileyen)

### ISSUE-001: Dynamic Import @/ Alias Runtime Hatası
- **Durum**: 🔄 Fix edildi (PR #79), production doğrulaması bekliyor
- **Etki**: `muglamonitor.vercel.app/?tab=sosyal` ve diğer lazy-loaded paneller "Failed to resolve module specifier" hatası veriyor
- **Kök Neden**: Vite/Rollup dynamic import içinde template literal (`${SECTIONS}/...`) kullanıldığında `@/` alias'ını rewrite edemiyor
- **Fix**: Relative paths (`../../components/dashboard/sections/...`) kullanıldı
- **Doğrulama**: Vercel Preview deployment ile test edilmeli
- **İlgili**: PR #79, `src/pages/dashboard/tabContent.tsx`, `src/pages/Index.tsx`

---

## Yüksek (Güvenlik/Veri Doğruluğu)

### ISSUE-002: verify_jwt=false Edge Functions Güvenlik Denetimi Eksik
- **Durum**: ⏳ Aşama 1/4'te ele alınacak
- **Etki**: Bazı Edge Functions JWT doğrulaması olmadan çalışıyor; kamusal/hassas ayrımı net değil
- **Risk**: Yetkisiz veri erişimi, API kötüye kullanımı
- **Plan**: Her fonksiyon tek tek incelenecek; kamusal olanlar `verify_jwt=false` kalabilir (rate limit ile), hassas olanlar `verify_jwt=true` + rol kontrolü

### ISSUE-003: RLS Politıkları Tablo Bazında Doğrulanmamış
- **Durum**: ⏳ Aşama 1/4'te ele alınacak
- **Etki**: `live_data_cache` gibi tablolar herkese açık okunabilir; profil, konum, vatandaş bildirimi verileri yanlışlıkla public olabilir
- **Risk**: KVKK ihlali, kullanıcı verisi sızıntısı
- **Plan**: Her tablo için RLS policy denetimi; `authenticated` vs `anon` rolleri, `citizen`/`analyst`/`admin` claim'leri

### ISSUE-004: Veri Durumu/Türü Standardizasyonu Yok
- **Durum**: ⏳ Aşama 6'da ele alınacak
- **Etki**: Arayüzde "canlı veri" yazan yerler aslında cached/reference olabiliyor; ölçüm/tahmin ayrımı yok
- **Risk**: Kullanıcı yanlış bilgiyle karar verebilir
- **Plan**: `status: live|cached|reference|unavailable`, `dataType: measurement|forecast|event|analysis` alanları eklenecek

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
- **Durum**: ⏳ Aşama 1/2/3'te ele alınacak
- **Etki**: `useAuth.tsx` içinde `guest` varsayılanı var ama vatandaş deneyimi için `citizen` rolü ve protected route'lar net ayrılmamış
- **Plan**: `guest` = sadece açık içerik, `citizen` = kişiselleştirme + vatandaş bildirimi, `analyst/admin` = kurumsal

### ISSUE-009: Trafik Verisi TomTom Lisans/Kota Kontrolü Eksik
- **Durum**: ⏳ Aşama 4'te ele alınacak
- **Etki**: TomTom API kota aşımı, cache stratejisi belirsiz, lisans koşulları doğrulanmamış
- **Plan**: TomTom Developer Portal'da kota/kullanım kontrolü, cache TTL, fallback stratejisi (cached/unavailable gösterimi)

### ISSUE-010: Deprem Verisi Duplicate Kayıtlar
- **Durum**: ⏳ Aşama 5'te ele alınacak
- **Etki**: AFAD, Kandilli, USGS aynı depremi farklı ID'lerle gönderiyor; haritada birden fazla pin çıkıyor
- **Plan**: `event_id` + `origin_time` + `location` (0.01° tolerans) bazında deduplikasyon; kaynak listesi merge

### ISSUE-011: Yangın Verisi Uydu Hotspot / Teyitli Ayrımı Yok
- **Durum**: ⏳ Aşama 5'te ele alınacak
- **Etki**: FIRMS hotspot verisi "yangın" gibi gösteriliyor; kontrol atesleri, endüstri ısıtıcıları yanlış alarm yaratıyor
- **Plan**: `source: "satellite_hotspot"` vs `source: "official_fire_report"` ayrımı; UI'da "Olası" / "Teyitli" rozetleri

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
- **Durum**: ⏳ Aşama 1/3'te ele alınacak
- **Etki**: `useAuth.tsx`, veritabanı enum'larında eski `user` rolü referansları var; `citizen` ile eşleştirme tamamlanmamış
- **Plan**: Migration ile `user` → `citizen` mapping, kod tarafında `user` referansları `citizen` olarak güncellenecek

### ISSUE-015: Veri Kalitesi Dashboard Eksik
- **Durum**: ⏳ Aşama 6/13'te ele alınacak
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