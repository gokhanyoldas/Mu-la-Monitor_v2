-- Muğla Monitör v2: Metrik Güncelleme Önerileri (metric_update_proposals)
--
-- Tüm 9 genel sekmedeki KPI metrikleri için otomatik/manuel güncelleme öneri
-- kuyruğu. `metricFreshnessEngine` (scripts/metricFreshnessEngine.mjs) adayları
-- buraya yazar; yalnızca `admin` rolü Onayla/Yoksay/Geri Al yapabilir.
--
-- RLS kuralı:
--   anon        : erişim yok
--   authenticated: SELECT yalnızca admin/analyst (auth.jwt() app_metadata.role)
--   admin       : INSERT / UPDATE / DELETE
--   service_role: tam erişim (Edge Function'lar)
--
-- Uygulama: Supabase Dashboard > SQL Editor'da Manuel olarak çalıştırılmalı
-- (pg_cron/Edge Function bu migration'ı kendisi çalıştırmaz).

CREATE TABLE IF NOT EXISTS public.metric_update_proposals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  metric_id text NOT NULL,
  tab_key text NOT NULL,
  proposed_value text NOT NULL,
  previous_value text,
  unit text,
  period text,
  source_name text NOT NULL,
  source_url text,
  evidence_excerpt text,
  distinct_source_count integer NOT NULL DEFAULT 1,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'auto_approved', 'approved', 'dismissed')),
  auto_approval_reason text,
  detected_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz,
  reviewed_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Aynı metrik + periyot + değer için tekrar öneriyelengelenmelerini engelle.
CREATE UNIQUE INDEX IF NOT EXISTS metric_update_proposals_dedup_idx
  ON public.metric_update_proposals (metric_id, period, proposed_value)
  WHERE status IN ('pending', 'auto_approved');

CREATE INDEX IF NOT EXISTS metric_update_proposals_status_idx
  ON public.metric_update_proposals (status, detected_at DESC);
CREATE INDEX IF NOT EXISTS metric_update_proposals_metric_idx
  ON public.metric_update_proposals (metric_id);

ALTER TABLE public.metric_update_proposals ENABLE ROW LEVEL SECURITY;

-- 1) Anonim erişim yok (hiçbir policy tanımlanmıyor -> default deny).

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'metric_update_proposals'
      AND policyname = 'Authenticated read metric_update_proposals for admin/analyst'
  ) THEN
    CREATE POLICY "Authenticated read metric_update_proposals for admin/analyst"
      ON public.metric_update_proposals
      FOR SELECT
      TO authenticated
      USING (
        ((auth.jwt() -> 'app_metadata' ->> 'role') IN ('admin', 'analyst'))
      );
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'metric_update_proposals'
      AND policyname = 'Admin insert metric_update_proposals'
  ) THEN
    CREATE POLICY "Admin insert metric_update_proposals"
      ON public.metric_update_proposals
      FOR INSERT
      TO authenticated
      WITH CHECK (
        ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin')
      );
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'metric_update_proposals'
      AND policyname = 'Admin update metric_update_proposals'
  ) THEN
    CREATE POLICY "Admin update metric_update_proposals"
      ON public.metric_update_proposals
      FOR UPDATE
      TO authenticated
      USING (
        ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin')
      )
      WITH CHECK (
        ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin')
      );
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'metric_update_proposals'
      AND policyname = 'Admin delete metric_update_proposals'
  ) THEN
    CREATE POLICY "Admin delete metric_update_proposals"
      ON public.metric_update_proposals
      FOR DELETE
      TO authenticated
      USING (
        ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin')
      );
  END IF;
END $$;

-- 5) service_role tam erişim (Edge Functions / otomatik motor)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'metric_update_proposals'
      AND policyname = 'Service role full access metric_update_proposals'
  ) THEN
    CREATE POLICY "Service role full access metric_update_proposals"
      ON public.metric_update_proposals
      FOR ALL
      TO service_role
      USING (true)
      WITH CHECK (true);
  END IF;
END $$;

-- Realtime yayınına dahil et (opsiyonel, frontend canlı takip edebilir)
DO $$
BEGIN
  IF to_regclass('public.metric_update_proposals') IS NOT NULL THEN
    BEGIN
      EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public.metric_update_proposals';
    EXCEPTION
      WHEN duplicate_object THEN NULL;
      WHEN undefined_object THEN NULL;
    END;
  END IF;
END $$;

COMMENT ON TABLE public.metric_update_proposals IS
  'Site-wide metrik güncelleme öneri kuyruğu. Yalnızca admin onaylayabilir/yoksayabilir/gere alabilir.';
COMMENT ON COLUMN public.metric_update_proposals.status IS
  'pending = inceleniyor, auto_approved = 4 katı otomatik onay kapısından geçti, approved = admin onayladı, dismissed = reddedildi.';
