-- ═══════════════════════════════════════════════════════════════════════════
-- Muğla Monitör v2 — Supabase Performance Advisor temizliği
--
-- Amaç:
--   1. `auth_rls_initplan` uyarıları: RLS politikalarındaki `auth.uid()` ve
--      `auth.jwt()` çağrılarını `(select auth.uid())` / `(select auth.jwt())`
--      biçimine sararak satır başına tekrar değerlendirmeyi önlemek.
--   2. `multiple_permissive_policies` uyarıları:
--      - `social_keywords`: `20261128000005` ile çelişen eski
--        `Allow public read access on social_keywords` ve
--        `social_keywords_authenticated_{insert,update,delete}` politikalarını
--        temizlemek (yazma yalnızca `service_role` yetkisinde kalır).
--      - `social_trends`: `Users manage own trends` (`FOR ALL`) politikasını
--        yalnızca yazma komutlarına (`INSERT`/`UPDATE`/`DELETE`, `authenticated`)
--        bölerek `Public read social_trends` (`SELECT`) çakışmasını kaldırmak.
--      - `source_reliability`: `Public read source_reliability` ile birebir
--        aynı olan `source_reliability_public_read` politikasını kaldırmak.
--   3. `duplicate_index` uyarıları: `social_posts` üzerindeki birebir yinelenen
--      `social_posts_pub_idx` ve `social_posts_sentiment_idx` indekslerini
--      kaldırmak (`idx_social_posts_published_at` ve `idx_social_posts_sentiment`
--      korunur).
-- ═══════════════════════════════════════════════════════════════════════════

DO $$
BEGIN
  IF to_regclass('public.email_alerts') IS NOT NULL THEN
    DROP POLICY IF EXISTS "email_alerts_authenticated_read" ON public.email_alerts;
    CREATE POLICY "email_alerts_authenticated_read"
      ON public.email_alerts FOR SELECT
      TO authenticated
      USING ((select auth.uid()) IS NOT NULL);
  END IF;

  IF to_regclass('public.osint_searches') IS NOT NULL THEN
    DROP POLICY IF EXISTS "osint_searches_authenticated_read" ON public.osint_searches;
    CREATE POLICY "osint_searches_authenticated_read"
      ON public.osint_searches FOR SELECT
      TO authenticated
      USING ((select auth.uid()) IS NOT NULL);
  END IF;

  IF to_regclass('public.user_preferences') IS NOT NULL THEN
    DROP POLICY IF EXISTS "user_preferences_owner_read" ON public.user_preferences;
    CREATE POLICY "user_preferences_owner_read"
      ON public.user_preferences FOR SELECT
      TO authenticated
      USING ((select auth.uid()) = user_id);
  END IF;

  IF to_regclass('public.metric_update_proposals') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Authenticated read metric_update_proposals for admin/analyst" ON public.metric_update_proposals;
    CREATE POLICY "Authenticated read metric_update_proposals for admin/analyst"
      ON public.metric_update_proposals FOR SELECT
      TO authenticated
      USING ((((select auth.jwt()) -> 'app_metadata'::text) ->> 'role'::text) = ANY (ARRAY['admin'::text, 'analyst'::text]));

    DROP POLICY IF EXISTS "Admin insert metric_update_proposals" ON public.metric_update_proposals;
    CREATE POLICY "Admin insert metric_update_proposals"
      ON public.metric_update_proposals FOR INSERT
      TO authenticated
      WITH CHECK ((((select auth.jwt()) -> 'app_metadata'::text) ->> 'role'::text) = 'admin'::text);

    DROP POLICY IF EXISTS "Admin update metric_update_proposals" ON public.metric_update_proposals;
    CREATE POLICY "Admin update metric_update_proposals"
      ON public.metric_update_proposals FOR UPDATE
      TO authenticated
      USING ((((select auth.jwt()) -> 'app_metadata'::text) ->> 'role'::text) = 'admin'::text)
      WITH CHECK ((((select auth.jwt()) -> 'app_metadata'::text) ->> 'role'::text) = 'admin'::text);

    DROP POLICY IF EXISTS "Admin delete metric_update_proposals" ON public.metric_update_proposals;
    CREATE POLICY "Admin delete metric_update_proposals"
      ON public.metric_update_proposals FOR DELETE
      TO authenticated
      USING ((((select auth.jwt()) -> 'app_metadata'::text) ->> 'role'::text) = 'admin'::text);
  END IF;

  IF to_regclass('public.social_keywords') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Allow public read access on social_keywords" ON public.social_keywords;
    DROP POLICY IF EXISTS "social_keywords_authenticated_insert" ON public.social_keywords;
    DROP POLICY IF EXISTS "social_keywords_authenticated_update" ON public.social_keywords;
    DROP POLICY IF EXISTS "social_keywords_authenticated_delete" ON public.social_keywords;
    DROP POLICY IF EXISTS "social_keywords_read_scope" ON public.social_keywords;
    CREATE POLICY "social_keywords_read_scope"
      ON public.social_keywords FOR SELECT
      TO anon, authenticated
      USING ((user_id IS NULL) OR ((select auth.uid()) = user_id));
  END IF;

  IF to_regclass('public.social_trends') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Users manage own trends" ON public.social_trends;
    DROP POLICY IF EXISTS "Users insert own trends" ON public.social_trends;
    DROP POLICY IF EXISTS "Users update own trends" ON public.social_trends;
    DROP POLICY IF EXISTS "Users delete own trends" ON public.social_trends;

    CREATE POLICY "Users insert own trends"
      ON public.social_trends FOR INSERT
      TO authenticated
      WITH CHECK ((select auth.uid()) = user_id);

    CREATE POLICY "Users update own trends"
      ON public.social_trends FOR UPDATE
      TO authenticated
      USING ((select auth.uid()) = user_id)
      WITH CHECK ((select auth.uid()) = user_id);

    CREATE POLICY "Users delete own trends"
      ON public.social_trends FOR DELETE
      TO authenticated
      USING ((select auth.uid()) = user_id);
  END IF;

  IF to_regclass('public.source_reliability') IS NOT NULL THEN
    DROP POLICY IF EXISTS "source_reliability_public_read" ON public.source_reliability;
  END IF;
END $$;

DROP INDEX IF EXISTS public.social_posts_pub_idx;
DROP INDEX IF EXISTS public.social_posts_sentiment_idx;
