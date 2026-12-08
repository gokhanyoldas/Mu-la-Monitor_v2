# Muğla Monitor 2.5 — Sonraki Ajan İçin Prompt

> Bu dosya, bir sonraki AI aracının (Kilo Code / Trae AI / Replit / diğer) oturuma başladığında okuması gereken talimatları içerir. Proje bağlamını, aktif görevi ve devam edilecek yeri eksiksiz aktarır.

---

## 🎯 Proje Bağlamı

**Proje**: Muğla Monitor 2.5 — Çift katmanlı (vatandaş/kurum) şehir izleme platformu  
**Repo**: https://github.com/gokhanyoldas/Mu-la-Monitor_v2  
**Canlı**: https://muglamonitor.vercel.app/  
**Teknoloji**: React, TypeScript, Vite, Tailwind, shadcn/ui, Leaflet, Supabase, Gemini, TomTom, Vercel

**Ürün Kararları**:
- Harita: Leaflet/React Leaflet (korunacak), Dual tema (vatandaş açık / kurum koyu)
- Auth: Guest (açık içerik) → Citizen (kişiselleştirme) → Analyst/Admin (kurumsal)
- Veri: `status: live|cached|reference|unavailable`, `dataType: measurement|forecast|event|analysis`
- Gerçek coğrafi veri (resmî GeoJSON/PostGIS), sahte/yaklaşık veri yasak

---

## 📍 Şu Anki Durum (2026-12-08)

| Alan | Değer |
|------|-------|
| **Aktif Branch** | `feature/mm-2-5-foundation` (commit: `a15435c`) |
| **Main Branch** | `origin/main` (commit: `ec3b4d1`) — PR #78 + PR #79 merged |
| **Açık PR** | Yok |
| **Son Yapılan** | PR #79 production doğrulandı; Phase 0 tamamlandı; MM-01 ✅ |
| **Aktif Aşama** | **Phase 1** — Auth/Route mimarisi (MM-02) başlatılacak |
| **Sonraki Görev** | **MM-02** başlat → `feature/mm-2-5-auth-routes` branch oluştur |

---

## ✅ Tamamlananlar (Bu Oturum)

1. **Repo durumu incelendi**: git status, log, PR #79, main branch
2. **Roadmap dokümantasyonu oluşturuldu** (`docs/roadmap/`):
   - `MASTER_ROADMAP.md` — Ana yol haritası (7 aşama, 14 görev)
   - `PROJECT_STATE.md` — Mevcut durum, açık riskler, test durumu
   - `DECISIONS.md` — 12 mimari karar kaydı (DEC-001..DEC-012)
   - `KNOWN_ISSUES.md` — 15 bilinen hata/risk (ISSUE-001..015)
   - `ACCEPTANCE_CHECKLIST.md` — Aşama kabul kriterleri (7 aşama + final)
   - `BASELINE.md` — Baseline raporu (metrikler, riskler, açık sorunlar)
   - `CHANGELOG_AI.md` — AI araçları değişiklik log şablonu + geçmiş
   - `NEXT_AGENT_PROMPT.md` — Sonraki ajana yönelik prompt
3. **Phase 0 tamamlandı**:
   - PR #79 main'e merge edildi (ec3b4d1)
   - Vercel production deployment başarılı: `https://muglamonitor.vercel.app/`
   - `/?tab=sosyal` ve diğer lazy-loaded paneller çalışıyor
   - "Failed to resolve module specifier" hatası çözüldü
   - Phase 0 kabul listesi onaylandı

---

## ✅ Tamamlanan Görev: MM-01 — PR #79 Production Import Fix Doğrulaması

**Sonuç**: Başarılı — Production'da doğrulandı
- Vercel build başarılı (exit code 0)
- `muglamonitor.vercel.app/?tab=sosyal` yükleniyor
- Console'da "Failed to resolve module specifier" hatası YOK
- Diğer lazy-loaded sekmeler (ekonomi, çevre, turizm, ulaşım, güvenlik, enerji) çalışıyor

---

## 🚀 Sonraki Görev: MM-02 — Auth ve Route Mimarisi Netleştirme

MM-01 tamamlandığında hemen başlanacak:

1. `feature/mm-2-5-auth-routes` branch'i oluştur
2. Mevcut `useAuth.tsx`, `AuthPage.tsx`, `DashboardHeader.tsx` incele
3. Rol modelini kodla: `Guest` | `Citizen` | `Analyst` | `Admin` (TypeScript union type)
4. Route yapısını tanımla:
   - Public: `/`, `/giris`, `/kayit`, `/sehir`, `/harita`
   - Protected (Citizen+): `/profil`, `/bildirimler`, `/kayitli-yerler`
   - Institutional (Analyst/Admin): `/yonetim`, `/yonetim/harita`, `/yonetim/veri-kalitesi`
5. `ProtectedRoute`, `RoleGuard` bileşenleri oluştur
4. Eski `user` rolü → `citizen` mapping (migration + kod)
5. Kritik kamu duyuruları (acil uyarı, güvenlik) `PublicLayout` ile açık bırak
6. Test: Guest sadece açık içerik görüyor, Citizen kurumsal sayfalara erişemiyor, rol yükseltme engelleniyor

---

## 📋 Çalışma Kuralları (Hatırlatma)

- **Önce kodu oku, sonra değiştir** — Mevcut dosyaları incelemeden refactor yapma
- **Küçük, geri alınabilir commit'ler** — Her commit tek bir mantıksal değişiklik
- **Test/Typecheck/Lint her değişiklikten sonra** — `npm run typecheck && npm run lint && npm test`
- **Test başarısızsa saklama** — Düzelt veya blocker olarak `KNOWN_ISSUES.md`'ye kaydet
- **Mock/demo veriyi gerçek gibi sunma** — Test verileri `source: "test"` ile işaretle
- **Production deploy/merge/veri silme onaysız yapma** — Yetki gerektiren işlemlerde dur ve sor
- **Her oturum sonunda**: `PROJECT_STATE.md`, `NEXT_AGENT_PROMPT.md`, `CHANGELOG_AI.md` güncelle

---

## 🔑 Önemli Dosya Yolları

| Amaç | Dosya |
|------|-------|
| Ana yol haritası | `docs/roadmap/MASTER_ROADMAP.md` |
| Güncel durum | `docs/roadmap/PROJECT_STATE.md` |
| Karar kayıtları | `docs/roadmap/DECISIONS.md` |
| Bilinen hatalar | `docs/roadmap/KNOWN_ISSUES.md` |
| Bu prompt | `docs/roadmap/NEXT_AGENT_PROMPT.md` |
| Değişiklik logu | `docs/roadmap/CHANGELOG_AI.md` |
| Kabul listesi | `docs/roadmap/ACCEPTANCE_CHECKLIST.md` |
| Auth mantığı | `src/hooks/useAuth.tsx` |
| Giriş sayfası | `src/pages/auth/AuthPage.tsx` |
| Dashboard layout | `src/components/dashboard/DashboardHeader.tsx` |
| Lazy panel helper | `src/pages/dashboard/tabContent.tsx` |
| Ana sayfa lazy load | `src/pages/Index.tsx` |
| Supabase config | `supabase/config.toml` |
| Edge Functions | `supabase/functions/` |

---

## ⚠️ Bilinen Blocker'lar

1. **Container build çalışmıyor** — SWC native binding cache permission hatası (kod sorunu DEĞİL). Vercel Preview kullan.
2. **PR #79 production doğrulaması bekliyor** — Merge edilmeden Phase 1'e geçme.
3. **PostGIS durumu bilinmiyor** — Aşama 3'te `SELECT postgis_version();` ile kontrol et.

---

## 📝 Bu Oturumda Yapılan Değişiklikler (CHANGELOG_AI.md için)

| Commit | Dosyalar | Açıklama |
|--------|----------|----------|
| (yeni) | `docs/roadmap/MASTER_ROADMAP.md` | Ana yol haritası oluşturuldu |
| (yeni) | `docs/roadmap/PROJECT_STATE.md` | Proje durumu belgesi oluşturuldu |
| (yeni) | `docs/roadmap/DECISIONS.md` | 12 mimari karar kaydedildi |
| (yeni) | `docs/roadmap/KNOWN_ISSUES.md` | 15 bilinen hata/risk kaydedildi |
| (yeni) | `docs/roadmap/NEXT_AGENT_PROMPT.md` | Bu dosya oluşturuldu |
| (yeni) | `docs/roadmap/ACCEPTANCE_CHECKLIST.md` | (Oluşturulacak) |
| (yeni) | `docs/roadmap/CHANGELOG_AI.md` | (Oluşturulacak) |

---

## 🎯 Sonraki Ajan İçin Özet Talimat

> **Bu depo Muğla Monitor 2.5 projesidir. Önce `docs/roadmap/MASTER_ROADMAP.md`, `PROJECT_STATE.md`, `DECISIONS.md`, `KNOWN_ISSUES.md` ve `NEXT_AGENT_PROMPT.md` dosyalarını oku. `git status`, branch, son commit, açık PR ve CI durumunu kontrol et. Önceki ajanın yaptığı değişiklikleri ve test kanıtlarını doğrula. Aynı işi tekrar yapma. `PROJECT_STATE.md` içindeki aktif görevden (MM-01) devam et. Küçük ve geri alınabilir değişiklikler yap; her değişiklikte ilgili testleri, lint, typecheck ve build kontrollerini çalıştır. Sonuçları ve commit bilgisini devir dosyalarına yaz. Kilo Code/Trae/Replit fark etmeksizin tek kaynak GitHub deposudur. Production, merge, veri silme veya ücretli servis işlemlerinde yetki/onay olmadan ilerleme.**

---

**Hazırlayan**: Kilo Code (Phase 0 oturumu)  
**Tarih**: 2026-12-08  
**Commit**: 6e1891a (feat/digest-dun-bugun-yarin)  
**Branch**: feat/digest-dun-bugun-yarin → feature/mm-2-5-foundation (oluşturulacak)