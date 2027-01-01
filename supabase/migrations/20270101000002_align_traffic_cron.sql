-- Repo ile canlıyı eşitler: canlıda trafik görevi */30 4-19 (UTC) çalışıyor.
do $$
begin
  if to_regnamespace('cron') is null then return; end if;
  perform cron.alter_job(job_id := jobid, schedule := '*/30 4-19 * * *')
  from cron.job where jobname = 'refresh-traffic-live';
end $$;
