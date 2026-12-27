-- refresh-traffic-live cron'un YALNIZCA zamanlamasını günceller (cron GMT).
-- 30 dakikalık tazeleme yeterli olur; gün 04:00-19:00 GMT arasında çalışır.
-- Idempotent: job yoksa oluşturur, varsa (tekrar çalıştırıda) kaldırıp aynı
-- komutla yeniden kurar; diğer cron job'larına dokunmaz.
-- Not: production'da zaten uygulanmıştır; bu migration db push ile tekrar
-- uygulanmaz, sadece kayıt altına alınır.

select cron.unschedule(jobid) from cron.job where jobname = 'refresh-traffic-live';

select cron.schedule('refresh-traffic-live', '*/30 4-19 * * *', $$
  select net.http_post(
    url := current_setting('app.supabase_url') || '/functions/v1/reference-data',
    headers := jsonb_build_object('Content-Type', 'application/json',
                                  'Authorization', 'Bearer ' || current_setting('app.anon_key')),
    body := '{"type":"traffic_density"}'::jsonb);
$$);