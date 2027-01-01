-- ============================================================================
-- Muğla Monitör v2 — Civic Knowledge Graph Foundation (Layer 2)
-- ----------------------------------------------------------------------------
-- Yetkili protokol verisinden doğrulanan 1.-hop düğümlerinin, haber/sosyal
-- metinlerde birlikte anılan 2.-hop varlıklarla kanallı (evidence-backed)
-- ilişki grafy. Yeni keşifler pending_review ile başlar; yalnızca
-- distinct_source_count >= 2 iken eligibleForAutoTrack işaretlenir.
--
-- Uygulama: Supabase Dashboard > SQL Editor veya
--   supabase db push
-- Bu migration hiçbir API anahtarı/service_role secret içermez; rol bazlı
-- izinler ve RLS politikaları kullanır.
-- ============================================================================

begin;

-- ───────────────────────────────────────────────────────────────────────────
-- 1) civic_entities — kişiler, kurumlar, dernekler, şirketler, projeler,
--    platformlar. canonical_name + slug unique; slug deterministic üretilir.
-- ───────────────────────────────────────────────────────────────────────────
create table if not exists public.civic_entities (
  id uuid primary key default gen_random_uuid(),
  canonical_name text not null,
  slug text not null,
  entity_type text not null,
  title_role text,
  source_origin text not null,
  status text not null default 'pending_review',
  distinct_source_count integer not null default 0,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  metadata jsonb not null default '{}'::jsonb,
  constraint civic_entities_canonical_name_not_blank
    check (length(btrim(canonical_name)) > 0),
  constraint civic_entities_slug_not_blank check (length(btrim(slug)) > 0),
  constraint civic_entities_entity_type_check
    check (entity_type in ('person', 'institution', 'association', 'company', 'project', 'platform')),
  constraint civic_entities_source_origin_check
    check (source_origin in ('protocol_sync', 'watchlist', 'discovered')),
  constraint civic_entities_status_check
    check (status in ('core', 'pending_review', 'tracked', 'ignored')),
  constraint civic_entities_distinct_source_count_check
    check (distinct_source_count >= 0),
  constraint civic_entities_slug_unique unique (slug)
);

create index if not exists civic_entities_status_idx
  on public.civic_entities (status);
create index if not exists civic_entities_entity_type_origin_idx
  on public.civic_entities (entity_type, source_origin);
create index if not exists civic_entities_canonical_name_idx
  on public.civic_entities (lower(canonical_name));

-- ───────────────────────────────────────────────────────────────────────────
-- 2) civic_entity_relations — kanıtlı kaynak URL'ye bağlı tek yönlü açıklar.
--    Aynı (source, target, type, evidence_url) için tek kayıt.
-- ───────────────────────────────────────────────────────────────────────────
create table if not exists public.civic_entity_relations (
  id uuid primary key default gen_random_uuid(),
  source_entity_id uuid not null
    references public.civic_entities(id) on delete cascade,
  target_entity_id uuid not null
    references public.civic_entities(id) on delete cascade,
  relation_type text not null,
  tone text not null default 'Bilgi',
  topic text,
  evidence_title text,
  evidence_url text not null,
  evidence_source text,
  observed_at timestamptz not null default now(),
  constraint civic_entity_relations_relation_type_check
    check (relation_type in ('appointment', 'meeting', 'collaboration', 'criticism', 'lawsuit', 'procurement', 'statement', 'mention')),
  constraint civic_entity_relations_tone_check
    check (tone in ('Bilgi', 'Olumlu', 'Eleştiri / Şikâyet')),
  constraint civic_entity_relations_not_self_check
    check (source_entity_id <> target_entity_id),
  constraint civic_entity_relations_unique_evidence
    unique (source_entity_id, target_entity_id, relation_type, evidence_url)
);

create index if not exists civic_entity_relations_source_idx
  on public.civic_entity_relations (source_entity_id, observed_at desc);
create index if not exists civic_entity_relations_target_idx
  on public.civic_entity_relations (target_entity_id, observed_at desc);
create index if not exists civic_entity_relations_type_idx
  on public.civic_entity_relations (relation_type, observed_at desc);

-- ───────────────────────────────────────────────────────────────────────────
-- 3) Strict RLS
--    - anon: hiçbir tablo erişimi yok.
--    - authenticated: yalnızca admin/analyst rolünde SELECT; yalnızca admin
--      INSERT/UPDATE/DELETE. (/vatandas clean ve gated kalır.)
--    - service_role: tam yazma (Edge Function/ajan).
--    Tüm policy'ler (SELECT auth.uid()) / (SELECT auth.jwt()) kalıbını kullanır.
-- ───────────────────────────────────────────────────────────────────────────
alter table public.civic_entities enable row level security;
alter table public.civic_entity_relations enable row level security;

revoke all on table public.civic_entities from anon;
revoke all on table public.civic_entity_relations from anon;

grant select, insert, update, delete on table public.civic_entities to authenticated;
grant select, insert, update, delete on table public.civic_entity_relations to authenticated;
grant select, insert, update, delete on table public.civic_entities to service_role;
grant select, insert, update, delete on table public.civic_entity_relations to service_role;

-- Mevcut/eskı policy'leri temizle (idempotent).
do $$
declare
  v_pol record;
begin
  for v_pol in
    select pol.policyname, pol.tablename
    from pg_policies pol
    where pol.schemaname = 'public'
      and pol.tablename in ('civic_entities', 'civic_entity_relations')
  loop
    execute format('drop policy if exists %I on public.%I', v_pol.policyname, v_pol.tablename);
  end loop;
end
$$;

-- civic_entities — okunabilirlik: yalnızca authenticated admin/analyst.
create policy civic_entities_select_privileged
  on public.civic_entities
  for select
  to authenticated
  using (
    (SELECT auth.uid()) is not null
    and ((SELECT auth.jwt()) -> 'app_metadata' ->> 'role') in ('admin', 'analyst')
  );

-- civic_entities — yazma: yalnızca authenticated admin (service_role ayrı politika).
create policy civic_entities_insert_admin
  on public.civic_entities
  for insert
  to authenticated
  with check (
    (SELECT auth.uid()) is not null
    and ((SELECT auth.jwt()) -> 'app_metadata' ->> 'role') = 'admin'
  );

create policy civic_entities_update_admin
  on public.civic_entities
  for update
  to authenticated
  using (
    (SELECT auth.uid()) is not null
    and ((SELECT auth.jwt()) -> 'app_metadata' ->> 'role') = 'admin'
  )
  with check (
    (SELECT auth.uid()) is not null
    and ((SELECT auth.jwt()) -> 'app_metadata' ->> 'role') = 'admin'
  );

create policy civic_entities_delete_admin
  on public.civic_entities
  for delete
  to authenticated
  using (
    (SELECT auth.uid()) is not null
    and ((SELECT auth.jwt()) -> 'app_metadata' ->> 'role') = 'admin'
  );

-- civic_entities — service_role tam erişim (Edge Function/job worker).
create policy civic_entities_service_role_all
  on public.civic_entities
  for all
  to service_role
  using (true)
  with check (true);

-- civic_entity_relations — okunabilirlik: yalnızca authenticated admin/analyst.
create policy civic_entity_relations_select_privileged
  on public.civic_entity_relations
  for select
  to authenticated
  using (
    (SELECT auth.uid()) is not null
    and ((SELECT auth.jwt()) -> 'app_metadata' ->> 'role') in ('admin', 'analyst')
  );

-- civic_entity_relations — yazma: yalnızca authenticated admin.
create policy civic_entity_relations_insert_admin
  on public.civic_entity_relations
  for insert
  to authenticated
  with check (
    (SELECT auth.uid()) is not null
    and ((SELECT auth.jwt()) -> 'app_metadata' ->> 'role') = 'admin'
  );

create policy civic_entity_relations_update_admin
  on public.civic_entity_relations
  for update
  to authenticated
  using (
    (SELECT auth.uid()) is not null
    and ((SELECT auth.jwt()) -> 'app_metadata' ->> 'role') = 'admin'
  )
  with check (
    (SELECT auth.uid()) is not null
    and ((SELECT auth.jwt()) -> 'app_metadata' ->> 'role') = 'admin'
  );

create policy civic_entity_relations_delete_admin
  on public.civic_entity_relations
  for delete
  to authenticated
  using (
    (SELECT auth.uid()) is not null
    and ((SELECT auth.jwt()) -> 'app_metadata' ->> 'role') = 'admin'
  );

-- civic_entity_relations — service_role tam erişim.
create policy civic_entity_relations_service_role_all
  on public.civic_entity_relations
  for all
  to service_role
  using (true)
  with check (true);

commit;