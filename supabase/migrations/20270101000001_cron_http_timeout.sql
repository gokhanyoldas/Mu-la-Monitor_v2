-- pg_net varsayılan 5 sn bekler; uzun süren fonksiyonların yanıtı kaydedilemiyor.
-- Yalnızca bekleme süresini 60 sn yapar; zamanlama ve URL değişmez.
do $$
declare j record;
begin
  if to_regnamespace('cron') is null then return; end if;
  for j in
    select jobid, command from cron.job
    where command ~ 'net\.http_post\s*\(\s*url\s*:='
      and command not ilike '%timeout_milliseconds%'
  loop
    perform cron.alter_job(
      job_id := j.jobid,
      command := regexp_replace(j.command, '(net\.http_post\s*\()', '\1timeout_milliseconds := 60000, ', 'g')
    );
  end loop;
end $$;
