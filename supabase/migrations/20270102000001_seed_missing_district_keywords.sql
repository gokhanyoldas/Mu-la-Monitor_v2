-- Muğla'nın 13 ilçesinin tamamını social_keywords tablosunda kapsa.
-- Önceden Kavaklıdere, Seydikemer ve Ula eksikti (10/13 ilçe).
INSERT INTO public.social_keywords (keyword, category, is_active)
VALUES
  ('Kavaklıdere', 'general', true),
  ('Seydikemer', 'general', true),
  ('Ula', 'general', true)
ON CONFLICT (keyword) DO NOTHING;
