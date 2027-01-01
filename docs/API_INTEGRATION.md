# Muğla Monitor — API Integration Guide

Real data sources powering each dashboard section.
All APIs used here are **free** (no paid tier required).

---

## Free APIs Used

| Category | API / Source | Key Required? | Endpoint |
|----------|-------------|---------------|----------|
| **Weather** | Open-Meteo | ❌ No | `api.open-meteo.com/v1/forecast` |
| **Air Quality** | Open-Meteo AQ | ❌ No | `air-quality-api.open-meteo.com/v1/air-quality` |
| **Earthquakes** | USGS | ❌ No | `earthquake.usgs.gov/fdsnws/event/1/query` |
| **Exchange Rates** | Frankfurter (ECB) | ❌ No | `api.frankfurter.app/latest` |
| **News & Trends** | Google News RSS | ❌ No | `news.google.com/rss/search?q=Muğla&hl=tr` |
| **Dams** | DSİ — Seasonal Model | ❌ N/A | Static (no free RT API) |
| **Tourism** | TÜİK / KTB Static | ❌ N/A | Static (quarterly update) |
| **Demographics** | TÜİK ADNKS 2023 | ❌ N/A | Static |
| **Budget** | Belediye Bütçe Raporu | ❌ N/A | Static (annual update) |

---

## Edge Functions

### `data-scrape` — Real-time Data
Handles: `weather`, `air_quality`, `earthquakes`, `economy`, `news`, `trends`,
`dams`, `tourism`, `energy`, `real_estate`, `road_works`

### `reference-data` — Semi-static Reference Data
Handles: `demographics`, `education`, `health`, `agriculture`, `traffic_density`,
`gastronomy`, `budget`, `culture`, `life_quality`

---

## Deploying Edge Functions

```bash
# Install Supabase CLI
npm install -g supabase

# Login
supabase login

# Link project
supabase link --project-ref ntheudveohozxdjgcvif

# Deploy all functions
supabase functions deploy data-scrape
supabase functions deploy reference-data
```

---

## Future Upgrades (Free Tier)

| Feature | API | Notes |
|---------|-----|-------|
| Better Air Quality | WAQI / aqicn.org | Free token from aqicn.org/data-platform/token |
| Real-time Traffic | OpenStreetMap Overpass | Free, no key |
| Social Monitoring | RSS + Nitter | No API key |
| Weather Radar | Open-Meteo | Already integrated |
| Wildfire Risk | NASA FIRMS | Free API key |

---

## CORS Configuration
All edge functions return:
```
Access-Control-Allow-Origin: *
```
This allows the Vite dev server and production frontend to call them directly.

---

## Data Update Frequency

| Type | Refresh Interval | Method |
|------|-----------------|--------|
| Weather | 10 min | pg_cron → live_data_cache → Realtime push |
| Air Quality | 20 min | pg_cron → live_data_cache → Realtime push |
| Earthquakes | 5-10 min | pg_cron → live_data_cache → Realtime push |
| Economy | 30 min | pg_cron → live_data_cache |
| News | 15 min | pg_cron → live_data_cache |
| Dams / Tourism / Energy | 6 h | pg_cron → live_data_cache |
| Demographics / Budget | 24 h | pg_cron → live_data_cache |
| Anomaly scan | 15 min | pg_cron → anomaly-scan → anomaly_alerts |
| AI Şehir Nabzı | 6 h | pg_cron → ai-summary (pulse) → ai_summaries |
| Historical snapshot | Daily 23:55 | capture_daily_snapshot() → historical_snapshots |

---

## Yaşayan Veri Hattı (Live Pipeline)

`20260820000001_live_pipeline.sql` migration'ı ile kurulan mimari:

```
pg_cron ──► Edge Functions ──► live_data_cache ──► Realtime ──► React Query cache
                 │                                        (useLiveData push)
                 ├──► alert_events ──────────────► RealtimeAlertBanner
                 └──► anomaly-scan ─► anomaly_alerts ─► intelligenceHub ─► AnomalyPanel
```

### Bileşenler

1. **`live_data_cache`** — Kalıcı önbellek. Edge function'lar her başarılı çekimden
   sonra buraya yazar; upstream API çökerse son iyi veri `stale: true` ile sunulur.
   Frontend, edge function'a ulaşamazsa doğrudan bu tablodan okur.
2. **`alert_events`** — Kalıcı kritik olay akışı. `data-scrape` yeni M≥4 depremleri,
   `anomaly-scan` kritik anomalileri buraya yazar. Realtime ile anında banner'a düşer.
3. **`anomaly_alerts`** — `anomaly-scan` edge function'ının çıktısı. Güncel değerler
   7 günlük `historical_snapshots` baseline'ı ile karşılaştırılır; her
   `category+metric_key` için tek aktif kayıt tutulur (upsert). Artık geçerli
   olmayan anomaliler otomatik `is_active=false` yapılır.
4. **`capture_daily_snapshot()`** — Günlük 23:55'te cache'teki metrikleri
   `historical_snapshots`'a işler; bu tablo anomali baseline'ını ve
   tarihsel karşılaştırmayı besler.
5. **AI "Şehir Nabzı" (`pulse`)** — `ai-summary` fonksiyonunun yeni tipi.
   Tüm canlı katmanları (hava, deprem, ekonomi, haber, sosyal) birleştirip
   6 saatte bir Gemini ile brifing üretir. Ana sayfadaki `AISummaryCard type="pulse"`
   kartında gösterilir.

### Realtime Publication

`live_data_cache`, `alert_events`, `anomaly_alerts` ve `ai_summaries` tabloları
`supabase_realtime` publication'ına eklenir (migration bunu idempotent yapar).

### Zamanlayıcı (pg_cron)

Tüm tetikleyiciler Supabase `pg_cron` job'larından gelir
(`supabase/migrations/*cron*.sql`; hardcoded proje URL + Vault secret
`INTERNAL_FUNCTION_SECRET` deseni — `app.*` GUC deseni kaldırıldı).

Özet (sınırlı, ücretsiz):

- `news-scrape` a/b/c/d: her 15 dk (staggered 0/3/7/11)
- `data-scrape` hızlı katman: her 10 dk (weather, air_quality, earthquakes)
- `data-scrape` orta katman: her 30 dk (economy, news, trends, road_works, energy_outages)
- `data-scrape` yavaş katman: her 6 saat (dams, tourism, energy, real_estate)
- `reference-data` trafik yoğunluğu: her 5 dk; sosyal toplama: her 15 dk
- `transport-scrape` bus: her 30 dk; uçuşlar (adsb): her 15 dk
- `spike-scan` / `anomaly-scan` / `traffic-verify` / `job-worker`: ayrı
  dakika dilimleri; `executive-report` 07:00, `protocol-scrape` 05:17

Not: Bu doküman, pg_cron yok iken çalışan bir GitHub Actions
`data-pipeline.yml` workflow'ı varsayar; repo'da böyle bir workflow
mevcut değildir (yalnızca test ve güvenlik workflow'ları vardır).
