-- ═══════════════════════════════════════════════════════════════════════════
-- Muğla Monitör — kaynak sağlığı uyarısı cron'u (günde bir 06:00 GMT)
--
-- Amaç: public.source_health'te 3+ ardışık hata olan ya da 36 saatten fazla
-- yanıt vermeyen kaynak varsa source-health-alert Edge Function'ı, yalnızca
-- TELEGRAM_ADMIN_CHAT_ID adresine kısa bir Türkçe mesaj atar. Tüm kaynaklar
-- sağlıksa fonksiyon Telegram'a hiçbir şey göndermez.
--
-- Secret: INTERNAL_FUNCTION_SECRET (vault) deseni job-worker cron'uyla aynı.
-- Idempotent: aynı job adını yeniden planlar; diğer cron job'larına dokunmaz.
-- Not: bu migration yalnızca zamanlamayı kurar; fonksiyonun deploy edilmesi
-- GitHub Actions workflow'uyla yapılır (db push gerektirmez).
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
    raise notice 'pg_cron yok; source-health-alert job''u kurulmadı.';
    return;
  end if;

  perform cron.unschedule(jobid)
    from cron.job
   where jobname = 'source-health-alert';

  perform cron.schedule('source-health-alert', '0 6 * * *', format(
    $j$select net.http_post(url := %L || '/source-health-alert', headers := %s, body := '{}'::jsonb);$j$,
    v_url, v_auth));
end $cron$;