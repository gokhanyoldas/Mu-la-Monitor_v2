-- Muğla Monitor v2 — MUTTAŞ ilçe otobüs seferleri (structured bus_schedule)
-- Additive, idempotent. Yazar: transport-scrape (type=muttas) / scripts/muttas-transit-scrape.ts
-- Okuma: public (anon). Yazma: service_role yalnızca (edge fonksiyonları / admin).
-- Mevcut public.live_data_cache ('bus_schedule' data_type) ile çakışmaz; aynı anda
-- sürdürülebilir. Eski sorgular bozulmaz.

-- 1. Tablo (idempotent)
CREATE TABLE IF NOT EXISTS public.bus_schedule (
  id          uuid        DEFAULT gen_random_uuid() PRIMARY KEY,
  line_code   text        NOT NULL,      -- resmî hat kodu, örn. "48-2"
  route_name  text        NOT NULL,      -- "Fethiye - Menteşe"
  operator    text        NOT NULL,      -- "MUTTAŞ" | "ÖTT"
  direction   smallint    NOT NULL,      -- 0 = gidiş (ilk yön), 1 = dönüş
  day_type    text        NOT NULL,      -- "weekday" | "weekend"
  departures  text[]      NOT NULL,      -- sıralı "HH:MM" listesi
  stops       jsonb       NOT NULL,      -- [{ stopOrder, name, lat?, lon? }]
  source_url  text        NOT NULL,      -- ulasim.muttas.com.tr/hat/... kanonik URL
  content_hash text       NOT NULL,     -- SHA-256 normalized departures + stops
  fetched_at  timestamptz DEFAULT now() NOT NULL,
  updated_at  timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT bus_schedule_operator_check
    CHECK (operator IN ('MUTTAŞ', 'ÖTT')),
  CONSTRAINT bus_schedule_direction_check
    CHECK (direction IN (0, 1)),
  CONSTRAINT bus_schedule_day_type_check
    CHECK (day_type IN ('weekday', 'weekend'))
);

-- 2. Benzersiz anahtar: bir hat yön-gün tipi kombinasyonu için tek satır
--    (content_hash değiştiğinde aynı satır güncellenir; eksik değil).
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'bus_schedule_line_direction_day_unique'
      AND conrelid = 'public.bus_schedule'::regclass
  ) THEN
    ALTER TABLE public.bus_schedule
      ADD CONSTRAINT bus_schedule_line_direction_day_unique
      UNIQUE (line_code, direction, day_type);
  END IF;
END $$;

-- 3. Indexler
CREATE INDEX IF NOT EXISTS idx_bus_schedule_line_code
  ON public.bus_schedule (line_code);
CREATE INDEX IF NOT EXISTS idx_bus_schedule_direction_day
  ON public.bus_schedule (direction, day_type);
CREATE INDEX IF NOT EXISTS idx_bus_schedule_source_url
  ON public.bus_schedule (source_url);
CREATE INDEX IF NOT EXISTS idx_bus_schedule_content_hash
  ON public.bus_schedule (content_hash);
CREATE INDEX IF NOT EXISTS idx_bus_schedule_fetched_at
  ON public.bus_schedule (fetched_at DESC);

-- 4. updated_at otomatik güncelleme tetikleyicisi
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'bus_schedule_set_updated_at'
      AND tgrelid = 'public.bus_schedule'::regclass
  ) THEN
    CREATE OR REPLACE FUNCTION public.set_bus_schedule_updated_at()
    RETURNS trigger AS $$
    BEGIN
      NEW.updated_at = now();
      RETURN NEW;
    END;
    $$ LANGUAGE plpgsql;

    CREATE TRIGGER bus_schedule_set_updated_at
    BEFORE UPDATE ON public.bus_schedule
    FOR EACH ROW
    EXECUTE FUNCTION public.set_bus_schedule_updated_at();
  END IF;
END $$;

-- 5. RLS: public read, service-role write
ALTER TABLE public.bus_schedule ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE polname = 'bus_schedule_public_read' AND polrelid = 'public.bus_schedule'::regclass
  ) THEN
    CREATE POLICY bus_schedule_public_read
      ON public.bus_schedule FOR SELECT
      TO public
      USING (true);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE polname = 'bus_schedule_service_role_write' AND polrelid = 'public.bus_schedule'::regclass
  ) THEN
    CREATE POLICY bus_schedule_service_role_write
      ON public.bus_schedule FOR ALL
      TO service_role
      USING (true) WITH CHECK (true);
  END IF;
END $$;

-- 6. Yorum
COMMENT ON TABLE public.bus_schedule IS
  'MUTTAŞ resmi hat seferleri (ulasim.muttas.com.tr). structured: hat kodu, güzergâh, operatör, yön, gün tipi, kalkışları, duraklar, kaynak URL, content_hash (SHA-256), fetched_at. RLS: public read / service_role write.';

COMMENT ON COLUMN public.bus_schedule.content_hash IS
  'SHA-256 normalized departures + ordered stops; aynıysa yazma atılır (idempotent).';
