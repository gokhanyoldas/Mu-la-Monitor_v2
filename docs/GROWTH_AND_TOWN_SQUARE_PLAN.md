# Muğla Monitör v2 — Sivil Şehir Meydanı & Uzun Vadeli Sürdürülebilirlik Planı

> **Temel İlke:** Vatandaş odaklı sivil çekirdek her zaman **\$0/ay ücretsiz katman** sınırları içinde, **reklamsız, tarafsız, KVKK uyumlu** ve açık kaynak/şeffaf kalır. Ücretli servis, sponsorluk yerleşimi veya gelir arayüzü **sahip tarafından ayrıca yazılı onay verilmeden** kodlanmaz.

---

## Bölüm 1: Sivil "Şehir Meydanı" (Muğla Pazar — X / Bluesky Tarzı Akış)

### 1.1 Ürün Hedefi
Muğla'nın 13 ilçesindeki (`Menteşe` kanonik, `Datça` dâhil) sakinlerin tek yönlü haber okumanın ötesine geçip; ulaşım, kesinti, çevre, etkinlik, yerel üretici/köy pazarı ve şehir önerilerini **özgür, saygılı ve KVKK güvenli** biçimde paylaşabildiği canlı sivil meydan.

### 1.2 Yazma, Gizlilik (KVKK) ve Moderasyon Mimarisi
- **Erişim Modeli:**
  - **Okuma (`SELECT`):** Misafirler ve oturum açmış tüm kullanıcılar yalnızca `status = 'published'` kayıtları okur.
  - **Yazma / Teyit / Yanıt / Bildirim (`INSERT`/`DELETE`):** Yalnızca oturum açmış kullanıcılar (`auth.uid()`), takma adla (`display_handle`) paylaşım yapar.
  - **KVKK İzolasyonu:** `author_id` sütunu yalnızca RLS sahiplik kontrolünde kullanılır; istemci sorguları özel e-posta, telefon, TC kimlik, IBAN, ev adresi veya plaka (`48 ABC 123`) asla döndürmez. Gönderi metni kayıt öncesi ve görüntüleme sırasında otomatik KVKK maskelemesinden geçer.
- **Küfür / Hakaret / Spam Koruması:**
  - `src/lib/civicSquareGuard.ts` üzerinden istemci ön doğrulaması + DB `CHECK` uzunluk sınırları (gönderi 10–400 karakter, yanıt 2–280 karakter).
  - Küfür, hakaret, nefret söylemi ve hashtag spam'ı kibar Türkçe uyarıyla reddedilir.
- **Topluluk Öz-Moderasyonu (Onay Kuyruğu Uyumlu):**
  - Her gönderide `"Bildir / Şikâyet Et"` butonu bulunur (`civic_square_reports`, kullanıcı başına gönderi başı 1 bildirim).
  - **3 farklı kullanıcı** tarafından bildirilen gönderi PostgreSQL tetikleyicisiyle otomatik olarak `status = 'under_review'` durumuna alınır ve admin inceleme kuyruğuna düşer.

### 1.3 Veritabanı Şeması (Supabase — \$0)
1. `public.civic_square_posts`
   - `id uuid PK`, `parent_id uuid NULL REFERENCES civic_square_posts(id) ON DELETE CASCADE` (kısa yanıt dizisi / thread)
   - `author_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE`
   - `display_handle text NOT NULL` (2–32 karakter takma ad)
   - `district text NOT NULL` (13 kanonik ilçe + `'Muğla Geneli'`)
   - `category text NOT NULL CHECK (category IN ('ulasim','kesinti','cevre','etkinlik','pazar_uretici','oneri'))`
   - `content text NOT NULL` (uzunluk + boş olmayan metin `CHECK`)
   - `confirmations_count int NOT NULL DEFAULT 0` (trigger ile senkron)
   - `replies_count int NOT NULL DEFAULT 0` (trigger ile senkron)
   - `reports_count int NOT NULL DEFAULT 0` (trigger ile senkron)
   - `status text NOT NULL DEFAULT 'published' CHECK (status IN ('published','under_review','removed'))`
   - `created_at timestamptz NOT NULL DEFAULT now()`
2. `public.civic_square_confirmations` (`post_id`, `user_id`, `created_at`, `PRIMARY KEY (post_id, user_id)`) — `"Ben de gördüm / Doğruluyorum"` tek-tık sivil teyit sayacı (beğeni yerine güven sinyali).
3. `public.civic_square_reports` (`id`, `post_id`, `reporter_id`, `reason`, `created_at`, `UNIQUE (post_id, reporter_id)`) — moderasyon bildirimi.
4. **Performans / RLS:** Tüm politikalar `(select auth.uid())` InitPlan biçimiyle yazılır (Performance Advisor: 0 WARN hedefi).

### 1.4 Arayüz & Sekme Yerleşimi
- `Sosyal` sekmesinde (`tabContent.tsx`) `Şehir Meydanı` paneli (`CivicSquarePanel.tsx`):
  - 13 ilçe + 6 kategori filtre çipleri (`Ulaşım`, `Kesinti`, `Çevre`, `Etkinlik`, `Pazar / Üretici`, `Öneri`).
  - Oturum açmış kullanıcıya takma ad + metin + karakter sayacı; misafire okuma görünümü + giriş yönlendirmesi.
  - Her kartta: ilçe, kategori, takma ad, göreli zaman, `"Ben de gördüm (N)"` butonu, `"Yanıtlar (N)"` açılır thread, `"Bildir"` butonu.

---

## Bölüm 2: Uzun Vadeli Büyüme & Sürdürülebilirlik — 3 Aşamalı İş Planı

### Faz A — `city.config.ts` Çok Şehirli Çekirdek (\$0, Sıfır Risk)
- **Hedef:** Muğla'ya özgü sabitleri (il adı, plaka, 13 ilçe ve koordinatlar, bounding box, ulaşım adaptörü adı, yerel basın/RSS listesi, baraj envanteri) tek bir `src/config/city.config.ts` sözleşmesinde toplamak.
- **Kazanım:** Yeni bir şehir (ör. Aydın, Antalya, İzmir) eklemek kod kopyalamak yerine yalnızca yeni bir config + adaptör dosyasına iner; açık kaynak / belediye iş birlikleri için temiz ürün çekirdeği oluşur.
- **PR Kapsamı:** `src/config/city.config.ts` + `muglaCityConfig` + mevcut `districts.ts` ve `muglaRelevance.ts` ile geriye uyumlu köprü + birim testleri.

### Faz B — Yerel Üretici, Köy Pazarı & Ücretsiz Etkinlik Vitrini (\$0, Reklamsız)
- **Hedef:** Muğla'nın 13 ilçesindeki haftalık köy/semt pazarları, yerel kooperatifler (zeytinyağı, çam balı, narenciye, el sanatları) ve ücretsiz belediye/STK kültür etkinliklerini tek temiz vitrinde toplamak.
- **İlkeler:** Ticari reklam/sponsor yerleşimi yok; Şehir Meydanı'ndaki `Pazar / Üretici` ve `Etkinlik` kategorileriyle doğrudan beslenir + doğrulanmış ilçe pazar günleri kataloğu içerir.
- **PR Kapsamı:** `src/data/localMarkets.ts` (13 ilçe haftalık pazar günleri) + `LocalMarketsEventsPanel.tsx` + birim testleri.

### Faz C — Kurumsal / Araştırma Haftalık Brifing Şablonu (\$0, Ödeme UI'sız)
- **Hedef:** Mevcut `ExecutiveReportPanel.tsx` ve `src/utils/exportReports.ts` üzerine belediyeler, ticaret odaları, yerel basın, otel birlikleri ve üniversite araştırmacıları için tek-tık indirilebilir **Haftalık İlçe Brifingi (Markdown / Yazdırılabilir HTML-PDF)** şablonu.
- **İçerik:** Son 7 gün ilçe gündem yoğunluğu, sektör sinyalleri, MUTTAŞ kapsam özeti, su/hava/deprem özet durumu, kaynak tazelik tablosu (her zaman dürüst `fetched_at` ile).
- **Sürdürülebilirlik Yolu (İleride, Ayrı Yazılı Onayla):** Vatandaş çekirdeği ücretsiz kalırken; kurumsal abonelik, belediye/STK hibe başvuruları veya açık veri ortaklıkları bu rapor şablonu üzerinden desteklenebilir.

---

## Bölüm 3: Uygulama Sırası (Küçük, Tek Konulu PR'lar)

| Sıra | PR Konusu | Durum |
|---|---|---|
| 1 | `docs/GROWTH_AND_TOWN_SQUARE_PLAN.md` (bu doküman) | Bu PR |
| 2 | Şehir Meydanı DB migration (`civic_square_*` + RLS + trigger) + `civicSquareGuard.ts` (KVKK + küfür/hakaret filtresi) | Sıradaki PR |
| 3 | `CivicSquarePanel.tsx` (X/Bluesky tarzı akış, teyit, thread, bildirim) + `Sosyal` sekmesi entegrasyonu | PR 3 |
| 4 | Faz A: `src/config/city.config.ts` çok şehirli çekirdek | PR 4 |
| 5 | Faz B: 13 ilçe Köy Pazarı, Yerel Üretici & Ücretsiz Etkinlik Vitrini | PR 5 |
| 6 | Faz C: Haftalık Kurumsal / Araştırma Brifing Şablonu | PR 6 |
