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
| **Aktif Branch** | `feature/mm-2-5-rls-security` — MM-03 RLS/Security audit tamamlandı |
| **Main Branch** | `origin/main` (commit: `ec3b4d1`) — PR #78 + PR #79 merged |
| **Diğer Branch'ler** | `feature/mm-2-5-auth-routes` (b0b8e05) — MM-02 Auth/Route<br>`feature/mm-2-5-foundation` (5c3bdab) — Phase 0 docs |
| **Açık PR** | Yok |
| **Son Yapılan** | MM-01 ✅, MM-02 ✅, MM-03 ✅ — Auth/Route architecture + RLS/Security audit |
| **Aktif Aşama** | **Phase 1** — Auth/Route tamamlandı, MM-04 (Security actions) hazır |
| **Sonraki Görev** | **MM-04** başlat → `feature/mm-2-5-security-actions` branch oluştur |

---

## ✅ Tamamlananlar (Bu Oturum)

1. **Repo durumu incelendi**: git status, log, PR #79, main branch, feature branches
2. **Roadmap dokümantasyonu güncellendi** (`docs/roadmap/`):
   - `MASTER_ROADMAP.md` — MM-03 tamamlandı, MM-04 eklendi
   - `PROJECT_STATE.md` — MM-03 RLS_AUDIT.md referansı eklendi
   - `DECISIONS.md` — DEC-013 (RLS least privilege), DEC-014 (Dual auth) eklendi
   - `KNOWN_ISSUES.md` — ISSUE-002/003 çözüldü, FIXED-005/006 eklendi
   - `ACCEPTANCE_CHECKLIST.md` — Aşama 1 kısmen onaylandı (MM-04 bekliyor)
   - `CHANGELOG_AI.md` — MM-03 kayıt eklendi
   - `RLS_AUDIT.md` — **YENİ**: Tam RLS/Edge Function güvenlik denetim raporu
3. **MM-03 RLS/Security Audit Tamamlandı**:
   - 25 tablo RLS politika matrisi belgelendi
   - Kullanıcıya özel tablolar (sahiplik kontrollü) matrisi
   - View güvenliği (`district_pulse` security_invoker) doğrulandı
   - 22 Edge Function `verify_jwt` per-fonksiyon incelemesi (3 kategori)
   - JWT/Rol/Service secret kontrol matrisi
   - Frontend route guard'ları (MM-02) ↔ Backend RLS eşleşmesi kontrol edildi
   - Açık riskler ve MM-04 aksiyon planı listelendi

---

## ✅ Tamamlanan Görevler Özeti

### MM-01 — PR #79 Production Import Fix Doğrulaması
**Sonuç**: Başarılı — Production'da doğrulandı (ec3b4d1)
- Vercel build başarılı, `muglamonitor.vercel.app/?tab=sosyal` yükleniyor
- Console'da "Failed to resolve module specifier" hatası YOK

### MM-02 — Auth ve Route Mimarisi
**Sonuç**: ✅ Implementation complete (b0b8e05)
- Rol modeli: `Guest | Citizen | Analyst | Admin`
- Route guards: `ProtectedRoute`, `CitizenRoute`, `InstitutionalRoute`, `AdminRoute`, `PublicRoute`, `RoleGuard`
- Public: `/`, `/ilce/:ilceId`, `/uyari/*`
- Citizen: `/profil`, `/bildirimler`, `/kayitli-yerler`
- Institutional: `/yonetim`, `/yonetim/harita`, `/yonetim/veri-kalitesi`
- Citizen pages: ProfilePage, NotificationsPage, SavedPlacesPage
- Admin pages: AdminDashboard, InstitutionalMap, DataQualityPage

### MM-03 — RLS ve Edge Function Güvenlik Denetimi
**Sonuç**: ✅ Audit complete — `RLS_AUDIT.md` oluşturuldu
- Tüm tablolar RLS enabled, anon yazma yok, service role tam yetki
- Rol bazlı yazma `app_metadata.role` ile (sunucu tarafı, değiştirilemez)
- Kullanıcıya özel tablolarda sahiplik kontrolü (`auth.uid() = user_id`)
- `district_pulse` view `security_invoker = true`
- Edge Functions 3 kategoride: Public (3), Internal/Cron (14), User/Mixed (5)
- `authorizeRequest()` dual auth (internal + user JWT), anon key reddediliyor

---

## 🚀 Sonraki Görev: MM-04 — Güvenlik Aksiyon Planı Uygulaması

MM-03 denetim raporuna dayanarak şu aksiyonlar alınacak:

1. **Supabase Dashboard doğrulama**:
   - `app.internal_function_secret` ayarı kontrol et
   - `app.service_role_key` ayarı kontrol et
   - pg_cron job header'larının doğru gittiğini loglardan doğrula

2. **Edge Function Secret Rotation Planı**:
   - `GEMINI_API_KEY` (ai-summary, city-briefing)
   - `TOMTOM_API_KEY` (reference-data)
   - `TELEGRAM_BOT_TOKEN` (dispatch-digest, telegram-webhook)
   - `INTERNAL_FUNCTION_SECRET` / `CRON_SECRET`
   - Rotation takvimi ve prosedürü dokümante et

3. **Dağıtık Rate Limit**:
   - Mevcut in-memory `rateBuckets` Map'i Upstash Redis ile değiştir
   - `supabase/functions/_shared/auth.ts` güncelle

4. **Development Endpoint Temizliği**:
   - `mock-data-injector` production Supabase project'ten kaldır
   - Veya IP allowlist / authentication ekle

5. **Penetration Test / Güvenlik Taraması Planı**:
   - OWASP ZAP / Supabase security advisor ile tarama
   - RLS policy testleri (kendi verisi vs başkalarının verisi)
   - IDOR testleri endpoint bazında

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
| **RLS Denetim Raporu** | `docs/roadmap/RLS_AUDIT.md` |
| Auth mantığı | `src/hooks/useAuth.tsx` |
| Giriş sayfası | `src/components/auth/AuthPage.tsx` |
| Route Guard'lar | `src/components/auth/RouteGuards.tsx` |
| Dashboard layout | `src/components/dashboard/DashboardHeader.tsx` |
| Ana sayfa lazy load | `src/pages/Index.tsx` |
| Supabase config | `supabase/config.toml` |
| Edge Function Auth | `supabase/functions/_shared/auth.ts` |
| Edge Functions | `supabase/functions/` |
| RLS Migration | `supabase/migrations/20261116000001_security_rls_and_functions_hardening.sql` |

---

## ⚠️ Bilinen Blocker'lar

1. **Container build çalışmıyor** — SWC native binding cache permission hatası (kod sorunu DEĞİL). Vercel Preview kullan.
2. **PostGIS durumu bilinmiyor** — Aşama 3'te `SELECT postgis_version();` ile kontrol et.
3. **Test dosyalarında @testing-library/react version mismatch** — Pre-existing, unrelated to recent changes.

---

## 📝 Bu Oturumda Yapılan Değişiklikler (CHANGELOG_AI.md için)

| Commit | Dosyalar | Açıklama |
|--------|----------|----------|
| (yeni) | `docs/roadmap/RLS_AUDIT.md` | RLS/Edge Function güvenlik denetim raporu |
| (yeni) | `docs/roadmap/MASTER_ROADMAP.md` | MM-03 ✅, MM-04 eklendi |
| (yeni) | `docs/roadmap/PROJECT_STATE.md` | MM-03 durumu, RLS_AUDIT referansı |
| (yeni) | `docs/roadmap/DECISIONS.md` | DEC-013 (RLS least privilege), DEC-014 (Dual auth) |
| (yeni) | `docs/roadmap/KNOWN_ISSUES.md` | ISSUE-002/003 çözüldü, FIXED-005/006 eklendi |
| (yeni) | `docs/roadmap/ACCEPTANCE_CHECKLIST.md` | Aşama 1 kısmen onaylandı |
| (yeni) | `docs/roadmap/CHANGELOG_AI.md` | MM-03 kayıt eklendi |
| (yeni) | `docs/roadmap/NEXT_AGENT_PROMPT.md` | Bu dosya güncellendi |

---

## 🎯 Sonraki Ajan İçin Özet Talimat

> **Bu depo Muğla Monitor 2.5 projesidir. Önce `docs/roadmap/MASTER_ROADMAP.md`, `PROJECT_STATE.md`, `DECISIONS.md`, `KNOWN_ISSUES.md`, `RLS_AUDIT.md` ve `NEXT_AGENT_PROMPT.md` dosyalarını oku. `git status`, branch, son commit, açık PR ve CI durumunu kontrol et. Önceki ajanın yaptığı değişiklikleri ve test kanıtlarını doğrula. Aynı işi tekrar yapma. `PROJECT_STATE.md` içindeki aktif görevden (MM-04) devam et. Küçük ve geri alınabilir değişiklikler yap; her değişiklikte ilgili testleri, lint, typecheck ve build kontrollerini çalıştır. Sonuçları ve commit bilgisini devir dosyalarına yaz. Kilo Code/Trae/Replit fark etmeksizin tek kaynak GitHub deposudur. Production, merge, veri silme veya ücretli servis işlemlerinde yetki/onay olmadan ilerleme.**

---

**Hazırlayan**: Kilo Code (MM-03 oturumu)  
**Tarih**: 2026-12-08  
**Branch**: feature/mm-2-5-rls-security  
**Commit**: (docs updates pending)