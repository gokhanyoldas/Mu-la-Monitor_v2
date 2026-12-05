-- Muğla Monitor v2 — social_keywords yazma kısıtlaması (service_role only)
-- social_keywords tablosunda INSERT/UPDATE/DELETE işlemlerini yalnızca
-- service_role (bypass RLS) ile sınırlar. SELECT okuma public/authenticated
-- için açık kalır. İstemci tarafı (anon/authenticated) asla yazamaz.

DO $$
BEGIN
  IF to_regclass('public.social_keywords') IS NOT NULL THEN

    -- Mevcut authenticated yazma politikalarını kaldır
    DROP POLICY IF EXISTS "social_keywords_auth_insert" ON public.social_keywords;
    DROP POLICY IF EXISTS "social_keywords_auth_update" ON public.social_keywords;
    DROP POLICY IF EXISTS "social_keywords_auth_delete" ON public.social_keywords;

    -- Eski açık yazma politikalarını da temizle (varsa)
    DROP POLICY IF EXISTS "Public write social_keywords" ON public.social_keywords;
    DROP POLICY IF EXISTS "Public update social_keywords" ON public.social_keywords;
    DROP POLICY IF EXISTS "Public delete social_keywords" ON public.social_keywords;
    DROP POLICY IF EXISTS "Users manage own keywords" ON public.social_keywords;

    -- authenticated ve anon'dan tüm yazma yetkisini geri al
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.social_keywords FROM anon;
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.social_keywords FROM authenticated;

    -- SELECT okuma politikası: public ve authenticated için açık kalır
    -- (sistem satırları user_id IS NULL, kendi satırları auth.uid() = user_id)
    DROP POLICY IF EXISTS "social_keywords_read_scope" ON public.social_keywords;
    CREATE POLICY "social_keywords_read_scope"
      ON public.social_keywords FOR SELECT
      TO anon, authenticated
      USING (user_id IS NULL OR auth.uid() = user_id);

    -- service_role RLS'ı bypass eder; ayrıca doğrudan yetki vererek
    -- edge function'ların (service_role key ile) yazımını garantile
    GRANT INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.social_keywords TO service_role;

  END IF;
END $$;
