-- Sivil "Şehir Meydanı" (Muğla Pazar — X/Bluesky tarzı yerel sivil akış)
-- • Misafirler yalnızca status = 'published' gönderileri okuyabilir.
-- • Oturum açmış kullanıcılar takma adla gönderi/yanıt paylaşabilir, "Ben de gördüm"
--   teyidi verebilir ve uygunsuz içerikleri bildirebilir.
-- • 3 farklı kullanıcı tarafından bildirilen gönderi otomatik olarak 'under_review'
--   durumuna alınır (moderasyon kuyruğu).
-- • Tüm RLS politikaları (select auth.uid()) InitPlan biçimini kullanır (0 advisor WARN).

BEGIN;

CREATE TABLE IF NOT EXISTS public.civic_square_posts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_id uuid NULL REFERENCES public.civic_square_posts(id) ON DELETE CASCADE,
  author_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  display_handle text NOT NULL CHECK (char_length(btrim(display_handle)) BETWEEN 2 AND 32),
  district text NOT NULL CHECK (
    district IN (
      'Muğla Geneli',
      'Bodrum', 'Dalaman', 'Datça', 'Fethiye', 'Kavaklıdere', 'Köyceğiz',
      'Marmaris', 'Menteşe', 'Milas', 'Ortaca', 'Seydikemer', 'Ula', 'Yatağan'
    )
  ),
  category text NOT NULL CHECK (
    category IN ('ulasim', 'kesinti', 'cevre', 'etkinlik', 'pazar_uretici', 'oneri')
  ),
  content text NOT NULL CHECK (
    (parent_id IS NULL AND char_length(btrim(content)) BETWEEN 10 AND 400)
    OR (parent_id IS NOT NULL AND char_length(btrim(content)) BETWEEN 2 AND 280)
  ),
  confirmations_count integer NOT NULL DEFAULT 0 CHECK (confirmations_count >= 0),
  replies_count integer NOT NULL DEFAULT 0 CHECK (replies_count >= 0),
  reports_count integer NOT NULL DEFAULT 0 CHECK (reports_count >= 0),
  status text NOT NULL DEFAULT 'published' CHECK (status IN ('published', 'under_review', 'removed')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.civic_square_confirmations (
  post_id uuid NOT NULL REFERENCES public.civic_square_posts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (post_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.civic_square_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id uuid NOT NULL REFERENCES public.civic_square_posts(id) ON DELETE CASCADE,
  reporter_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  reason text NOT NULL CHECK (
    reason IN ('profanity', 'spam', 'personal_data', 'misinformation', 'other')
  ),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (post_id, reporter_id)
);

-- İndeksler (sorgu + FK performansı)
CREATE INDEX IF NOT EXISTS idx_civic_square_posts_feed
  ON public.civic_square_posts (status, created_at DESC)
  WHERE parent_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_civic_square_posts_district
  ON public.civic_square_posts (district, status, created_at DESC)
  WHERE parent_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_civic_square_posts_parent
  ON public.civic_square_posts (parent_id, created_at ASC)
  WHERE parent_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_civic_square_posts_author
  ON public.civic_square_posts (author_id);

CREATE INDEX IF NOT EXISTS idx_civic_square_confirmations_user
  ON public.civic_square_confirmations (user_id);

CREATE INDEX IF NOT EXISTS idx_civic_square_reports_post
  ON public.civic_square_reports (post_id);

CREATE INDEX IF NOT EXISTS idx_civic_square_reports_reporter
  ON public.civic_square_reports (reporter_id);

-- RLS etkinleştirme
ALTER TABLE public.civic_square_posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.civic_square_confirmations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.civic_square_reports ENABLE ROW LEVEL SECURITY;

-- civic_square_posts politikaları
CREATE POLICY "civic_square_posts_public_read"
  ON public.civic_square_posts
  FOR SELECT
  TO anon, authenticated
  USING (status = 'published');

CREATE POLICY "civic_square_posts_auth_insert"
  ON public.civic_square_posts
  FOR INSERT
  TO authenticated
  WITH CHECK ((select auth.uid()) = author_id AND status = 'published');

CREATE POLICY "civic_square_posts_owner_delete"
  ON public.civic_square_posts
  FOR DELETE
  TO authenticated
  USING ((select auth.uid()) = author_id);

-- civic_square_confirmations politikaları
CREATE POLICY "civic_square_confirmations_own_read"
  ON public.civic_square_confirmations
  FOR SELECT
  TO authenticated
  USING ((select auth.uid()) = user_id);

CREATE POLICY "civic_square_confirmations_own_insert"
  ON public.civic_square_confirmations
  FOR INSERT
  TO authenticated
  WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY "civic_square_confirmations_own_delete"
  ON public.civic_square_confirmations
  FOR DELETE
  TO authenticated
  USING ((select auth.uid()) = user_id);

-- civic_square_reports politikaları
CREATE POLICY "civic_square_reports_own_read"
  ON public.civic_square_reports
  FOR SELECT
  TO authenticated
  USING ((select auth.uid()) = reporter_id);

CREATE POLICY "civic_square_reports_own_insert"
  ON public.civic_square_reports
  FOR INSERT
  TO authenticated
  WITH CHECK ((select auth.uid()) = reporter_id);

-- Sayaç ve otomatik moderasyon tetikleyicileri
CREATE OR REPLACE FUNCTION public.civic_square_sync_confirmations()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE public.civic_square_posts
      SET confirmations_count = confirmations_count + 1
      WHERE id = NEW.post_id;
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    UPDATE public.civic_square_posts
      SET confirmations_count = GREATEST(0, confirmations_count - 1)
      WHERE id = OLD.post_id;
    RETURN OLD;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_civic_square_confirmations ON public.civic_square_confirmations;
CREATE TRIGGER trg_civic_square_confirmations
  AFTER INSERT OR DELETE ON public.civic_square_confirmations
  FOR EACH ROW EXECUTE FUNCTION public.civic_square_sync_confirmations();

CREATE OR REPLACE FUNCTION public.civic_square_sync_replies()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'INSERT' AND NEW.parent_id IS NOT NULL AND NEW.status = 'published' THEN
    UPDATE public.civic_square_posts
      SET replies_count = replies_count + 1
      WHERE id = NEW.parent_id;
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' AND OLD.parent_id IS NOT NULL AND OLD.status = 'published' THEN
    UPDATE public.civic_square_posts
      SET replies_count = GREATEST(0, replies_count - 1)
      WHERE id = OLD.parent_id;
    RETURN OLD;
  ELSIF TG_OP = 'UPDATE' AND NEW.parent_id IS NOT NULL AND OLD.status <> NEW.status THEN
    IF OLD.status = 'published' AND NEW.status <> 'published' THEN
      UPDATE public.civic_square_posts
        SET replies_count = GREATEST(0, replies_count - 1)
        WHERE id = NEW.parent_id;
    ELSIF OLD.status <> 'published' AND NEW.status = 'published' THEN
      UPDATE public.civic_square_posts
        SET replies_count = replies_count + 1
        WHERE id = NEW.parent_id;
    END IF;
    RETURN NEW;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_civic_square_replies ON public.civic_square_posts;
CREATE TRIGGER trg_civic_square_replies
  AFTER INSERT OR DELETE OR UPDATE OF status ON public.civic_square_posts
  FOR EACH ROW EXECUTE FUNCTION public.civic_square_sync_replies();

CREATE OR REPLACE FUNCTION public.civic_square_handle_report()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_count integer;
BEGIN
  UPDATE public.civic_square_posts
    SET reports_count = reports_count + 1
    WHERE id = NEW.post_id
    RETURNING reports_count INTO v_count;

  -- 3 farklı kullanıcı bildirimi → otomatik moderasyon kuyruğuna al
  IF v_count >= 3 THEN
    UPDATE public.civic_square_posts
      SET status = 'under_review'
      WHERE id = NEW.post_id AND status = 'published';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_civic_square_reports ON public.civic_square_reports;
CREATE TRIGGER trg_civic_square_reports
  AFTER INSERT ON public.civic_square_reports
  FOR EACH ROW EXECUTE FUNCTION public.civic_square_handle_report();

COMMIT;
