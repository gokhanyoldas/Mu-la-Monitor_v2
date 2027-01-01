-- ═══════════════════════════════════════════════════════════════════════════
-- Muğla Monitör — Collector cron onarımı (P0)
--
-- Amaç: (1) energy_outages (ADM Elektrik) için data-scrape cron job'u eklendi
--       (TTL 30 dk ile uyumlu, 15 dk'lık tetikleme);
--       (2) uçuşlar için transport-scrape {"type":"flights","source":"adbs"}
--       cron job'u eklendi (adsb.fi ADS-B, free, key gerekmez);
--       (3) mevcut pipeline job'ları (news-scrape batch, data-scrape katmanları,
--           reference/traffic, bus, job-worker vb.) yeniden tanımlanıyor —
--           böylece "revive" deseninin sabit URL + Vault secret kalıntısı korunur.
-- Bu migration mevcut job adlarını replace eder (idempotent).
-- ═══════════════════════════════════════════════════════════════════════════

do $cron$
declare
  v_url  constant text := 'https://ntheudveohozxdjgcvif.supabase.co/functions/v1';
  v_auth constant text := $h$jsonb_build_object(
      'Content-Type', 'application/json',
      'x-internal-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'INTERNAL_FUNCTION_SECRET'),
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'INTERNAL_FUNCTION_SECRET')
    )$h$;
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    raise notice 'pg_cron yok; pipeline job''ları kurulmadı.';
    return;
  end if;

  -- Eski/bozuk job'ları temizle (idempotent; ayrıca kasıtlı kaldırılanları da
  -- garanti altına al: social-cron-job = social-collect ile çakışır,
  -- twitter-collect = free-tier geçişinde kaldırıldı).
  perform cron.unschedule(jobid)
    from cron.job
   where jobname in (
     'news-scrape', 'news-scrape-a', 'news-scrape-b', 'news-scrape-c', 'news-scrape-d',
     'refresh-live-fast', 'refresh-live-medium', 'refresh-live-slow', 'refresh-reference',
     'refresh-traffic-live', 'traffic-verify', 'refresh-bus',
     'job-worker', 'spike-scan', 'executive-report', 'protocol-scrape',
     'tourism-data-checker', 'anomaly-scan-job', 'ai-pulse-job', 'ai-summary-job',
     'social-cron-job', 'twitter-collect',
     'refresh-outages', 'refresh-flights'
   );

  -- ▼ Haber kazıma: ~43 kaynak 4 gruba bölünmüş (A/B/C/D). Her kaynak yine
  --   ~15 dk'da bir taranır ama her çağrı yalnızca ~11 kaynak işler (duvar-saati
  --   zaman aşımını önler). Turlar 0/3/7/11. dakikaya kaydırılmıştır.
  perform cron.schedule('news-scrape-a', '0-59/15 * * * *', format(
    $j$select net.http_post(url := %L || '/news-scrape?batch=A', headers := %s, body := '{}'::jsonb);$j$,
    v_url, v_auth));

  perform cron.schedule('news-scrape-b', '3-59/15 * * * *', format(
    $j$select net.http_post(url := %L || '/news-scrape?batch=B', headers := %s, body := '{}'::jsonb);$j$,
    v_url, v_auth));

  perform cron.schedule('news-scrape-c', '7-59/15 * * * *', format(
    $j$select net.http_post(url := %L || '/news-scrape?batch=C', headers := %s, body := '{}'::jsonb);$j$,
    v_url, v_auth));

  perform cron.schedule('news-scrape-d', '11-59/15 * * * *', format(
    $j$select net.http_post(url := %L || '/news-scrape?batch=D', headers := %s, body := '{}'::jsonb);$j$,
    v_url, v_auth));

  -- ▼ Hızlı katman (10 dk): hava, hava kalitesi, deprem
  perform cron.schedule('refresh-live-fast', '2-59/10 * * * *', format(
    $j$
    select net.http_post(url := %L || '/data-scrape', headers := %s, body := '{"type":"weather"}'::jsonb);
    select net.http_post(url := %L || '/data-scrape', headers := %s, body := '{"type":"air_quality"}'::jsonb);
    select net.http_post(url := %L || '/data-scrape', headers := %s, body := '{"type":"earthquakes"}'::jsonb);
    $j$,
    v_url, v_auth, v_url, v_auth, v_url, v_auth));

  -- ▼ Orta katman (30 dk): ekonomi, haber, trend, yol çalışması, enerji kesintileri.
  --   NOT: trafik yoğunluğu (reference-data traffic_density) buradan ÇIKARILDI;
  --   onu 5 dk'lık refresh-traffic-live job'ı zaten tazeliyor (çakışma önlendi).
  perform cron.schedule('refresh-live-medium', '16-59/30 * * * *', format(
    $j$
    select net.http_post(url := %L || '/data-scrape', headers := %s, body := '{"type":"economy"}'::jsonb);
    select net.http_post(url := %L || '/data-scrape', headers := %s, body := '{"type":"news"}'::jsonb);
    select net.http_post(url := %L || '/data-scrape', headers := %s, body := '{"type":"trends"}'::jsonb);
    select net.http_post(url := %L || '/data-scrape', headers := %s, body := '{"type":"road_works"}'::jsonb);
    select net.http_post(url := %L || '/data-scrape', headers := %s, body := '{"type":"energy_outages"}'::jsonb);
    $j$,
    v_url, v_auth, v_url, v_auth, v_url, v_auth, v_url, v_auth, v_url, v_auth));

  -- ▼ Yavaş katman (6 saatte bir): baraj, turizm, enerji, emlak
  perform cron.schedule('refresh-live-slow', '7 */6 * * *', format(
    $j$
    select net.http_post(url := %L || '/data-scrape', headers := %s, body := '{"type":"dams"}'::jsonb);
    select net.http_post(url := %L || '/data-scrape', headers := %s, body := '{"type":"tourism"}'::jsonb);
    select net.http_post(url := %L || '/data-scrape', headers := %s, body := '{"type":"energy"}'::jsonb);
    select net.http_post(url := %L || '/data-scrape', headers := %s, body := '{"type":"real_estate"}'::jsonb);
    $j$,
    v_url, v_auth, v_url, v_auth, v_url, v_auth, v_url, v_auth));

  -- ▼ Referans katman (günde bir 06:15): demografi, eğitim, sağlık vb.
  perform cron.schedule('refresh-reference', '15 6 * * *', format(
    $j$select net.http_post(
         url := %L || '/reference-data',
         headers := %s,
         body := jsonb_build_object('type', t.type)
       )
       from (values
         ('demographics'), ('education'), ('health'), ('agriculture'),
         ('gastronomy'), ('budget'), ('culture'), ('life_quality')
       ) as t(type);$j$,
    v_url, v_auth));

  -- ▼ Canlı trafik yoğunluğu (5 dk): TomTom → live_data_cache
  perform cron.schedule('refresh-traffic-live', '*/5 * * * *', format(
    $j$select net.http_post(url := %L || '/reference-data', headers := %s, body := '{"type":"traffic_density"}'::jsonb);$j$,
    v_url, v_auth));

  -- ▼ Trafik basın/AI teyidi (15 dk, 9. dakikaya kaydırılmış)
  perform cron.schedule('traffic-verify', '9-59/15 * * * *', format(
    $j$select net.http_post(url := %L || '/traffic-teyit', headers := %s, body := '{}'::jsonb);$j$,
    v_url, v_auth));

  -- ▼ Şehirlerarası otobüs seferleri (30 dk)
  perform cron.schedule('refresh-bus', '*/30 * * * *', format(
    $j$select net.http_post(url := %L || '/transport-scrape', headers := %s, body := '{"type":"bus"}'::jsonb);$j$,
    v_url, v_auth));

  -- ▼ İş kuyruğu işleyici (2 dk)
  perform cron.schedule('job-worker', '*/2 * * * *', format(
    $j$select net.http_post(url := %L || '/job-worker', headers := %s, body := '{}'::jsonb);$j$,
    v_url, v_auth));

  -- ▼ Kelime hacmi sıçrama taraması (10 dk)
  perform cron.schedule('spike-scan', '5-59/10 * * * *', format(
    $j$select net.http_post(url := %L || '/spike-scan', headers := %s, body := '{}'::jsonb);$j$,
    v_url, v_auth));

  -- ▼ Anomali taraması (15 dk, 13. dakikaya kaydırılmış)
  perform cron.schedule('anomaly-scan-job', '13-59/15 * * * *', format(
    $j$select net.http_post(url := %L || '/anomaly-scan', headers := %s, body := '{}'::jsonb);$j$,
    v_url, v_auth));

  -- ▼ Günlük yönetici özeti (07:00)
  perform cron.schedule('executive-report', '0 7 * * *', format(
    $j$select net.http_post(url := %L || '/executive-report', headers := %s, body := '{}'::jsonb);$j$,
    v_url, v_auth));

  -- ▼ Protokol listesi kazıma (günde bir 05:17)
  perform cron.schedule('protocol-scrape', '17 5 * * *', format(
    $j$select net.http_post(url := %L || '/protocol-scrape', headers := %s, body := '{}'::jsonb);$j$,
    v_url, v_auth));

  -- ▼ Turizm veri kontrolü (Pazartesi 06:33)
  perform cron.schedule('tourism-data-checker', '33 6 * * 1', format(
    $j$select net.http_post(url := %L || '/tourism-data-checker', headers := %s, body := '{}'::jsonb);$j$,
    v_url, v_auth));

  -- ▼ Şehir Nabzı AI özeti (6 saatte bir, 05. dakika)
  perform cron.schedule('ai-pulse-job', '5 */6 * * *', format(
    $j$select net.http_post(url := %L || '/ai-summary', headers := %s, body := '{"type":"pulse"}'::jsonb);$j$,
    v_url, v_auth));

  -- ▼ Günlük AI özeti (6 saatte bir, 35. dakika — ai-pulse ile çakışmaz)
  perform cron.schedule('ai-summary-job', '35 */6 * * *', format(
    $j$select net.http_post(url := %L || '/ai-summary', headers := %s, body := '{"type":"daily"}'::jsonb);$j$,
    v_url, v_auth));

  -- ADM elektrik kesintileri (15 dk): data-scrape energy_outages
  perform cron.schedule('refresh-outages', '0-59/15 * * * *', format(
    $j$select net.http_post(url := %L || '/data-scrape', headers := %s, body := '{"type":"energy_outages"}'::jsonb);$j$,
    v_url, v_auth));

  -- Uçuşlar (15 dk): transport-scrape adsb (Firecrawl key gerekmez, free)
  perform cron.schedule('refresh-flights', '*/15 * * * *', format(
    $j$select net.http_post(url := %L || '/transport-scrape', headers := %s, body := '{"type":"flights","source":"adsb"}'::jsonb);$j$,
    v_url, v_auth));
end
$cron$;
