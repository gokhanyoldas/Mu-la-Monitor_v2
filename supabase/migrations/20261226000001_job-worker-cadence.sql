-- ═══════════════════════════════════════════════════════════════════════════
-- Muğla Monitör — job-worker kadranı ve twitter_fetch gate (free tier)
--
-- Önce: */2 (günde ~720 çağrı). job_worker yalnızca job_queue'daki
-- twitter_fetch işlerini işliyordu; twitter-collect ise cron'a bağlı değil ve
-- TWITTER_LIVE_ENABLED=1 olmadan çalışmıyor. Yani */2, boş kuyrukta bile
-- günde ~720 Edge Function çağrısı (aylık ~21.600) yakıyordu.
--
-- Bu migration:
--   1) job-worker'ı */10'a alır (günde ~144, ~576/ay tasarruf).
--   2) twitter_fetch işlerini kapatmak için TWITTER_LIVE_ENABLED=1 kontrolünü
--      job-worker koduna ekler (kapatıksa iş "skipped" olarak kapanır, 429
--      yeniden kuyruğa yazılmaz).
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
    raise notice 'pg_cron yok; job-worker kadanı güncellenmedi.';
    return;
  end if;

  perform cron.unschedule(jobid)
    from cron.job
   where jobname = 'job-worker';

  perform cron.schedule('job-worker', '*/10 * * * *', format(
    $j$select net.http_post(url := %L || '/job-worker', headers := %s, body := '{}'::jsonb);$j$,
    v_url, v_auth));
end $cron$;