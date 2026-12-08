# Muğla Monitor 2.5 — Aşama Kabul Listesi

> Her aşama bitirildiğinde bu liste kontrol edilir ve onaylanır. Tüm maddeler ✅ olmadan sonraki aşamaya geçilemez.

---

## AŞAMA 0 — Güvenli Başlangıç ve Mevcut Durum Doğrulaması

| # | Kabul Kriteri | Durum | Notlar |
|---|---------------|-------|--------|
| 0.1 | Depo, branch, commit, açık PR, CI durumu incelendi | ✅ | `feat/digest-dun-bugun-yarin` (6e1891a), PR #79 açık |
| 0.2 | PR #79 kontrol edildi; typecheck/lint PASS | ✅ | Build container SWC cache sorunu (kod değil) |
| 0.3 | Main branch doğrudan değiştirilmedi | ✅ | Feature branch üzerinde çalışılıyor |
| 0.4 | `feature/mm-2-5-foundation` branch'i oluşturuldu | ✅ | `feature/mm-2-5-foundation` (a15435c) |
| 0.5 | Mevcut test/build komutları kaydedildi | ✅ | `npm run typecheck`, `npm run lint`, `npm test`, `npm run build` |
| 0.6 | Başlangıç raporu `BASELINE.md` yazıldı | ✅ | Bu checklist'in bir parçası olarak |
| 0.7 | Roadmap dokümantasyonu (MASTER, STATE, DECISIONS, KNOWN_ISSUES, NEXT_PROMPT, CHANGELOG) oluşturuldu | ✅ | `docs/roadmap/` altında 7 dosya (RLS_AUDIT.md dahil) |

**Aşama 0 Onayı**: [x] Tüm maddeler ✅ — Phase 0 tamamlandı (2026-12-08)

---

## AŞAMA 1 — Kimlik Doğrulama, Roller ve Erişim Güvenliği

| # | Kabul Kriteri | Durum | Notlar |
|---|---------------|-------|--------|
| 1.1 | `useAuth.tsx` ve `AuthPage.tsx` incelendi, rol modeli kodlandı | ✅ | Guest/Citizen/Analyst/Admin |
| 1.2 | Eski `user` rolü → `citizen` mapping (migration + kod) | ✅ | Geriye dönük uyumluluk |
| 1.3 | Vatandaş kayıt/giriş akışı tamamlandı (email/şifre, Supabase Auth) | ✅ | AuthPage + useAuth |
| 1.4 | Kritik kamu duyuruları (acil uyarı, güvenlik) giriş yapmadan erişilebilir | ✅ | PublicLayout ile açık |
| 1.5 | Kurumsal rotalar (`/yonetim/*`) RoleGuard ile korundu (Analyst/Admin) | ✅ | Citizen erişememeli |
| 1.6 | RLS politikaları tablo bazında denetlendi ve güncellendi | ✅ | `RLS_AUDIT.md` — 25 tablo matrisi |
| 1.7 | Edge Function `verify_jwt` ayarları fonksiyon bazında düzeltildi | 🔄 | MM-03'te denetlendi, MM-04'te aksiyon |
| 1.8 | Rol yükseltme (client-side admin/analyst claim) engellendi | ✅ | Sunucu tarafı claim doğrulaması (`app_metadata.role`) |
| 1.9 | IDOR testleri eklendi (kendi verisi vs başkalarının verisi) | ⏳ | Planlanıyor |
| 1.10 | Typecheck, Lint, Test PASS | ✅ | MM-02/03 changes included |

**Aşama 1 Onayı**: [ ] Tüm maddeler ✅ olduğunda işaretle (MM-04 sonrası)

---

## AŞAMA 2 — Ortak Harita Motoru ve İki Kullanıcı Deneyimi

| # | Kabul Kriteri | Durum | Notlar |
|---|---------------|-------|--------|
| 2.1 | Ortak `CityMap` bileşeni oluşturuldu / mevcutlar birleştirildi | ⏳ | Leaflet/React Leaflet |
| 2.2 | Vatandaş (PublicLayout) ve Kurum (InstitutionalLayout) temaları haritaya bağlandı | ⏳ | Açık vs koyu tema |
| 2.3 | Katman kontrolü (MapLayerControl) — aç/kapa, opacity, sıralama | ⏳ | |
| 2.4 | Harita arama (MapSearch) — ilçe/mahalle/konum | ⏳ | |
| 2.5 | Lejant (MapLegend) — katman sembolleri, renkler | ⏳ | |
| 2.6 | Popup/Detail Sheet (MapFeaturePopup/Sheet) — tıklanan nesne detayı | ⏳ | |
| 2.7 | Yüklenme/hata/boş/eski veri durumları (MapLoadingState) ayrı gösteriliyor | ⏳ | |
| 2.8 | URL state ↔ Harita state senkronizasyonu (merkez, zoom, katmanlar, seçim) | ⏳ | Paylaşılabilir URL |
| 2.9 | Mobil ve masaüstü düzenleri test edildi (responsive, touch) | ⏳ | |
| 2.10 | Klavye erişilebilirliği (Tab, Enter, Escape) test edildi | ⏳ | |
| 2.11 | Typecheck, Lint, Test, Build PASS | ⏳ | |

**Aşama 2 Onayı**: [ ] Tüm maddeler ✅ olduğunda işaretle

---

## AŞAMA 3 — Coğrafi Veri Altyapısı

| # | Kabul Kriteri | Durum | Notlar |
|---|---------------|-------|--------|
| 3.1 | PostGIS durumu kontrol edildi (`SELECT postgis_version();`) | ⏳ | Etkinse migration, değilse GeoJSON |
| 3.2 | Muğla il, 13 ilçe sınırları resmi/lisanslı kaynaktan (CBS/TÜİK/Belediye) | ⏳ | GeoJSON doğrulandı |
| 3.3 | Mahalle sınırları resmi kaynaktan, lisans koşulları doğrulandı | ⏳ | |
| 3.4 | GeoJSON doğrulama (valid geometry, WGS84/EPSG:4326), sadeleştirme (simplify), sürümleme pipeline'ı | ⏳ | |
| 3.5 | İlçe/mahalle arama ve seçim bileşeni çalışıyor | ⏳ | |
| 3.6 | Mahalle GeoJSON lazy loading (viewport-based) + geometri sadeleştirme + cluster | ⏳ | Performans |
| 3.7 | Veri kaynağı, lisans, son güncellenme haritada görülebiliyor | ⏳ | MapLayerControl/Lejant |
| 3.7 | Spatial index (GiST) oluşturuldu (PostGIS etkinse) | ⏳ | |
| 3.8 | Typecheck, Lint, Test, Build PASS | ⏳ | |

**Aşama 3 Onayı**: [ ] Tüm maddeler ✅ olduğunda işaretle

---

## AŞAMA 4 — Trafik ve Ulaşım Katmanları

| # | Kabul Kriteri | Durum | Notlar |
|---|---------------|-------|--------|
| 4.1 | TomTom/mevcut trafik kaynağı entegrasyonu denetlendi | ⏳ | API key, kota, cache |
| 4.2 | Lisans, kota, maliyet, cache TTL şartları doğrulandı ve dokümante edildi | ⏳ | |
| 4.3 | Trafik yoğunluğu (TrafficDensityMap) ayrı katman | ⏳ | `status: live|cached|unavailable` |
| 4.4 | Toplu taşıma/ulaşım (otobüs, feribot, uçak) ayrı katman | ⏳ | MUTTAŞ, ADS-B, vb. |
| 4.4 | Veri yoksa `unavailable`/`cached` durumu açıkça UI'da gösteriliyor | ⏳ | Kullanıcıya şeffaflık |
| 4.5 | Harita katman kontrolünde trafik/ulaşım ayrı açılıp kapatılabiliyor | ⏳ | |
| 4.6 | Typecheck, Lint, Test, Build PASS | ⏳ | |

**Aşama 4 Onayı**: [ ] Tüm maddeler ✅ olduğunda işaretle

---

## AŞAMA 5 — Deprem, Yangın ve Çevre Katmanları

| # | Kabul Kriteri | Durum | Notlar |
|---|---------------|-------|--------|
| 5.1 | Deprem kaynağı (AFAD/Kandilli/USGS) ve olay kimlikleri doğrulandı | ⏳ | |
| 5.2 | Duplicate deprem kayıtları tekilleştirildi (event_id + origin_time + location) | ⏳ | |
| 5.3 | Yangın katmanında uydu hotspot (FIRMS) vs teyitli yangın (OGM/İtfaiye) ayrımı | ⏳ | "Olası" vs "Teyitli" rozetleri |
| 5.4 | Çevre verisinde ölçüm / tahmin / analiz ayrımı korundu (dataType) | ⏳ | |
| 5.5 | Her veri kartında: kaynak, zaman, doğruluk/veri durumu gösteriliyor | ⏳ | UI komponentinde |
| 5.6 | Deprem/yangın/çevre katmanları harita kontrolünde ayrı yönetilebiliyor | ⏳ | |
| 5.7 | Typecheck, Lint, Test, Build PASS | ⏳ | |

**Aşama 5 Onayı**: [ ] Tüm maddeler ✅ olduğunda işaretle

---

## AŞAMA 6 — Veri Kalitesi ve Kurumsal Analiz

| # | Kabul Kriteri | Durum | Notlar |
|---|---------------|-------|--------|
| 6.1 | `sourceId` standardı tüm veri sağlayıcılarında uygulandı | ⏳ | Benzersiz, kanonik ID |
| 6.2 | Veri güncelliği/stale eşikleri tanımlandı (ör. trafik 5dk, deprem 1dk, çevre 1saat) | ⏳ | |
| 6.3 | Veri kaynağı envanteri sayfası (`/yonetim/veri-kalitesi`) oluşturuldu | ⏳ | Tablo: sourceId, name, type, status, lastUpdate, license |
| 6.4 | Veri toplama hataları/gecikmeleri/boş sonuçlar loglanıyor (Supabase log/Edge Function log) | ⏳ | |
| 6.5 | Kurumsal kullanıcılara filtreleme (tarih, kaynak, ilçe, veri türü) ve karşılaştırma | ⏳ | |
| 6.6 | Live/Cached/Reference/Unavailable ayrımı arayüzde görünür (rozeler/renkler) | ⏳ | |
| 6.7 | Measurement/Forecast/Event/Analysis ayrımı korunuyor | ⏳ | |
| 6.8 | Typecheck, Lint, Test, Build PASS | ⏳ | |

**Aşama 6 Onayı**: [ ] Tüm maddeler ✅ olduğunda işaretle

---

## AŞAMA 7 — Üretim Hazırlığı

| # | Kabul Kriteri | Durum | Notlar |
|---|---------------|-------|--------|
| 7.1 | Birim testler (unit) kritik yollar için %80+ coverage | ⏳ | Vitest |
| 7.2 | Entegrasyon testleri (auth, harita katmanları, API) | ⏳ | |
| 7.3 | E2E testler (Playwright) — kritik kullanıcı yolculukları | ⏳ | Guest→Citizen→Harita→Katman |
| 7.4 | Mobil (375px), Tablet (768px), Masaüstü (1440px) ekran testleri | ⏳ | Chrome/Firefox/Safari |
| 7.5 | RLS ve Edge Function güvenlik testleri (yetkisiz erişim, IDOR, rol yükseltme) | ⏳ | |
| 7.6 | Erişilebilirlik testleri (WCAG 2.1 AA: kontrast, klavye, aria, focus) | ⏳ | |
| 7.7 | Performans testleri (LCP < 2.5s, TTI < 3.5s, harita ilk yükleme < 3s) | ⏳ | Lighthouse |
| 7.8 | Hata izleme (Sentry/LogRocket) ve yedekleme (Supabase PITR) kontrolleri | ⏳ | |
| 7.9 | Vercel Preview deployment kabul testi (stakeholder onayı) | ⏳ | |
| 7.10 | Production migration/destructive işlem onaysız çalıştırılmadı | ⏳ | |
| 7.11 | Belgeler güncel: veri kaynakları, lisanslar, bilinen sorunlar, işletim prosedürü | ⏳ | `docs/` |
| 7.12 | Yeni AI aracı `NEXT_AGENT_PROMPT.md` okuyup projeye güvenli devam edebiliyor | ⏳ | |

**Aşama 7 Onayı**: [ ] Tüm maddeler ✅ olduğunda işaretle

---

## Genel Proje Tamamlanma (Muğla Monitor 2.5 v1.0)

| # | Final Kabul Kriteri | Durum |
|---|---------------------|-------|
| F-1 | Vatandaş ve kurum deneyimleri aynı güvenli backend üzerinde çalışıyor | ⏳ |
| F-2 | Vatandaş hesabı ve rol tabanlı kurumsal erişim doğru çalışıyor | ⏳ |
| F-3 | Açık kamusal ve kritik uyarı içerikleri giriş gerektirmeden erişilebilir | ⏳ |
| F-4 | İl, ilçe, mahalle sınırları gerçek ve doğrulanmış veriyle gösteriliyor | ⏳ |
| F-5 | Trafik/ulaşım, deprem, yangın, çevre katmanları kaynak/zaman bilgisiyle sunuluyor | ⏳ |
| F-6 | Live/cached/reference/unavailable ayrımı arayüzde görünür | ⏳ |
| F-7 | Ölçüm/tahmin/olay/analiz ayrımı korunuyor | ⏳ |
| F-8 | Harita URL durumu paylaşılabiliyor (merkez, zoom, katman, seçim) | ⏳ |
| F-9 | Mobil ve masaüstü arayüzleri test edilmiş | ⏳ |
| F-10 | RLS ve Edge Function yetkilendirme testleri tamamlanmış | ⏳ |
| F-11 | Unit, integration, E2E testleri kabul seviyesinde | ⏳ |
| F-11 | Build ve Vercel Preview/Production kontrolleri başarılı | ⏳ |
| F-12 | Belgeler, veri kaynakları, lisanslar, bilinen sorunlar, işletim prosedürü güncel | ⏳ |
| F-13 | Yeni AI aracı `NEXT_AGENT_PROMPT.md` ile güvenli devam edebiliyor | ⏳ |

---

## Onay Süreci

Her aşama için:
1. Geliştirici/AI: Kod tamamlandı, testler PASS, dokümantasyon güncellendi
2. Kod incelemesi (self-review veya peer): `git diff`, güvenlik, performans, tip güvenliği
3. Kabul listesi kontrolü: Yukarıdaki maddeler ✅
3. `PROJECT_STATE.md`, `NEXT_AGENT_PROMPT.md`, `CHANGELOG_AI.md` güncellendi
4. Commit mesajı: `feat/fix: <aşama> - <özet> — Closes MM-xx`
5. PR açılır, CI yeşil, merge edilir
6. Vercel Preview doğrulanır
7. Sonraki aşamaya geçilir

---

**Son Güncelleme**: 2026-12-08 — MM-03 tamamlandı, Aşama 1 kısmen onaylandı (MM-04 bekliyor)