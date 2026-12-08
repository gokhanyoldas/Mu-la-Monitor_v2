# Muğla Monitor 2.5 — Baseline Raporu

> Bu belge, Phase 0 başlangıcında mevcut sistemin durumunu, açık hataları, test/build sonuçlarını ve riskleri kaydeder. Geliştirme sürecindeki ilerleme bu başlangıç noktasına göre ölçülür.

---

## Tarih ve Commit Bilgisi

- **Rapor Tarihi**: 2026-12-08
- **Hazırlayan**: Kilo Code (Phase 0 oturumu)
- **Aktif Branch**: `feat/digest-dun-bugun-yarin`
- **Commit Hash**: `6e1891a`
- **Main Branch**: `origin/main` (`f896019`)
- **Açık PR**: #79 (mergeable)

---

## Mevcut Sistem Durumu

### Teknoloji Yığını
| Bileşen | Sürüm/Durum | Notlar |
|---------|-------------|--------|
| React | 18.x | |
| TypeScript | 5.x | Strict mode |
| Vite | 5.x | SWC (React SWC plugin) |
| Tailwind CSS | 3.x | shadcn/ui bileşenleri ile |
| Leaflet | 1.9.x | React Leaflet 4.x |
| Supabase | 2.x | PostgreSQL + Edge Functions |
| Google Gemini | 3.5-flash-lite | AI özet/analiz |
| TomTom | Traffic API | Trafik yoğunluğu |
| Vercel | Production | Static + Serverless Functions |
| Vitest | 1.x | Unit/Integration testler |
| Playwright | 1.x | E2E testler |

### Depo Yapısı (Özet)
```
/workspace/app
├── src/
│   ├── components/          # UI bileşenleri (dashboard, map, auth, vb.)
│   ├── pages/               # Sayfa bileşenleri (Index, Dashboard, Auth)
│   ├── hooks/               # Custom hooks (useAuth, useLiveData, vb.)
│   ├── store/               # Zustand store'ları
│   ├── services/            # Servis katmanı (topicGrounding, vb.)
│   ├── data/                # Referans veriler, GeoJSON
│   ├── config/              # Supabase, deploy config
│   ├── test/                # Test dosyaları
│   └── App.tsx              # Ana uygulama
├── supabase/
│   ├── functions/           # Edge Functions (12 fonksiyon)
│   ├── migrations/          # SQL migration'lar
│   └── config.toml          # Supabase config (verify_jwt ayarları)
├── scripts/                 # Agent scriptleri (agent-collect, dispatch, vb.)
├── docs/roadmap/            # Bu rapor ve roadmap dosyaları
├── package.json             # Dependencies + scripts
└── vite.config.ts           # Vite + alias (@ → ./src)
```

---

## Mevcut Özellikler (Working)

### ✅ Çalışan Ana Özellikler
1. **Dashboard**: 10 sekme (Genel, Ekonomi, Çevre, Turizm, Ulaşım, Sosyal, Güvenlik, Enerji, Protokol, Diyagram)
2. **Harita**: Leaflet tabanlı, ilçe bazlı katmanlar, trafik yoğunluğu
3. **Veri Toplama**: Agent scriptleri (RSS, Gemini Grounding, MUTTAŞ, MUSKİ)
4. **Edge Functions**: 12 fonksiyon (twitter-collect, news-scrape, spike-scan, vb.)
5. **Auth**: Supabase Auth + `useAuth.tsx` (guest/user/admin rolleri)
6. **Bülten Sistemi**: Telegram + Email (Resend/SMTP) günlük digest
5. **Protokol İzleme**: 412 üye, değişiklik takibi
6. **Gerçek Zamanlı**: Supabase Realtime + `useLiveData` hook

### ✅ Geçmişte Düzeltilen Kritik Sorunlar (PR #77/78/79)
- **Editorial Quality**: `taste.md` anayasası, quality gate (≥2 items), fallback chain
- **RSS/Atom Parsing**: `feedsmith@^3.1.0` upgrade, RFC-compliant
- **Security**: `xmldom` critical CVE kaldırıldı
- **Dynamic Import**: `@/` alias → relative paths (PR #79)

---

## Açık Sorunlar ve Blocker'lar

### 🔴 KRİTİK: Production Runtime Hatası (PR #79 Hedefi)
| Alan | Detay |
|------|-------|
| **Hata** | `Failed to resolve module specifier '@/components/dashboard/sections/CultureAgriSection'` |
| **Etkilenen** | `/?tab=sosyal` ve tüm lazy-loaded paneller |
| **Kök Neden** | Vite dynamic import template literal içinde `@/` alias rewrite edemiyor |
| **Fix Durumu** | Commit `6e1891a`'da relative paths ile düzeltildi |
| **Doğrulama** | **BEKLİYOR** — Vercel Preview deployment ile test edilmeli |
| **Risk** | Merge edilmeden production'a giderse sosyal sekmesi ve diğerleri çalışmaz |

### 🟡 YÜKSEK: Güvenlik ve Veri Doğruluğu
| Sorun | Etki | Planlanan Aşama |
|-------|------|-----------------|
| `verify_jwt=false` Edge Functions denetimsiz | Yetkisiz erişim riski | Aşama 1/4 |
| RLS politikaları tablo bazında doğrulanmamış | KVKK/veri sızıntısı riski | Aşama 1/4 |
| Veri durumu/türü standardizasyonu yok (live/cached/reference) | Kullanıcı yanlış bilgi alabilir | Aşama 6 |
| PostGIS etkinliği doğrulanmamış | Spatial query/index kullanılamıyor | Aşama 3 |

### 🟠 ORTA: Performans ve UX
| Sorun | Etki | Planlanan Aşama |
|-------|------|-----------------|
| Mahalle GeoJSON lazy loading yok | Harita yavaş, bellek yüksek | Aşama 3/9 |
| URL state ↔ Harita state senkronizasyonu yok | Paylaşım/kaydetme yok | Aşama 2/11 |
| Guest/Citizen rol ayırımı auth'ta net değil | Vatandaş deneyimi kırık | Aşama 1/2/3 |
| TomTom trafik kota/lisans denetimsiz | API kesintisi/maliyet şaşkınlığı | Aşama 4 |
| Deprem duplicate kayıtlar (AFAD/Kandilli/USGS) | Haritada çoklu pin | Aşama 5 |
| Yangın: Uydu hotspot ≠ Teyitli yangın ayrımı yok | Yanlış alarm | Aşama 5 |

### 🔵 DÜŞÜK: Kod Kalitesi
| Sorun | Etki |
|-------|------|
| Test dosyalarında `@/` dynamic import | Tutarsızlık (test ortamında çalışıyor) |
| Eski `user` rolü referansları | Migration + kod güncellemesi gerekli |
| Veri kalitesi dashboard yok | Operasyonel görünürlük eksik |

---

## Test ve Build Sonuçları

| Kontrol | Sonuç | Notlar |
|---------|-------|--------|
| `npm run typecheck` | ✅ PASS | `tsc --noEmit` |
| `npm run lint` | ✅ PASS | `eslint .` |
| `npm test` | ⚠️ 530/531 PASS | 1 failing: `rss-feed-parsing.test.ts` malformed XML warnSpy |
| `npm run build` | ⚠️ FAIL (Container) | **SWC native binding cache permission hatası** — Kod sorunu DEĞİL, container ortam sorunu |
| Vercel Production Build | ❓ BEKLİYOR | PR #79 merge sonrası tetiklenecek |
| Vercel Preview | ❓ BEKLİYOR | Test edilmeli |

> **Önemli**: Container'daki `npm run build` hatası **kod ile ilgili DEĞİLDİR**. `@swc/core` native binding cache dizini izin sorunu yaşıyor. Vercel build ortamında bu sorun yoktur. PR #79 fix'i commit edildiği için Vercel'de build başarılı olmalıdır.

---

## Mevcut Edge Functions (12 adet)

| Fonksiyon | Amaç | `verify_jwt` | Durum |
|-----------|------|--------------|-------|
| `twitter-collect` | Sosyal medya toplama | false (denetlenecek) | Aktif |
| `news-scrape` | RSS/haber toplama | false (denetlenecek) | Aktif |
| `job-worker` | Arka plan işleme | false (denetlenecek) | Aktif |
| `spike-scan` | Anomali taraması | false (denetlenecek) | Aktif |
| `executive-report` | Günlük rapor | false (denetlenecek) | Aktif |
| `mock-data-injector` | Test verisi | false (denetlenecek) | Aktif |
| `protocol-scrape` | Protokol verisi | false (denetlenecek) | Aktif |
| `data-scrape` | Genel veri toplama | false (denetlenecek) | Aktif |
| `reference-data` | Referans veri (baraj, trafik) | false (denetlenecek) | Aktif |
| `city-briefing` | Şehir özeti | false (denetlenecek) | Aktif |
| `tourism-data-checker` | Turizm verisi kontrol | false (denetlenecek) | Aktif |
| `transport-scrape` | Ulaşım verisi (MUTTAŞ/ADS-B) | false (denetlenecek) | Aktif |

> **Not**: Tüm fonksiyonlarda `verify_jwt=false` görünüyor. Her birinin kamusal/hassas ayrımı yapılarak düzeltilmeli (Aşama 1/4).

---

## Veritabanı Şeması (Özet)

### Ana Tablolar
| Tablo | Açıklama | RLS | Notlar |
|-------|----------|-----|--------|
| `social_posts` | Sosyal medya gönderileri (ilçe/kategori/sentiment/lat/lon) | ? | Denetlenecek |
| `alert_events` | Uyarı olayları | ? | Denetlenecek |
| `ai_summaries` | AI özetleri (günlük cache) | ? | Denetlenecek |
| `live_data_cache` | Canlı veri snapshot (herkese açık) | **PUBLIC** | Doğrulanmalı |
| `protocol_members` | Protokol üyeleri (412) | ? | Denetlenecek |
| `protocol_changes` | Protokol değişiklikleri | ? | Denetlenecek |
| `district_pulse` | İlçe nabzı (view) | ? | Denetlenecek |
| `retention_log` | Retention temizleme logları | ? | Denetlenecek |

> **Risk**: `live_data_cache` herkese açık okunabilir; profil, kullanıcı konumları, vatandaş bildirimleri, kurum içi veriler ayrı tablolarda/RLS ile korunmalı.

---

## pg_cron Jobları (Zamanlanmış Görevler)

| Job | Sıklık | Açıklama |
|-----|--------|----------|
| `news-scrape` | */15dk | Haber toplama |
| `spike-scan` | */10dk | Anomali taraması |
| `executive-report` | 07:00 | Günlük rapor |
| `protocol-scrape` | 05:17 | Protokol verisi |
| `tourism-data-checker` | Pzt 06:33 | Turizm verisi |
| `retention-cleanup` | 02:00 UTC | 60 gün+ eski veri silme |
| `refresh-traffic-live` | */5dk | TomTom trafik tazeleme |
| `traffic-verify` | */15dk | AI/basın trafik teyidi |

---

## Risk Matrisi

| Risk | Olasılık | Etki | Toplam | Azaltma |
|------|----------|------|--------|---------|
| PR #79 fix production'da çalışmaz | Düşük | Yüksek | Orta | Vercel Preview ile doğrula, rollback planı |
| Container build sürekli fail | Yüksek | Düşük | Düşük | Vercel Preview kullan, container fix edilmeye çalışılmasın |
| TomTom API kota aşımı | Orta | Yüksek | Orta | Cache TTL, fallback, monitoring |
| Veri doğruluk hatası (yangın/deprem) | Orta | Çok Yüksek | Yüksek | Source ayrımı, deduplikasyon, teyit zinciri |
| KVKK/RLS ihlali | Düşük | Çok Yüksek | Orta | Tablo bazlı RLS denetimi, Edge Function JWT |
| PostGIS yoksa coğrafi performans | Yüksek | Orta | Orta | GeoJSON lazy loading + simplify stratejisi |

---

## Başlangıç Metrikleri (Benchmark)

| Metrik | Değer | Hedef (Aşama 7) |
|--------|-------|-----------------|
| Test Pass Rate | 530/531 (99.8%) | 100% |
| Typecheck | PASS | PASS |
| Lint | PASS | PASS |
| Build (Vercel) | BEKLİYOR | PASS |
| Production Runtime Hatası | VAR (sosyal sekmesi) | YOK |
| LCP (Lighthouse) | ÖLÇÜLMEDİ | < 2.5s |
| TTI | ÖLÇÜLMEDİ | < 3.5s |
| Harita İlk Yükleme | ÖLÇÜLMEDİ | < 3s |
| Güvenlik Testleri | YAPILAMADI | PASS |
| E2E Test Coverage | %0 | %80+ kritik yollar |

---

## Sonraki Adımlar (Phase 0 Tamamlanması)

1. **MM-01**: `feature/mm-2-5-foundation` branch oluştur, PR #79 merge/verify
2. **MM-01**: Vercel Preview deployment → `/?tab=sosyal` test et
3. **MM-01**: Başarılıysa main'e merge, `feature/mm-2-5-auth-routes` branch ile Phase 1 başlat
4. **Dokümantasyon**: Bu `BASELINE.md` commit'le, `PROJECT_STATE.md` güncelle

---

**Rapor Sahibi**: Kilo Code  
**Onay**: Phase 0 başlangıcı belgelendi. MM-01 görevine geçiliyor.  
**Commit**: `docs/roadmap/BASELINE.md` eklenecek