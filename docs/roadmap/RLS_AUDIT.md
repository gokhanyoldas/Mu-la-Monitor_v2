# RLS Denetim Raporu — Muğla Monitor v2

> **Hazırlanma Tarihi**: 2026-12-08  
> **Branch**: `feature/mm-2-5-rls-security`  
> **Kaynak Migrasyon**: `20261116000001_security_rls_and_functions_hardening.sql`

---

## 📋 Özet

Bu belge, Supabase veritabanındaki tüm tabloların Row Level Security (RLS) politikalarını, Edge Functions'ların `verify_jwt` ayarlarını ve yetkilendirme akışlarını denetler. Amaç: **her tablo ve endpoint için en az yetki prensibini (least privilege)** doğrulamak.

---

## 1. Tablo Bazlı RLS Politika Matrisi

| Tablo | RLS Durumu | Anon Erişimi | Authenticated Erişimi | Service Role | Yazma Yetkisi | Notlar |
|-------|------------|--------------|----------------------|--------------|---------------|--------|
| **alert_events** | ✅ Enabled | SELECT | SELECT | FULL | ❌ (sadece service_role) | Public alert paneli için salt-okunur |
| **anomaly_alerts** | ✅ Enabled | SELECT | SELECT | FULL | ❌ | Anomali tespit sonuçları |
| **job_queue** | ✅ Enabled | ❌ NONE | ❌ NONE | FULL | ✅ (sadece service_role) | Edge Function worker kuyruğu |
| **keyword_volume_snapshots** | ✅ Enabled | SELECT | SELECT | FULL | ❌ | Trend hacim verileri |
| **live_data_cache** | ✅ Enabled | SELECT | SELECT | FULL | ❌ | Canlı veri önbelleği |
| **ai_summaries** | ✅ Enabled | SELECT | SELECT | FULL | ❌ | AI özetleri (günlük cache) |
| **social_posts** | ✅ Enabled | SELECT | SELECT | FULL | ❌ | Sosyal medya gönderileri |
| **social_collection_runs** | ✅ Enabled | SELECT | SELECT | FULL | ❌ | Toplama çalıştırma logları |
| **source_reliability** | ✅ Enabled | SELECT | SELECT | FULL | ❌ | Kaynak güvenilirlik skorları |
| **historical_snapshots** | ✅ Enabled | SELECT | SELECT | FULL | ❌ | Günlük metrik snapshot'ları |
| **districts** | ✅ Enabled | SELECT | SELECT | FULL | ❌ | İlçe referans verisi |
| **protocol_members** | ✅ Enabled | SELECT | SELECT | FULL | ❌ | Protokol üye listesi (412 üye) |
| **protocol_changes** | ✅ Enabled | SELECT | SELECT | FULL | ❌ | Protokol değişiklik logları |
| **incidents** | ✅ Enabled | SELECT | INSERT (auth.uid()) | FULL | ✅ Authenticated | Vatandaş olay bildirimi |
| **monitored_accounts** | ✅ Enabled | SELECT | SELECT | FULL | ✅ admin/analyst | İzlenen hesaplar |
| **news_sources** | ✅ Enabled | SELECT | SELECT | FULL | ✅ admin/analyst | Haber kaynakları |
| **email_alerts** | ✅ Enabled | ❌ NONE | SELECT (owner) | FULL | ✅ Owner | Kullanıcı e-posta abonelikleri |
| **osint_searches** | ✅ Enabled | ❌ NONE | SELECT (owner), DELETE (admin/analyst) | FULL | ✅ Owner | OSINT arama geçmişi |
| **social_trends** | ✅ Enabled | SELECT (user_id IS NULL) | SELECT (owner + system) | FULL | ✅ Owner / admin/analyst (system) | Trend verileri |
| **social_keywords** | ✅ Enabled | SELECT (user_id IS NULL) | SELECT (owner + system) | FULL | ✅ Owner / admin/analyst (system) | Anahtar kelime yönetimi |
| **social_analyses** | ✅ Enabled | ❌ NONE | SELECT/INSERT/UPDATE/DELETE (owner) | FULL | ✅ Owner | Kullanıcı analizleri |
| **user_preferences** | ✅ Enabled | ❌ NONE | SELECT/INSERT/UPDATE/DELETE (owner) | FULL | ✅ Owner | Kullanıcı tercihleri |

### ✅ Doğrulama Notları

1. **Tüm tablolarda RLS ENABLED** — `ALTER TABLE ... ENABLE ROW LEVEL SECURITY` çalıştırılmış
2. **Eski permissive policy'ler temizlenmiş** — `DROP POLICY IF EXISTS` döngüsü ile
3. **Anon yazma erişimi yok** — Tüm tablolarda `REVOKE INSERT, UPDATE, DELETE FROM anon`
4. **Service role tam yetki** — `GRANT ALL ... TO service_role` (cron/worker için)
5. **Rol bazlı yazma** — `admin`/`analyst` rolleri `app_metadata.role` üzerinden kontrol ediliyor

---

## 2. Kullanıcıya Özel Tablolar (Sahiplik Kontrollü)

| Tablo | Sahip Alanı | Policy Mantığı |
|-------|-------------|----------------|
| `social_analyses` | `user_id` | `auth.uid() = user_id` |
| `user_preferences` | `user_id` | `auth.uid() = user_id` |
| `email_alerts` | `user_id` | `auth.uid() = user_id` |
| `osint_searches` | `user_id` | `auth.uid() = user_id` (read), admin/analyst (delete) |
| `social_trends` | `user_id` | `user_id IS NULL OR auth.uid() = user_id` (system + owner) |
| `social_keywords` | `user_id` | `user_id IS NULL OR auth.uid() = user_id` (system + owner) |

> **Not**: `user_id IS NULL` sistem/kamu verilerini ifade eder; herkes okuyabilir, yazma `admin`/`analyst`'e ayrılmıştır.

---

## 3. View Güvenliği

| View | Security Invoker | Anon Grant | Authenticated Grant | Service Role Grant |
|------|------------------|------------|---------------------|-------------------|
| `district_pulse` | ✅ `security_invoker = true` | SELECT | SELECT | SELECT |

> `security_invoker = true` sayesinde view'ı sorgulayan kullanıcının RLS hakları uygulanır (view owner'ın değil).

---

## 4. Edge Function `verify_jwt` Ayarları ve Yetkilendirme Analizi

### Kategori 1: Gerçekten Public (verify_jwt = false ✅ Doğru)

| Fonksiyon | verify_jwt | Gerekçe | İç Yetkilendirme |
|-----------|------------|---------|------------------|
| `public-api` | false | Açık veri API'si | Yok (herkese açık) |
| `municipality-feed` | false | Belediye açık veri | Yok |
| `venue-occupancy` | false | Mekan doluluk verisi | Yok |

### Kategori 2: İç Servis / Cron Çağrıları (verify_jwt = false ✅ Doğru)

Bu fonksiyonlar **tarayıcıdan doğrudan çağrılmaz**, pg_cron / worker tarafından `x-internal-secret` veya `service_role_key` ile çağrılır. `verify_jwt = true` olsaydı Gateway 401 dönerdi.

| Fonksiyon | verify_jwt | İç Auth | Zamanlama |
|-----------|------------|---------|-----------|
| `data-scrape` | false | `authorizeRequest({allowInternal:true})` | */10-30dk cron |
| `reference-data` | false | `authorizeRequest({allowInternal:true})` | */5dk (trafik) + 06:15 |
| `social-collect` | false | `authorizeRequest({allowInternal:true})` | */15dk |
| `transport-scrape` | false | `authorizeRequest({allowInternal:true})` | */30dk (otobüs) + */5dk (uçuş) |
| `executive-report` | false | `authorizeRequest({allowInternal:true})` | 07:00 günlük |
| `protocol-scrape` | false | `authorizeRequest({allowInternal:true})` | 05:17 günlük |
| `news-scrape` | false | `authorizeRequest({allowInternal:true})` | */15dk |
| `spike-scan` | false | `authorizeRequest({allowInternal:true})` | */10dk |
| `anomaly-scan` | false | `authorizeRequest({allowInternal:true})` | */15dk |
| `tourism-data-checker` | false | `authorizeRequest({allowInternal:true})` | Pzt 06:33 |
| `traffic-teyit` | false | `authorizeRequest({allowInternal:true})` | */15dk |
| `job-worker` | false | `authorizeRequest({allowInternal:true})` | */2dk |
| `twitter-collect` | false | `authorizeRequest({allowInternal:true})` | */15dk |
| `email-alerts-ingest` | false | `authorizeRequest({allowInternal:true})` | Event-driven |
| `social-cron` | false | `authorizeRequest({allowInternal:true})` | */15dk |

### Kategori 3: Kullanıcı Oturumu / AI Endpoint'leri (verify_jwt = true/false Karışık)

| Fonksiyon | verify_jwt | Gerekçe | Yetkilendirme |
|-----------|------------|---------|---------------|
| `social-analyze` | **true** | Maliyetli AI (HuggingFace), rate limit | `authorizeRequest({allowUser:true, allowInternal:true})` |
| `city-briefing` | **true** | Maliyetli AI (Gemini), kişisel | `authorizeRequest({allowUser:true, allowInternal:true})` |
| `osint-lookup` | **true** | Maliyetli arama, rate limit | `authorizeRequest({allowUser:true, allowInternal:true})` |
| `ai-summary` | false | Cron da çağırır, kullanıcı da | `authorizeRequest({allowInternal:true, allowUser:true})` |
| `dispatch-digest` | false | Cron + Telegram webhook | `authorizeRequest({allowInternal:true})` + Telegram secret |
| `telegram-webhook` | false | Telegram secret token doğrulama | Telegram secret ile doğrulama |
| `mock-data-injector` | false | Sadece geliştirme/test | `verifyInternalServiceRequest` |

### ⚠️ İnceleme Gerekenler (DEC-009 kapsamında)

1. **`ai-summary`**: `verify_jwt = false` ama `allowUser: true` — cron ve kullanıcı karışık. **Korunuyor** çünkü `verifyUserRequest` anon key'i reddeder.
2. **`dispatch-digest`**: `verify_jwt = false` — cron ve Telegram webhook. **Korunuyor** çünkü Telegram secret token doğrulaması yapılır.
3. **`mock-data-injector`**: Development only — production'da devre dışı bırakılmalı veya IP kısıtlaması eklenmeli.

---

## 5. JWT / Rol / Service Secret Kontrol Matrisi

### auth.ts — Merkezi Yetkilendirme Mantığı

| Kontrol | Yöntem | Güvenlik |
|---------|--------|----------|
| **Internal Service** | `verifyInternalServiceRequest()` | `x-internal-secret` / `x-cron-secret` / Bearer `service_role_key` / `SUPABASE_SECRET_KEY` — **anon key reddedilir** |
| **Kullanıcı JWT** | `verifyUserRequest()` | Supabase Auth `getUser()` — **anon key reddedilir**, rol **sadece `app_metadata.role`**'dan okunur |
| **Rol Kontrolü** | `authorizeRequest({allowedRoles})` | `['admin', 'analyst']` gibi listelerle kısıtlama |
| **Rate Limit** | `checkRateLimit(bucketKey)` | Sliding window, in-memory (Edge Function instance başına) |

### Secret Yönetimi

| Secret | Kullanım Alanı | Kim Erişebilir |
|--------|----------------|----------------|
| `INTERNAL_FUNCTION_SECRET` / `CRON_SECRET` | pg_cron → Edge Function `x-internal-secret` header | Sadece cron job'ları (veritabanı içinde) |
| `SUPABASE_SERVICE_ROLE_KEY` | pg_cron → Edge Function `Authorization: Bearer` | Sadece cron job'ları |
| `SUPABASE_ANON_KEY` | Frontend → Supabase client | Herkes (public) — **iç servis olarak KABUL EDİLMEZ** |
| `SUPABASE_SECRET_KEY` | Alternatif service key | Sadece iç servisler |
| `GEMINI_API_KEY` | AI özetleri (ai-summary, city-briefing) | Sadece ilgili Edge Function'lar |
| `TOMTOM_API_KEY` | Trafik yoğunluğu (reference-data) | Sadece reference-data |
| `TELEGRAM_BOT_TOKEN` | Telegram webhook / digest | Sadece dispatch-digest, telegram-webhook |

### pg_cron Yetkilendirme (Migrasyondan)

Tüm cron job'ları **hem** `x-internal-secret` **hem** `Authorization: Bearer <service_role_key>` gönderir:

```sql
headers := jsonb_build_object(
  'Content-Type', 'application/json',
  'x-internal-secret', current_setting('app.internal_function_secret', true),
  'Authorization', 'Bearer ' || current_setting('app.service_role_key', true)
)
```

> **Güvenlik**: `app.internal_function_secret` ve `app.service_role_key` Supabase Vault / Dashboard Settings → Database → Configuration içinde `postgresql.conf` equivalents olarak ayarlanır.

---

## 6. Frontend ↔ Backend Yetki Eşleşmesi (MM-02 Sonrası)

| Frontend Rota | Gerekli Rol | Backend RLS / EF Erişimi |
|---------------|-------------|--------------------------|
| `/` (anasayfa) | guest | Public tablolar (alert_events, live_data_cache, social_posts, vb.) |
| `/ilce/:ilceId` | guest | districts, live_data_cache, district_pulse view |
| `/uyari/*` | guest | alert_events, anomaly_alerts |
| `/profil` | citizen | user_preferences (owner), email_alerts (owner) |
| `/bildirimler` | citizen | email_alerts (owner) |
| `/kayitli-yerler` | citizen | user_preferences (owner) |
| `/sosyal-istihbarat` | citizen | social_posts (read), social_trends (read), social_keywords (read) |
| `/osint` | citizen | osint_searches (owner), osint-lookup EF (auth required) |
| `/yonetim` | analyst/admin | monitored_accounts (write), news_sources (write), job_queue (via EF) |
| `/yonetim/harita` | analyst/admin | Tüm public tablolar + live_data_cache write (via EF) |
| `/yonetim/veri-kalitesi` | analyst/admin | source_reliability, live_data_cache metadata |

---

## 7. Açık Riskler ve Aksiyon Önerileri

| Risk | Öncelik | Açıklama | Önerilen Aksiyon |
|------|---------|----------|------------------|
| `mock-data-injector` production'da açık | 🟡 Orta | `verify_jwt = false`, sadece `verifyInternalServiceRequest` koruyor | Production env'den kaldır veya IP allowlist ekle |
| Rate limit in-memory (Edge Function instance başına) | 🟢 Düşük | Scale-out'ta paylaşılamaz | Upstash Redis / Supabase Realtime ile dağıtık rate limit |
| `ai-summary` hem cron hem kullanıcı çağırıyor | 🟢 Düşük | `verify_jwt = false` ama `verifyUserRequest` anon key'i reddediyor | Dokümantasyon yeterli, kod güvende |
| `social-analyze` / `city-briefing` / `osint-lookup` `verify_jwt = true` | ✅ İyi | Gateway seviyesinde JWT zorunlu | Mevcut durum koruyucu |
| `user_preferences` tablosu `citizen` rolü için yazılabilir mi? | 🟢 Düşük | RLS `auth.uid() = user_id` — evet yazılabilir | Frontend ProfilePage zaten bunu kullanıyor |
| `incidents` tablosuna `citizen` ekleyebiliyor mu? | ✅ İyi | Policy: `authenticated` INSERT | Vatandaş bildirimi için doğru |

---

## 8. Onay ve Sonraki Adımlar

### ✅ Tamamlanan (Bu Denetim)
- [x] Tüm tablolar RLS enabled
- [x] Anon yazma erişimi yok
- [x] Service role tam yetki (cron/worker için)
- [x] Rol bazlı yazma (admin/analyst) `app_metadata.role` ile
- [x] Kullanıcıya özel tablolarda sahiplik kontrolü
- [x] `district_pulse` view `security_invoker = true`
- [x] pg_cron job'ları `x-internal-secret` + `service_role_key` ile
- [x] Edge Function `verify_jwt` per-fonksiyon inceleme
- [x] `authorizeRequest` merkezi yetkilendirme mantığı doğrulandı
- [x] Frontend route guard'ları (MM-02) ile backend RLS eşleşmesi kontrol edildi

### 📋 Sonraki (MM-04)
- [ ] Supabase Dashboard'da `app.internal_function_secret` ve `app.service_role_key` ayarlarını doğrula
- [ ] Edge Function secret'larını (GEMINI_API_KEY, TOMTOM_API_KEY, vb.) rotation planı oluştur
- [ ] Rate limit'i dağıtık yapıya taşı (Upstash Redis)
- [ ] `mock-data-injector` production'dan kaldır
- [ ] Penetration test / güvenlik taraması planla

---

## 9. Referanslar

- **Migrasyon**: `supabase/migrations/20261116000001_security_rls_and_functions_hardening.sql`
- **Edge Function Auth**: `supabase/functions/_shared/auth.ts`
- **Supabase Config**: `supabase/config.toml` (verify_jwt ayarları)
- **Frontend Auth**: `src/hooks/useAuth.tsx`, `src/components/auth/RouteGuards.tsx`
- **Karar Kayıtları**: `docs/roadmap/DECISIONS.md` (DEC-009: verify_jwt per-function review)