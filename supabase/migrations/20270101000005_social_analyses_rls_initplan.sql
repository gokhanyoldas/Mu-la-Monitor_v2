-- Performance Advisor: auth_rls_initplan (public.social_analyses)
-- auth.uid() her satır için yeniden değerlendiriliyordu; (select auth.uid())
-- ile tek seferlik InitPlan'e çevrilir. Anon rolde auth.uid() zaten NULL
-- olduğundan politika "TO authenticated" ile daraltılır — semantik eşdeğer,
-- erişim genişlemez.
BEGIN;

DROP POLICY IF EXISTS "Users manage own analyses" ON public.social_analyses;

CREATE POLICY "Users manage own analyses"
  ON public.social_analyses
  AS PERMISSIVE
  FOR ALL
  TO authenticated
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);

COMMIT;
