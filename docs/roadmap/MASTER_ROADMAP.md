# Muğla Monitor 2.5 — Master Roadmap

> Bu belge projenin stratejik yol haritasını, aşamaları, kabul kriterlerini ve iş listelerini içerir. Her oturum sonunda güncellenmelidir.

---

## Ürün Vizyonu

Muğla Monitor 2.5, hem vatandaşlara hem de kamu kurumlarına hizmet veren, güvenli, gerçek veriye dayalı, mobil uyumlu ve sürdürülebilir bir şehir izleme platformudur.

- **Vatandaş deneyimi**: Sade, açık temalı, mobil öncelikli arayüz
- **Kurum deneyimi**: Koyu temalı, gelişmiş GIS ve analiz arayüzü
- **Ortak altyapı**: Tek backend, ortak veri modeli, ortak harita motoru (Leaflet/React Leaflet)

---

## Aşamalar ve Kabul Ölçütleri

### AŞAMA 0 — Güvenli başlangıç ve mevcut durum doğrulaması ✅ **TAMAMLANDI**
- [x] Depo, branch, commit, açık PR ve son deployment durumu incelendi
- [x] PR #79 kontrol edildi; typecheck/lint başarılı, build ortam sorunu nedeniyle doğrulanamadı
- [x] Main branch doğrudan değiştirilmedi
- [x] `feature/mm-2-5-foundation` branch'i oluşturuldu
- [x] Mevcut test/build komutları kaydedildi
- [x] Başlangıç raporu `docs/roadmap/BASELINE.md` yazıldı

**Tamamlanma ölçütü**: Mevcut sistemin build/test durumu biliniyor, açık hatalar listelenmiş, güvenli feature branch üzerinde çalışılıyor.

---

### AŞAMA 1 — Kimlik doğrulama, roller ve erişim güvenliği ✅ **DEVAM EDİYOR**
- [x] useAuth ve AuthPage akışı incelendi
- [x] Guest, citizen, analyst, admin rol geçişleri tanımlandı
- [x] Eski user rolü için geriye dönük uyumluluk sağlandı
- [x] Vatandaş kayıt/giriş akışı tamamlandı
- [x] Kritik kamu duyuruları açık bırakıldı
- [x] Kurumsal rotalar role guard ile korundu
- [ ] RLS ve Edge Function kontrolleri tablo/fonksiyon bazında denetlendi
- [ ] Rol yükseltme ve IDOR testleri eklenecek

**Tamamlanma ölçütü**: Vatandaş kendi verisine erişebiliyor, başkalarının verisine erişemiyor, citizen kurumsal ekranlara erişemiyor, guest yalnızca açık içerik görüyor, admin/analyst rolü istemci tarafından yükseltilemiyor.

---

### AŞAMA 2 — Ortak harita motoru ve iki kullanıcı deneyimi
- [ ] Ortak CityMap bileşeni oluşturulacak/mevcutlar birleştirilecek
- [ ] Vatandaş ve kurum temaları aynı harita motoruna bağlanacak
- [ ] Katman kontrolü, arama, lejant, popup/detail sheet, yüklenme/hata durumları eklenecek
- [ ] URL state ile harita state senkronizasyonu kurulacak
- [ ] Mobil ve masaüstü düzenleri tamamlanacak

**Tamamlanma ölçütü**: Aynı veri katmanları iki arayüzde çalışıyor, görsel dil rolüne göre değişiyor, harita URL'si paylaşılınca görünüm geri yükleniyor, klavye/mobil testler geçiyor.

---

### AŞAMA 3 — Coğrafi veri altyapısı
- [ ] PostGIS durumu kontrol edilecek
- [ ] Muğla il, 13 ilçe, mahalle sınırları için lisanslı/resmî kaynaklar doğrulanacak
- [ ] GeoJSON doğrulama, sadeleştirme, sürümleme iş akışı kurulacak
- [ ] İlçe/mahalle arama ve seçimi eklenecek
- [ ] Gerekliyse PostGIS tabloları ve spatial index'ler oluşturulacak

**Tamamlanma ölçütü**: Gerçek ve kaynağı belgelenmiş sınırlar haritada doğru gösteriliyor, ilçe/mahalle seçimi hızlı, veri kaynağı/güncellik bilgisi görülebiliyor.

---

### AŞAMA 4 — Trafik ve ulaşım katmanları
- [ ] TomTom/mevcut kaynak entegrasyonları denetlenecek
- [ ] Lisans, kota, maliyet, cache şartları doğrulanacak
- [ ] Trafik yoğunluğu ve toplu taşıma ayrı katmanlarda sunulacak
- [ ] Veri yoksa unavailable/cached durumu açıkça gösterilecek

---

### AŞAMA 5 — Deprem, yangın ve çevre katmanları
- [ ] Deprem kaynağı ve olay kimlikleri doğrulanacak; duplicate kayıtlar birleştirilecek
- [ ] Yangın katmanında uydu hotspot / teyitli olay ayrımı yapılacak
- [ ] Çevre verisinde ölçüm/tahmin/analiz ayrımı korunacak
- [ ] Her veri kartında kaynak, zaman, doğruluk açıklaması gösterilecek

---

### AŞAMA 6 — Veri kalitesi ve kurumsal analiz
- [ ] sourceId standardı uygulanacak
- [ ] Veri güncelliği ve stale eşikleri tanımlandacak
- [ ] Veri kaynağı envanteri ve kalite paneli oluşturulacak
- [ ] Veri toplama hataları/gecikmeleri/boş sonuçlar loglanacak
- [ ] Kurumsal kullanıcılara filtreleme ve karşılaştırma sunulacak

---

### AŞAMA 7 — Üretim hazırlığı
- [ ] Birim, entegrasyon, E2E testleri tamamlanacak
- [ ] Mobil, tablet, masaüstü ekranları kontrol edilecek
- [ ] RLS ve Edge Function güvenlik testleri tamamlanacak
- [ ] Erişilebilirlik, performans, hata izleme, yedekleme kontrolleri
- [ ] Vercel Preview kabul testi
- [ ] Onaysız production migration/destructive işlem yok

---

## Öncelikli İş Listesi (MM-xx)

| ID | Görev | Aşama | Durum |
|----|-------|-------|-------|
| MM-01 | PR #79 / production import sorunu doğrulaması | 0 | ✅ Tamamlandı |
| MM-02 | Auth ve route mimarisi netleştirme | 1 | ✅ Tamamlandı |
| MM-03 | Citizen/Analyst/Admin rol modeli detaylandırma + RLS denetimi | 1 | ✅ Tamamlandı |
| MM-04 | RLS ve Edge Function güvenlik denetimi (verify_jwt per-function) | 1 | ⏳ Bekliyor |
| MM-05 | Public/Institutional layout | 2 | ⏳ Bekliyor |
| MM-06 | Ortak CityMap bileşeni | 2 | ⏳ Bekliyor |
| MM-07 | Tema ve katman yönetimi | 2 | ⏳ Bekliyor |
| MM-08 | Muğla il/ilçe GeoJSON | 3 | ⏳ Bekliyor |
| MM-09 | Mahalle sınırları lazy loading | 3 | ⏳ Bekliyor |
| MM-10 | Trafik/ulaşım/deprem/yangın/çevre katmanları | 4-5 | ⏳ Bekliyor |
| MM-11 | MapStore ve URL state senkronizasyonu | 2 | ⏳ Bekliyor |
| MM-12 | Mobil, erişilebilirlik, E2E testleri | 7 | ⏳ Bekliyor |
| MM-13 | Veri kaynağı envanteri ve kalite paneli | 6 | ⏳ Bekliyor |
| MM-14 | Production kabul ve izleme | 7 | ⏳ Bekliyor |

---

## Zamanlama

Tahmini: 10–12 hafta (tek geliştirici, mevcut kod kalitesine bağlı). Veri lisansları, sınır verileri, teknik borç ve dış servis kotaları süreyi değiştirebilir. Her aşama test ve kabul ölçütleriyle bitirilmelidir.

---

## Son Güncelleme

- **Tarih**: 2026-12-08
- **Commit**: b0b8e05 (feature/mm-2-5-auth-routes)
- **Güncelleyen**: Kilo Code (MM-03 tamamlandı)