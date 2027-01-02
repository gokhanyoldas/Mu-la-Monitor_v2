-- Muğla Protokol & Kurum Basın/Sosyal Medya İstatistik Altyapısı (PR 1)
-- • protocol_mention_daily_rollup: Günlük (24s), Haftalık (7g), Aylık (30g) ve
--   Yıllık (365g) hızlı toplama için kişi / kurum / ünvan bazlı günlük özet.
-- • protocol_mention_evidence: Bir kişi/kurum satırına tıklandığında ilgili dönemdeki
--   gerçek kaynak haber ve sosyal medya paylaşımlarını listeleyen kanıt tablosu.
-- • Yalnızca kamuya açık haber/paylaşım sayıları ve haber URL'leri saklanır
--   (telefon, faks, özel e-posta veya KVKK kişisel verisi içermez).

BEGIN;

CREATE TABLE IF NOT EXISTS public.protocol_mention_daily_rollup (
  day date NOT NULL,
  entity_kind text NOT NULL CHECK (entity_kind IN ('person', 'institution', 'title')),
  entity_key text NOT NULL,
  display_name text NOT NULL,
  title_or_category text NULL,
  district text NULL,
  platform text NOT NULL,
  mention_count integer NOT NULL DEFAULT 0 CHECK (mention_count >= 0),
  unique_story_count integer NOT NULL DEFAULT 0 CHECK (unique_story_count >= 0),
  positive_count integer NOT NULL DEFAULT 0 CHECK (positive_count >= 0),
  neutral_count integer NOT NULL DEFAULT 0 CHECK (neutral_count >= 0),
  negative_count integer NOT NULL DEFAULT 0 CHECK (negative_count >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (day, entity_kind, entity_key, platform)
);

CREATE TABLE IF NOT EXISTS public.protocol_mention_evidence (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_kind text NOT NULL CHECK (entity_kind IN ('person', 'institution', 'title')),
  entity_key text NOT NULL,
  post_id text NOT NULL,
  day date NOT NULL,
  platform text NOT NULL,
  title_snippet text NOT NULL,
  headline_key text NOT NULL,
  source_url text NULL,
  source_name text NULL,
  sentiment text NOT NULL DEFAULT 'neutral' CHECK (sentiment IN ('positive', 'neutral', 'negative')),
  district text NULL,
  published_at timestamptz NOT NULL,
  UNIQUE (entity_key, post_id)
);

-- Dönem ve varlık bazlı hızlı sorgu indeksleri
CREATE INDEX IF NOT EXISTS idx_protocol_rollup_kind_day
  ON public.protocol_mention_daily_rollup (entity_kind, day DESC);

CREATE INDEX IF NOT EXISTS idx_protocol_rollup_entity_day
  ON public.protocol_mention_daily_rollup (entity_key, day DESC);

CREATE INDEX IF NOT EXISTS idx_protocol_evidence_entity_published
  ON public.protocol_mention_evidence (entity_key, published_at DESC);

CREATE INDEX IF NOT EXISTS idx_protocol_evidence_day
  ON public.protocol_mention_evidence (day DESC);

-- RLS: Kamuya açık haber istatistikleri ve kaynak bağlantıları salt-okunur;
-- yazma yalnızca service_role (günlük rollup script'i) üzerinden yapılır.
ALTER TABLE public.protocol_mention_daily_rollup ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.protocol_mention_evidence ENABLE ROW LEVEL SECURITY;

CREATE POLICY "protocol_mention_daily_rollup_public_read"
  ON public.protocol_mention_daily_rollup
  FOR SELECT
  TO anon, authenticated
  USING (true);

CREATE POLICY "protocol_mention_evidence_public_read"
  ON public.protocol_mention_evidence
  FOR SELECT
  TO anon, authenticated
  USING (true);

COMMIT;
