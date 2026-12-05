-- Muğla Monitor v2 — Veri Retention Temizliği (Free Tier 500 MB koruma)
-- social_posts, alert_events, monitor_data tablolarından 60 günden eski
-- kayıtları siler. service_role (security definer) ile çalışır, RLS'i aşmaz.
-- Önce dry-run sayımı yapıp retention_log'a yazar, sonra gerçek silme yapar.
-- Retention süresi varsayılan 60 gün; p_retention_days ile değiştirilebilir (örn. 30).

-- ─── 1) Retention log tablosu (her çalıştımın silme sayısını kaydeder) ───
create table if not exists public.retention_log (
  id            bigint generated always as identity primary key,
  table_name    text not null,
  deleted_count bigint not null default 0,
  dry_run       boolean not null default true,
  retention_days int not null default 60,
  ran_at        timestamptz not null default now(),
  note          text
);
create index if not exists retention_log_table_idx
  on public.retention_log (table_name, ran_at desc);

alter table public.retention_log enable row level security;
do $$ begin
  create policy "public read retention_log" on public.retention_log
    for select to anon, authenticated using (true);
exception when duplicate_object then null;
end $$;
do $$ begin
  create policy "service write retention_log" on public.retention_log
    for all to service_role using (true) with check (true);
exception when duplicate_object then null;
end $$;

-- ─── 2) Retention temizleme fonksiyonu (service_role / security definer, RLS bypass) ───
create or replace function public.cleanup_retention(p_retention_days int default 60)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sp_count  bigint;
  v_ae_count  bigint;
  v_md_count  bigint;
  v_cutoff    timestamptz;
  v_result    jsonb;
begin
  v_cutoff := now() - (p_retention_days || ' days')::interval;

  -- Dry-run: kaç kayıt silinecek? (tablolar yoksa 0 sayar)
  if to_regclass('public.social_posts') is not null then
    select count(*) into v_sp_count from public.social_posts where published_at < v_cutoff;
  else
    v_sp_count := 0;
  end if;

  if to_regclass('public.alert_events') is not null then
    select count(*) into v_ae_count from public.alert_events where created_at < v_cutoff;
  else
    v_ae_count := 0;
  end if;

  if to_regclass('public.monitor_data') is not null then
    select count(*) into v_md_count from public.monitor_data where created_at < v_cutoff;
  else
    v_md_count := 0;
  end if;

  -- Dry-run log kaydı
  insert into public.retention_log (table_name, deleted_count, dry_run, retention_days, note)
    values ('social_posts', v_sp_count, true, p_retention_days, 'dry-run sayım');
  insert into public.retention_log (table_name, deleted_count, dry_run, retention_days, note)
    values ('alert_events', v_ae_count, true, p_retention_days, 'dry-run sayım');
  insert into public.retention_log (table_name, deleted_count, dry_run, retention_days, note)
    values ('monitor_data', v_md_count, true, p_retention_days, 'dry-run sayım');

  -- Gerçek silme (service_role / security definer → RLS bypass)
  if to_regclass('public.social_posts') is not null then
    delete from public.social_posts where published_at < v_cutoff;
  end if;
  if to_regclass('public.alert_events') is not null then
    delete from public.alert_events where created_at < v_cutoff;
  end if;
  if to_regclass('public.monitor_data') is not null then
    delete from public.monitor_data where created_at < v_cutoff;
  end if;

  -- Gerçek silme logu
  insert into public.retention_log (table_name, deleted_count, dry_run, retention_days, note)
    values ('social_posts', v_sp_count, false, p_retention_days, 'gerçek silme');
  insert into public.retention_log (table_name, deleted_count, dry_run, retention_days, note)
    values ('alert_events', v_ae_count, false, p_retention_days, 'gerçek silme');
  insert into public.retention_log (table_name, deleted_count, dry_run, retention_days, note)
    values ('monitor_data', v_md_count, false, p_retention_days, 'gerçek silme');

  v_result := jsonb_build_object(
    'cutoff', to_char(v_cutoff, 'YYYY-MM-DD HH24:MI:SS'),
    'retention_days', p_retention_days,
    'social_posts_deleted', v_sp_count,
    'alert_events_deleted', v_ae_count,
    'monitor_data_deleted', v_md_count,
    'total_deleted', v_sp_count + v_ae_count + v_md_count
  );

  return v_result;
end;
$$;

comment on function public.cleanup_retention is
  'social_posts, alert_events, monitor_data tablolarından p_retention_days (varsayılan 60) günden eski kayıtları siler. service_role/security definer ile çalışır, RLS''i aşmaz. Önce dry-run sayımı yapıp retention_log''a yazar, sonra gerçek silme yapar.';

-- ─── 3) pg_cron job: her gün 02:00 UTC'de çalıştır ───
do $$
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    raise notice 'pg_cron yok; retention-cleanup job''ı kurulmadı.';
  else
    perform cron.unschedule(jobid) from cron.job where jobname = 'retention-cleanup';
    perform cron.schedule(
      'retention-cleanup',
      '0 2 * * *',  -- her gün 02:00 UTC
      format('select public.cleanup_retention(60)')
    );
  end if;
end;
$$;
