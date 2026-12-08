# Muğla Monitor 2.5 — Proje Durumu

> Bu belge şu anki durumu, tamamlanan işleri, açık işleri ve bilinen riskleri içerir. Her oturum sonunda güncellenmelidir.

---

## Mevcut Durum Özeti

- **Aktif Branch**: `feature/mm-2-5-rls-security` — MM-03 RLS/Security audit
- **Main Branch**: `origin/main` (ec3b4d1) — PR #78 + PR #79 merge edilmiş
- **Açık PR**: Yok
- **Son Deployment**: Vercel production `@/` fix (ec3b4d1), MM-02 on feature branch, MM-03 on new branch
- **Çalışma Modu**: Phase 1 (Auth/Route/Security) → MM-03 tamamlandı, MM-04 hazır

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
- **Main branch'e merge edildi (ec3b4d1)**, Vercel production deployment başarılı

### MM-02 — Auth ve Route Mimarisi ✅ TAMAMLANDI (feature/mm-2-5-auth-routes, b0b8e05)
- UserRole güncellendi: `admin | analyst | citizen | guest` (legacy `user` → `citizen`)
- AuthContext genişletildi: `isCitizen`, `isAnalyst` eklendi
- RouteGuards oluşturuldu: `ProtectedRoute`, `CitizenRoute`, `InstitutionalRoute`, `AdminRoute`, `PublicRoute`, `RoleGuard`
- App.tsx route yapısı yeniden düzenlendi:
  - Public: `/`, `/ilce/:ilceId`, `/uyari/*`
  - Citizen (authenticated): `/profil`, `/bildirimler`, `/kayitli-yerler`
  - Institutional (analyst/admin): `/yonetim`, `/yonetim/harita`, `/yonetim/veri-kalitesi`
  - Legacy social/OSINT under CitizenRoute
- Citizen pages: ProfilePage, NotificationsPage, SavedPlacesPage
- Admin pages: AdminDashboard, InstitutionalMap, DataQualityPage
- Typecheck ✅, Lint ✅

### MM-03 — Citizen/Analyst/Admin Rol Modeli Detaylandırma + RLS Denetimi ✅ TAMAMLANDI
- **RLS_AUDIT.md** oluşturuldu — Tüm tabloların RLS politikaları, Edge Function `verify_jwt` ayarları ve yetkilendirme akışları denetlendi
- Tablo bazlı RLS politika matrisi (25 tablo) belgelendi
- Kullanıcıya özel tablolar (sahiplik kontrollü) matrisi oluşturuldu
- View güvenliği (`district_pulse` security_invoker) doğrulandı
- Edge Function `verify_jwt` per-fonksiyon incelemesi yapıldı (3 kategori)
- JWT/Rol/Service secret kontrol matrisi belgelendi
- Frontend route guard'ları (MM-02) ile backend RLS eşleşmesi kontrol edildi
- Açık riskler ve aksiyon önerileri listelendi

---

## Açık Riskler ve Bilinen Hatalar

| ID | Risk/Hata | Etki | Durum |
|----|-----------|------|-------|
| R-01 | Vercel production'da `@/` dynamic import runtime hatası | Sosyal sekmesi ve diğer lazy-loaded paneller çalışmıyor | ✅ PR #79 merge edildi (ec3b4d1), Vercel production doğrulandı |
| R-02 | Container ortamında SWC native binding cache hatası | Yerel `npm run build` çalışmıyor | Ortam sorunu, kod sorunu değil. Vercel'de sorun yok. |
| R-03 | PostGIS etkinliği doğrulanmamış | Coğrafi veri katmanları için spatial query kullanılamıyor | Aşama 3'te kontrol edilecek |
| R-04 | Mahalle GeoJSON dosyaları büyük, lazy loading yok | Harita performansı etkilenebilir | Aşama 3/9'da ele alınacak |
| R-05 | `verify_jwt=false` olan Edge Functions güvenlik riski | Yetkisiz erişim olasılığı | ⏳ MM-04'te per-function review ile ele alınacak |
| R-06 | Guest/Citizen rol ayırımı tamamlanmamış | Vatandaş deneyimi için auth akışı net değil | ✅ MM-02'de çözüldü |
| R-07 | Veri durumu (live/cached/reference/unavailable) standardizasyonu yok | Arayüzde yanlış/gizli bilgi gösterilebilir | Aşama 6'da ele alınacak |
| R-08 | `mock-data-injector` production'da açık | Güvenlik riski (development endpoint) | MM-04'te production'dan kaldırılmalı |
| R-09 | Rate limit in-memory (Edge Function instance başına) | Scale-out'ta paylaşılamaz | Upstash Redis ile dağıtık rate limit planlanmalı |

---

## Yapılan Değişiklikler (Son Commit'ler)

| Commit | Mesaj | Dosyalar |
|--------|-------|----------|
| b0b8e05 | feat(auth): MM-02 Auth/route architecture implementation | `src/hooks/useAuth.tsx`, `src/App.tsx`, `src/components/auth/RouteGuards.tsx`, `src/pages/citizen/*`, `src/pages/admin/*`, `package.json` |
| 5c3bdab | docs(roadmap): Update Phase 1 status — MM-02 complete, ready for MM-03 | `docs/roadmap/*.md` |
| ec3b4d1 | Merge PR #79 — Dynamic import fix | PR #79 files |
| 6e1891a | fix: Replace @/ alias with relative paths in dynamic imports | `src/pages/dashboard/tabContent.tsx`, `src/pages/Index.tsx` |

---

## Test Durumu

- **Typecheck**: ✅ PASS (tsc --noEmit) — MM-02/03 changes included
- **Lint**: ✅ PASS (eslint .)
- **Unit Tests**: 530/531 passing (1 failing - rss-feed-parsing malformed XML warnSpy, pre-existing)
- **Build**: ⚠️ Container ortamında SWC cache hatası (kod değil, ortam)
- **Vercel Preview**: ✅ PR #79 production verified (ec3b4d1)
- **Feature Branch Build**: ✅ MM-02/03 changes typecheck/lint pass

---

## Sonraki Adımlar (Öncelik Sırası)

1. ✅ **MM-01**: Vercel Preview deployment doğrulandı (ec3b4d1)
2. ✅ **MM-02**: Auth/route mimarisi implementasyonu tamamlandı (`feature/mm-2-5-auth-routes` branch)
3. ✅ **MM-03**: Citizen/Analyst/Admin role modeli detaylandırma, RLS denetimi, Edge Function JWT review — `RLS_AUDIT.md` oluşturuldu
4. **MM-04**: RLS ve Edge Function güvenlik denetimi (aksiyon planı uygulama)
   - Supabase Dashboard'da `app.internal_function_secret` ve `app.service_role_key` ayarlarını doğrula
   - Edge Function secret'larını (GEMINI_API_KEY, TOMTOM_API_KEY, vb.) rotation planı oluştur
   - Rate limit'i dağıtık yapıya taşı (Upstash Redis)
   - `mock-data-injector` production'dan kaldır
   - Penetration test / güvenlik taraması planla

---

## Notlar

- Main branch'e doğrudan yazılmamalı; feature branch üzerinden PR açılmalı
- Her görev küçük, geri alınabilir commit'lerle yapılmalı
- Test başarısızsa hata saklanmamalı; düzelt veya blocker olarak kaydet
- Production deploy, migration, veri silme işlemlerinde onay gerekiyor