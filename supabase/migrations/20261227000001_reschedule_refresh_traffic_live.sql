-- refresh-traffic-live cron'un YALNIZCA zamanlamasını günceller (cron GMT).
-- 30 dakikalık tazeleme yeterli olur; gün 04:00-19:00 GMT arasında çalışır.
-- Job'un komutu ve diğer ayarları korunur; kayıt yeniden oluşturulmaz.
-- Idempotent: pg_cron yoksa veya job bulunamıyorsa hiçbir şey yapmaz;
-- tekrar çalıştırıda aynı zamanlama'ya ayarlar (sonuç değişmez).
-- Not: production'da zaten uygulanmıştır; bu migration db push ile tekrar
-- uygulanmaz, sadece kayıt altına alınır.

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.alter_job(job_id := jobid, schedule := '*/30 4-19 * * *')
      from cron.job where jobname = 'refresh-traffic-live';
  end if;
end $$;