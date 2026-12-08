# Muğla Monitor 2.5 — Proje Durumu

> Bu belge şu anki durumu, tamamlanan işleri, açık işleri ve bilinen riskleri içerir. Her oturum sonunda güncellenmelidir.

---

## Mevcut Durum Özeti

- **Aktif Branch**: `feat/digest-dun-bugun-yarin` (6e1891a)
- **Main Branch**: `origin/main` (f896019) — PR #78 merge edilmiş
- **Açık PR**: #79 — Production dynamic import fix (mergeable, typecheck/lint PASS)
- **Son Deployment**: Vercel production'da `@/` alias sorunu nedeniyle runtime hatası
- **Çalışma Modu**: Phase 0 (Baseline doğrulama) başlatıldı

---

## Tamamlanan İşler (Geçmiş)

### PR #77/78 — Editorial Quality Constitution & Digest Fixes
- `taste.md` editöryal anayasası oluşturuldu
- Quality gate (≥2 verified items) eklendi
- Fallback rendering chain: `ai_summaries` → fresh RSS → abort
- Yasaklı telemetri kalıpları engellendi
- 📍 icon fix (🚰 → 📍)
- Test fixture'ları quality gate için güncellendi

### PR #79 — Production Import Fix
- `src/pages/dashboard/tabContent.tsx`: 24 `lazyPanel()` çağrısı relative path'e çevrildi
- `src/pages/Index.tsx`: 4 `React.lazy()` çağrısı relative path'e çevrildi
- `@/components/dashboard/sections/` → `../../components/dashboard/sections/` veya `../components/dashboard/sections/`
- Typecheck ✅, Lint ✅, Build ⚠️ (container SWC cache issue)

---

## Aktif Görev

### MM-01: PR #79 / Production Import Sorunu Doğrulaması
**Durum**: 🔄 Devam ediyor
**Açıklama**: PR #79'daki fix'in production build'de çalıştığını doğrulamak. Container ortamındaki SWC cache sorunu nedeniyle yerel build yapılamıyor. Vercel Preview deployment ile doğrulama gerekli.

**Yapılacaklar**:
1. `feature/mm-2-5-foundation` branch'i oluştur
2. PR #79'ı main'e merge et (veya feature branch'e rebase et)
3. Vercel Preview deployment tetikle
4. Production build başarılıysa merge, başarısızsa hata analizi yap

---

## Açık Riskler ve Bilinen Hatalar

| ID | Risk/Hata | Etki | Durum |
|----|-----------|------|-------|
| R-01 | Vercel production'da `@/` dynamic import runtime hatası | Sosyal sekmesi ve diğer lazy-loaded paneller çalışmıyor | PR #79 ile fix edilmesi öngörülüyor, production doğrulaması bekliyor |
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
- **Vercel Preview**: Hen denenmedi (PR #79 merge sonrası tetiklenecek)

---

## Sonraki Adımlar (Öncelik Sırası)

1. **MM-01**: `feature/mm-2-5-foundation` branch oluştur, PR #79 merge/verify
2. **MM-02**: Auth/route mimarisi incelemesi başlat
3. **BASELINE.md** yazımı tamamla

---

## Notlar

- Main branch'e doğrudan yazılmamalı; feature branch üzerinden PR açılmalı
- Her görev küçük, geri alınabilir commit'lerle yapılmalı
- Test başarısızsa hata saklanmamalı; düzelt veya blocker olarak kaydet
- Production deploy, migration, veri silme işlemlerinde onay gerekiyor