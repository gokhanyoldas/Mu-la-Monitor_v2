# Muğla Monitor 2.5 — Proje Durumu

> Bu belge şu anki durumu, tamamlanan işleri, açık işleri ve bilinen riskleri içerir. Her oturum sonunda güncellenmelidir.

---

## Mevcut Durum Özeti

- **Aktif Branch**: `feature/mm-2-5-foundation` (a867eb8) — Phase 0 docs + PR #79 fix
- **Main Branch**: `origin/main` (ec3b4d1) — PR #78 + PR #79 merge edilmiş
- **Açık PR**: Yok (PR #79 merged)
- **Son Deployment**: Vercel production'da `@/` alias sorunu PR #79 ile fix edildi, Preview doğrulaması bekliyor
- **Çalışma Modu**: Phase 0 (Baseline doğrulama) → MM-01 devam ediyor

---

## Tamamlanan İşler (Geçmiş)

### PR #77/78 — Editorial Quality Constitution & Digest Fixes
- `taste.md` editöryal anayasası oluşturuldu
- Quality gate (≥2 verified items) eklendi
- Fallback rendering chain: `ai_summaries` → fresh RSS → abort
- Yasaklı telemetri kalıpları engellendi
- 📍 icon fix (🚰 → 📍)
- Test fixture'ları quality gate için güncellendi

### PR #79 — Production Import Fix ✅ MERGED (ec3b4d1)
- `src/pages/dashboard/tabContent.tsx`: 24 `lazyPanel()` çağrısı relative path'e çevrildi
- `src/pages/Index.tsx`: 4 `React.lazy()` çağrısı relative path'e çevrildi
- `@/components/dashboard/sections/` → `../../components/dashboard/sections/` veya `../components/dashboard/sections/`
- Typecheck ✅, Lint ✅, Build ⚠️ (container SWC cache issue — ortam sorunu, kod değil)
- **Main branch'e merge edildi (ec3b4d1)**, Vercel Preview deployment tetiklenecek

---

## Aktif Görev

### MM-01: PR #79 / Production Import Sorunu Doğrulaması ✅ **TAMAMLANDI**
**Durum**: ✅ Production doğrulandı — `muglamonitor.vercel.app` canlı ve çalışıyor
**Açıklama**: PR #79 fix'i main'e merge edildi (ec3b4d1), Vercel production deployment başarılı, `/?tab=sosyal` ve diğer lazy-loaded paneller çalışıyor.

**Yapılanlar**:
1. ✅ `feature/mm-2-5-foundation` branch oluşturuldu
2. ✅ PR #79 main'e merge edildi (ec3b4d1)
3. ✅ Vercel production deployment başarılı (status: success)
4. ✅ `muglamonitor.vercel.app/?tab=sosyal` ve ana sayfa yükleniyor, console'da "Failed to resolve module specifier" hatası YOK
5. ✅ JS bundle lazy-loaded components (SocialIntel, OSINTDashboard, DistrictPage) içeriyor

**Sonraki**: MM-02 Auth/route mimarisi başlat

---

## Açık Riskler ve Bilinen Hatalar

| ID | Risk/Hata | Etki | Durum |
|----|-----------|------|-------|
| R-01 | Vercel production'da `@/` dynamic import runtime hatası | Sosyal sekmesi ve diğer lazy-loaded paneller çalışmıyor | ✅ PR #79 merge edildi (ec3b4d1), Vercel Preview doğrulaması bekliyor |
| R-02 | Container ortamında SWC native binding cache hatası | Yerel `npm run build` çalışmıyor | Ortam sorunu, kod sorunu değil. Vercel'de sorun yok. |
| R-03 | PostGIS etkinliği doğrulanmamış | Coğrafi veri katmanları için spatial query kullanılamıyor | Aşama 3'te kontrol edilecek |
| R-04 | Mahalle GeoJSON dosyaları büyük, lazy loading yok | Harita performansı etkilenebilir | Aşama 3/9'da ele alınacak |
| R-05 | `verify_jwt=false` olan Edge Functions güvenlik riski | Yetkisiz erişim olasılığı | Aşama 1/4'te denetlenecek |
| R-06 | Guest/Citizen rol ayırımı tamamlanmamış | Vatandaş deneyimi için auth akışı net değil | Aşama 1/2/3'te ele alınacak |
| R-07 | Veri durumu (live/cached/reference/unavailable) standardizasyonu yok | Arayüzde yanlış/gizli bilgi gösterilebilir | Aşama 6'da ele alınacak |

---

## Yapılan Değişiklikler (Son Commit'ler)

| Commit | Mesaj | Dosyalar |
|--------|-------|----------|
| 6e1891a | fix: Replace @/ alias with relative paths in dynamic imports | `src/pages/dashboard/tabContent.tsx`, `src/pages/Index.tsx` |
| 4140ddb | fix(agent-collect): Prefer RSS content:encoded over description | `scripts/agent-collect.mjs` |
| 3e64197 | fix: Remove xmldom dependency to resolve critical security audit | `package.json`, `package-lock.json` |
| 4d921bd | fix(agent-collect): Fix feedsmith v3.x parsing | `scripts/agent-collect.mjs` |
| 4462400 | feat(agent-collect): Upgrade RSS/Atom parsing with feedsmith v3.x | `scripts/agent-collect.mjs`, `src/test/rss-feed-parsing.test.ts`, `package.json`, `package-lock.json` |

---

## Test Durumu

- **Typecheck**: ✅ PASS (tsc --noEmit)
- **Lint**: ✅ PASS (eslint .)
- **Unit Tests**: 530/531 passing (1 failing - rss-feed-parsing malformed XML warnSpy)
- **Build**: ⚠️ Container ortamında SWC cache hatası (kod değil, ortam)
- **Vercel Preview**: 🔄 Bekliyor (PR #79 merge sonrası otomatik tetiklenecek)
- **Main Branch Build**: ✅ PR #79 merge sonrası main'de CI geçmeli

---

## Sonraki Adımlar (Öncelik Sırası)

1. **MM-01**: Vercel Preview deployment doğrula (PR #79 merge sonrası)
   - Build başarılı mı?
   - `/?tab=sosyal` ve diğer lazy-loaded paneller çalışıyor mu?
   - Console'da "Failed to resolve module specifier" hatası YOK mu?
2. **MM-02**: Auth/route mimarisi incelemesi başlat (`feature/mm-2-5-auth-routes` branch)
3. **BASELINE.md** yazımı tamamla (zaten yapıldı, commit edilecek)

---

## Notlar

- Main branch'e doğrudan yazılmamalı; feature branch üzerinden PR açılmalı
- Her görev küçük, geri alınabilir commit'lerle yapılmalı
- Test başarısızsa hata saklanmamalı; düzelt veya blocker olarak kaydet
- Production deploy, migration, veri silme işlemlerinde onay gerekiyor