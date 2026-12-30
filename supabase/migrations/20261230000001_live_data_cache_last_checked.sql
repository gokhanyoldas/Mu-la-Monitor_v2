-- Muğla Monitor: live_data_cache'ye "son kontrol" (last_checked_at) sütunu ekler.
-- fetched_at: veri içeriği son değiştiği zaman (hash değiştiğinde yazılır).
-- last_checked_at: son başarılı çekim zamanı (poll). Veri değişmese bile güncellenir.
-- Hata veya stale sonuçta güncellenmez. Arayüz tazeliği bu alandan hesaplanır.

ALTER TABLE public.live_data_cache
  ADD COLUMN IF NOT EXISTS last_checked_at timestamptz;

COMMENT ON COLUMN public.live_data_cache.last_checked_at IS
  'Son başarılı çekim (poll) zamanı. Data değişmese de başarılı çekimde güncellenir; hata/stale durumunda yazılmaz.';

CREATE INDEX IF NOT EXISTS idx_live_data_cache_last_checked
  ON public.live_data_cache (last_checked_at DESC);
