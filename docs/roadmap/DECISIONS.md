# Muğla Monitor 2.5 — Mimari Karar Kayıtları

> Bu belge proje boyunca alınan önemli mimari, teknik ve ürün kararlarını kaydeder. Her karar: ne, neden, kim, ne zaman ve alternatifler içerir.

---

## Karar Listesi

### DEC-001: Harita Kütüphanesi — Leaflet/React Leaflet Korunacak
- **Tarih**: 2026-12-08
- **Karar**: Mevcut Leaflet/React Leaflet altyapısı korunacak; somut teknik gerekçe olmadan Mapbox/MapLibre'ye geçiş yapılmayacak.
- **Gerekçe**: Mevcut kod tabanı Leaflet üzerinde kurulmuş; ek lisans maliyeti (Mapbox) ve migration riski yok. Leaflet ücretsiz, açık kaynak ve yeterli.
- **Alternatifler**: Mapbox GL JS (lisans maliyeti), MapLibre GL (migration eforu), OpenLayers (farklı API).
- **Etki**: Harita bileşenleri (CityMap, MapContainer, layers) Leaflet API'siyle geliştirilecek.

---

### DEC-002: Harita Deneyimi — Dual (Vatandaş/Kurum)
- **Tarih**: 2026-12-08
- **Karar**: Aynı harita motoru (Leaflet) üzerine iki farklı tema ve arayüz: Vatandaş = sade/açık, Kurum = koyu/ileri GIS.
- **Gerekçe**: Tek backend/veri modeli ile iki kullanıcı grubuna hitap. Kod tekrarı önlenir, tutarlılık sağlanır.
- **Alternatifler**: Tamamen ayrı harita bileşenleri (bakım maliyeti yüksek), tek tema (kullanıcı deneyimi zayıf).
- **Etki**: `PublicLayout` vs `InstitutionalLayout`, tema değişkenleri, katman görünürlük kontrolleri.

---

### DEC-003: Vatandaş Erişimi — Hesaplı Kullanım (Kişiselleştirme İçin)
- **Tarih**: 2026-12-08
- **Karar**: Vatandaş kişiselleştirilmiş özellikler (kaydedilen yerler, bildirimler, ayarlar) için kayıt/giriş zorunlu. Kritik uyarılar ve temel kamusal bilgi giriş duvarı olmadan erişilebilir.
- **Gerekçe**: Gizlilik/KVKK uyumu, bildirim hedefleme, kullanıcı deneyimi kişiselleştirme. Acil durumda erişim engellenmemeli.
- **Alternatifler**: Her şey girişli (acil erişim engellenir), her şey açık (kişiselleştirme/kullanıcı verisi yok).
- **Etki**: Guest/Citizen rol ayrımı, Public route'lar açık, Protected route'lar citizen+, Institutional route'lar analyst/admin.

---

### DEC-004: Rol Modeli — Guest, Citizen, Analyst, Admin
- **Tarih**: 2026-12-08
- **Karar**: 4 rol: `guest` (girişsiz), `citizen` (vatandaş), `analyst` (kurum analisti), `admin` (sistem yöneticisi). Eski `user` rolü `citizen` ile eşleştirilecek (geriye dönük uyumluluk).
- **Gerekçe**: Net yetki hiyerarşisi, RLS/Edge Function yetkilendirmesi için sunucu tarafı kontrol. İstemci tarafında rol yükseltme engellenmeli.
- **Alternatifler**: Sadece user/admin (ince detay yok), RBAC yerine ABAC (karmaşıklık).
- **Etki**: `useAuth`, `AuthPage`, `RoleGuard`, `ProtectedRoute`, RLS policies, Edge Function JWT kontrolleri.

---

### DEC-005: Dynamic Import Path — Relative Paths (PR #79)
- **Tarih**: 2026-12-08
- **Karar**: Vite dynamic import'larda `@/` alias çözümlemesi çalışmadığı için relative paths (`../../components/...`) kullanılacak.
- **Gerekçe**: Vite/Rollup template literal içinde `@/` alias'ını statik analiz edip rewrite edemiyor. Relative path derleme zamanında çözülüyor.
- **Alternatifler**: Vite plugin ile alias rewrite (bakım maliyeti), statik import'lar (code splitting kaybı), `import.meta.resolve` (destek sınırlı).
- **Etki**: `src/pages/dashboard/tabContent.tsx` (24 çağrı), `src/pages/Index.tsx` (4 çağrı) güncellendi.

---

### DEC-006: Veri Durumu Standartizasyonu — 4 Durum + 4 Tür
- **Tarih**: 2026-12-08 (planlandı, Aşama 6'da uygulanacak)
- **Karar**: Her veri katmanı/öğesi için: `status: live | cached | reference | unavailable`, `dataType: measurement | forecast | event | analysis`.
- **Gerekçe**: "Ücretsiz kaynak" ≠ "Doğrulanmış kaynak". Kullanıcıya veri kaynağı, güncellik, doğruluk şeffaflığı sağlanmalı.
- **Alternatifler**: Tek status alanı (yetersiz), boolean `isLive` (detay yok).
- **Etki**: Tüm veri sağlayıcıları, Edge Functions, arayüz bileşenleri (MapLayerControl, veri kartları).

---

### DEC-007: Coğrafi Veri — Gerçek Resmî GeoJSON / PostGIS
- **Tarih**: 2026-12-08 (planlandı, Aşama 3'te uygulanacak)
- **Karar**: İl/ilçe/mahalle sınırları sahte/yaklaşık çizimlerle değil; lisanslı/resmî kaynaklı (CBS, TÜİK, belediye) GeoJSON veya PostGIS ile gösterilecek.
- **Gerekçe**: Hukuki/siyasi risk, kullanıcı güveni, analiz doğruluğu. Sahte sınırlar "gerçek veri" gibi sunulamaz.
- **Alternatifler**: Özgür harita verileri (OSM admin boundaries - lisans kontrolü gerekli), manuel digitize (hata riski).
- **Etki**: `src/data/geo/`, `useMapLayers`, MapStore, lazy loading stratejisi.

---

### DEC-008: Mahalle Sınırları — Lazy Loading + Sadeleştirme
- **Tarih**: 2026-12-08 (planlandı, Aşama 3/9'da uygulanacak)
- **Karar**: Büyük mahalle GeoJSON dosyaları tek seferde yüklenmeyecek; viewport/ağaç yapısına göre lazy load, geometri sadeleştirme (simplify), nokta kümelendirme (cluster) uygulanacak.
- **Gerekçe**: Performans, bant genişliği, mobil cihaz belleği. 13 ilçe × ~100 mahalle = binlerce polygon.
- **Alternatifler**: Tümünü yükle (performans sorunu), sadece ilçe göster (detay kaybı), vektör tile (ek altyapı).
- **Etki**: MapLayerControl, CityMap, useMapLayers, GeoJSON parsing pipeline.

---

### DEC-009: Güvenlik — verify_jwt=false Fonksiyonlar Tek Tek Denetlenecek
- **Tarih**: 2026-12-08
- **Karar**: Supabase config'te `verify_jwt=false` olan Edge Functions hepsini körlemesine kapatmak/açmak yerine; her fonksiyonun kamusal mı, kullanıcıya özel mi, kurum içi mi olduğu belirlenip uygun JWT/rol/servis sırrı kontrolleri eklenecek.
- **Gerekçe**: Bazı fonksiyonlar gerçekten kamusal (ör. trafik yoğunluğu), bazısı hassas (vatandaş bildirimi). Hepsini aynı yapmak ya güvenlik açığı ya da işlevsizlik yaratır.
- **Alternatifler**: Hepsini `verify_jwt=true` yap (kamusal fonksiyonlar kırılır), hepsini `false` bırak (güvenlik açığı).
- **Etki**: `supabase/config.toml`, Edge Function kodları, RLS policies.

---

### DEC-010: Deprem Olayları — Kaynaklar Arası Tekilleştirme
- **Tarih**: 2026-12-08 (planlandı, Aşama 5'te uygulanacak)
- **Karar**: AFAD, Kandilli, USGS gibi farklı kaynaklardan gelen deprem olayları `event_id`/`origin_time`/`location` bazında tekilleştirilecek (duplicate engelleme).
- **Gerekçe**: Aynı deprem birden fazla kaynakta görünüyor; kullanıcıya tek olay gibi sunulmalı, kaynak listesi alt bilgi olarak verilmeli.
- **Alternatifler**: Tüm kaynakları ayrı göster (karmaşa), sadece bir kaynağı kullan (eksik veri riski).
- **Etki**: `spike-scan`, `earthquake` Edge Functions, veri deduplikasyon pipeline'ı.

---

### DEC-011: Yangın Verisi — Uydu Hotspot ≠ Teyitli Yangın
- **Tarih**: 2026-12-08 (planlandı, Aşama 5'te uygulanacak)
- **Karar**: Uydu sıcak nokta (hotspot/FIRMS) verisi "olası yangın" olarak etiketlenmeli; resmi itfaiye/ororman müdürlüğü onayı olanlar "teyitli yangın" olarak ayrılmalı.
- **Gerekçe**: Yanlış alarm riski, kamuya yolan yanlış bilgi. Hotspot ısısı, endüstriyel ısı kaynağı, kontrol atesleri de olabilir.
- **Alternatifler**: Hepsini "yangın" göster (yanlış bilgi), hotspot kullanma (erken uyarı kaybı).
- **Etki**: Yangın katmanı, veri kartı, kaynak/doğruluk göstergesi.

---

### DEC-012: Test Stratejisi — Mock Veri Gerçek Veri Gibi Sunulmayacak
- **Tarih**: 2026-12-08
- **Karar**: Testlerde mock/demo veri gerçek veri gibi sunulmayacak; test verileri açıkça `isTest: true` veya `source: "test"` ile işaretlenecek. Production kodunda test verisi kullanılmayacak.
- **Gerekçe**: Geçmişte mock verinin production'a sızıp yanlış bilgi oluşturduğu olaylar yaşandı.
- **Alternatifler**: Mock veriyi production'da da kullan (riskli), testleri azalt (kalite düşer).
- **Etki**: Tüm test dosyaları, mock data factory'ler, CI pipeline.

---

### DEC-013: RLS ve Edge Function Güvenlik — Least Privilege Prensibi
- **Tarih**: 2026-12-08 (MM-03 denetimi sonrası)
- **Karar**: Tüm tablolarda RLS enabled, anon yazma erişimi yok, service role tam yetki. Rol bazlı yazma `app_metadata.role` üzerinden (sunucu tarafı, değiştirilemez). Kullanıcıya özel tablolarda sahiplik kontrolü (`auth.uid() = user_id`). View'larda `security_invoker = true`.
- **Gerekçe**: KVKK uyumu, veri sızıntısı önleme, yetki hiyerarşisi netliği. Migration `20261116000001_security_rls_and_functions_hardening.sql` bu prensibi uygular.
- **Alternatifler**: Daha gevşek policy'ler (riskli), tablo bazında custom function'lar (bakım zor).
- **Etki**: `supabase/migrations/20261116000001_security_rls_and_functions_hardening.sql`, `supabase/functions/_shared/auth.ts`, `supabase/config.toml`, RLS policies.

---

### DEC-014: Edge Function Yetkilendirme — Dual Auth (Internal + User)
- **Tarih**: 2026-12-08 (MM-03 denetimi sonrası)
- **Karar**: Edge Functions `authorizeRequest()` ile hem iç servis (cron/worker: `x-internal-secret` / `service_role_key`) hem kullanıcı JWT'sini (`app_metadata.role` bazlı) kabul eder. Anon key kesinlikle reddedilir. `verify_jwt` Gateway seviyesinde fonksiyon bazında ayarlanır.
- **Gerekçe**: Cron job'ları JWT'siz çalışmalı (internal secret), kullanıcı uç noktaları JWT zorunlu. Karışık uç noktalar (ai-summary) her iki modu da destekler.
- **Alternatifler**: Sadece JWT (cron kırılır), sadece internal secret (kullanıcı erişemez), hepsi public (güvenlik açığı).
- **Etki**: `supabase/functions/_shared/auth.ts`, tüm Edge Function `serve()` handler'ları, `supabase/config.toml`, pg_cron job headers.

---

## Karar Ekleme Şablonu

Yeni karar eklenirken şu format kullanılmalıdır:

```
### DEC-XXX: [Kısa Başlık]
- **Tarih**: YYYY-MM-DD
- **Karar**: [Ne kararı alındı]
- **Gerekçe**: [Neden]
- **Alternatifler**: [Değerlendirilen diğer seçenekler]
- **Etki**: [Etkilenen dosyalar, bileşenler, süreçler]
```