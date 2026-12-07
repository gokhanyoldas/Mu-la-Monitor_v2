# Muğla Monitör v2 — Editorial Quality Constitution (`taste.md`)

> **Kalıcı editöryal anayasa.** Bu dosya, tüm bülten biçimlendiriciler (Telegram, E-posta, ajan özeti), AI ajanları ve içerik üretimi pipeline'ları için **bağlayıcı kurallar** tanımlar. Hiçbir commit bu kuralları geçersiz kılmamalıdır.

---

## 1. Mutfak–Salon Ayrımı (Kitchen–Dining Separation)

**Prensip:** Dahili sistem telemetrisi, ajan jargonu, ham metrik dökümleri ve operasyonel debug satırları **asla** vatandaş bültenine (Telegram, e-posta, sosyal paylaşım) sızmamalıdır.

### 1.1 Kesinlikle Yasaklı İfadeler (Zero-Tolerance Ban List)

Aşağıdaki kalıplar **herhangi bir** citizen-facing çıktıda (bülten, e-posta, Telegram, X/IG paylaşımı) görünmemelidir. Tespit edilirse `sanitizeTelemetryText` / `sanitizeDailySummaryAgainstAlerts` / `buildDailyDigestHtml` / `buildNewsletterEmailContent` katmanlarında **tamamen silinmelidir** (boşluk/bos satır bırakmamak üzere):

| Yasaklı Kalıp | Neden | Yerine Ne Konmalı |
|---|---|---|
| `0.08 duygu`, `-0.08 ortalama duygu`, `ortalama duygu` | Ham sentiment skoru | **Sil** — duygu analizi salon için değil mutfak içindir |
| `baseline ~X/sa`, `baseline ~0.3/sa`, `×4.0 artış`, `sıçrama` | Spike-scanner telemetrisi | **Sil** — bu dahili hacim alarmı vatandaşa anlamsızdır |
| `Spike Scanner`, `spike-scan`, `spike_scan`, `Şehir Nabzı` (sadece telemetri bağlamında) | Dahili motor adı | **Sil** — "Yerel Basın", "Canlı Trafik İzleme" gibi vatandaş etiketleri kullanılmalı |
| `Protocol change:`, `protokol değişikliği` | Ham diff etiketi | **Sil** — sadece **gerçek senior atama haberi** (örn. "Muğla Valisi: Ahmet Yılmaz atandı.") varsa görünür |
| `DEMO`, `demo`, `test`, `mock` | Geliştirme artığı | **Sil** — production bülteninde yer alamaz |
| `genel` (ham kategori etiketi) | İçsel taksonomi | **Sil** — kategori "Ekonomi", "Çevre" gibi vatandaş etiketlerine çevrilmeli |
| `grup A`, `grup B`, `grup C`, `grup D`, `canlı senkronizasyon`, `senkronize edildi`, `düğüm senkronize` | Ajan orkestrasyon jargonu | **Sil** |
| `N kayıt işlendi`, `N sinyal işlendi`, `0 kayıt`, `0 sinyal`, `0 güncel` | Sayım dökümü | **Sil** — somut doğrulanmış haberin kendisi yeterlidir |
| `215 yerel gündem başlığı incelendi`, `7 çevre gündemi`, `12 ulaşım gelişmesi`, `440 protokol kaydı` | Analitik sayım | **Sil** |
| `Olumlu 5 / Olumsuz 2 / Nötr 9` | Sentiment dağılımı | **Sil** |

> **Uygulama:** `telegramDigestFormatter.mjs` içindeki `TELEMETRY_LABEL_RULES`, `ROBOTIC_SYNC_LINE_RE`, `ZERO_SIGNAL_LINE_RE`, `SPIKE_SCANNER_TELEMETRY_RE` ve `sanitizeTelemetryText` fonksiyonu bu listenin **tek yetkili uygulayıcısıdır**. Yeni bir telemetri kalıbı eklendiğinde **sadece oraya** eklenir; çağıran yerlerde (agent-format, newsletterMailer, send-digest) **tekrar edilmez**.

### 1.2 Protokol Listesi Yasakları

- **Yasak:** 30+ kişi statik protokol rosteri, "İzlenen aktif protokol kaydı: 440" sayımı, 2 satırlık personel dump'ı.
- **İzinli:** Sadece **event-driven** senior protokol haberi — `protocol_changes` tablosunda **gerçek kayıt** (atama/güncelleme) varsa, vatandaş diliyle **tek satır** haber olarak:  
  `Muğla Valisi: Seddar Yavuz atandı. (Kaynak ↗)`  
  Kaynak linki **zorunludur** (Resmi Gazete / mugla.gov.tr).

### 1.3 Trafik %100 Claim Yasaklığı

- **Yasak:** Teyitsiz (corroborated olmayan) tek başına `%100` trafik yoğunluğu claim'i, bültenin **tek öğesi** olarak görünmemelidir.
- **Kural:** `isUnrealisticTrafficAlert` / `isUnverifiedTrafficNoise` filtresi geçen kayıtlar **bastırılır**. `%85+` ve teyitli (`metadata.verified=true`) ise gösterilebilir; aksi halde "ölçülemiyor / teyit bekleniyor" dili kullanılır.
- **Hiçbir durumda** bülten **yalnızca** bir trafik satırından oluşmamalıdır (bkz. §3 Quality Gate).

---

## 2. "Dün · Bugün · Yarın" Editöryal Yapısı (Mandatory Structure)

Her günlük bülten (Telegram, E-posta, ajan özeti) **kesinlikle** üç bölümden oluşmalıdır. Boş bölüm **render edilmez** (başlık bile yazılmaz).

| Bölüm | İçerik Kriteri | Başlık (Telegram) | Başlık (E-posta) |
|---|---|---|---|
| **Dün** | Son 24–48 saatte doğrulanmış, arşivlenebilir gelişmeler (haber, olay, atama, ihale sonucu) | `📰 Dün Muğla'da` | `DÜN MUĞLA'DA` |
| **Bugün** | Aktif kesintiler, hava/fırtına/deniz uyarısı, yol kapanışı/çalışması, **gerçek** senior protokol ataması | `📍 Bugün Sokağa Çıkmadan` | `BÜĞÜN SOKAĞA ÇIKAMADAN` |
| **Yarın** | Yarına tarihli planlı kesinti, yol çalışması, fırtına uyarısı, etkinlik | `🔮 Yarın ve Yaklaşanlar` | `YARIN VE YAKLASANLAR` |

### 2.1 İkon Kuralları (Sabit)

| Bölüm | Telegram İkonu | E-posta İkonu | Not |
|---|---|---|---|
| Dün | `📰` | `📰` | Değişmez |
| Bugün | **`📍`** | **`📍`** | **`🚰` YASAK** — eski su damlası ikonu kaldırıldı |
| Yarın | `🔮` | `🔮` | Değişmez |

> **Kural:** `"Bugün Sokağa Çıkmadan"` başlığının yanında **her zaman** `📍` ikonu olmalıdır. `buildDailyDigestHtml`, `buildBugunSokagaCikamadanEmailHtml`, `buildNewsletterEmailContent` bu ikonu **hard-code** etmeli, parametre almamalıdır.

### 2.2 Kaynak Linki (Verified Clickable `Kaynak ↗`)

- Her madde (bullet) sonunda **geçerli http/https URL** varsa ` — <a href="...">Kaynak ↗</a>` (Telegram) veya ` — Kaynak ↗` (e-posta) **zorunludur**.
- Geçersiz URL (ftp, javascript:, boş, relative) **asla** link üretmemeli; `renderSourceLink` / `renderEmailBullet` boş string döndürmeli.
- Kaynak etiketi (örn. "MGM", "KGM", "Yerel Basın") **her zaman** vatandaş dostu `INTERNAL_SOURCE_LABELS` eşlemesiyle gösterilmeli.

---

## 3. Quality Gate (Ön-Gönderim Kapısı)

**Herhangi bir** bülten (Telegram, e-posta, ajan özeti) gönderilmeden **önce** şu kontrol **zorunludur**:

```typescript
function qualityGatePasses(digestItems: DigestItem[]): boolean {
  // "Gerçek, doğrulanmış" öğe sayısı ≥ 2 olmalı
  const verifiedCount = digestItems.filter(item => 
    item.sourceUrl &&                           // tıklanabilir kaynak var
    item.text.length >= 15 &&                  // anlamlı metin (≥15 karakter)
    !isBannedTelemetry(item.text)              // §1.1 yasaklı kalıp taşımıyor
  ).length;
  return verifiedCount >= 2;
}
```

- **Geçerse:** Bülten normal gönderilir.
- **Geçmezse:** Gönderim **iptal edilir** (`skipped: true, reason: "quality_gate_failed"`), **net uyarı loglanır** (`recordWarning("Quality gate failed", "Only 1 verified item; aborting dispatch")`), **hiçbir boş/tek-satır bülten asla gönderilmez**.
- Bu gate **hem** `sendDailyTelegramDigestFromAgent` **hem** `dispatchDailyNewsletterDigest` **hem** Vercel API endpoint'lerinde (`/api/telegram/send-digest`, `/api/newsletter/send-digest`) **ortak** olarak çağrılmalıdır.

---

## 4. Fallback Rendering (Boş `alert_events` Senaryosu)

Gemini `429` / rate-limit / hata durumunda `alert_events` boş gelebilir. Bu durumda bülten **asla** tek trafik satırına düşmemeli, şu **fallback zinciri** işletilmelidir:

1. **Önce:** Taze `ai_summaries` (son 48 saatte `generated_at`, tip `daily`/`executive`/`city_briefing`) → `selectPrimaryAiSummary` → `buildJournalisticDailySummary` / `formatMarkdownToTelegramHtml` → maddeler.
2. **Sonra:** `<48h` RSS/basın başlıkları (`monitor_data` kaynak `news-scrape`, `executive-report`, `reference-data`) → `buildDunMuğlaItems` / `buildBugunSokagaCikamadanItems` → maddeler.
3. **Son çare:** Yine öğe yoksa **quality gate** devreye girer (§3) → bülten **gönderilmez**, uyarı loglanır.

> **Uygulama:** `buildDailyDigestHtml` ve `buildNewsletterEmailContent` zaten `aiSummaries` ve `monitorData` parametrelerini alır. `agent-dispatch.mjs` / `agent-format.mjs` bu verileri **her zaman** Supabase'ten çekip (fallback ile birlikte) formatlayıcıya **geçirmeli**, formatlayıcı **boş alertEvents** gördüğünde yukarıdaki zinciri **otomatik** işletmeli.

---

## 5. AI Ajanları İçin Talimatlar (Agent Instructions)

Bu dosya **kod** değil **anayasadır**; ancak aşağıdaki ajanlar bu kuralları **kod içinde** uygular:

| Ajan / Modül | Sorumluluk |
|---|---|
| `scripts/agent-format.mjs` | `buildAgentTelegramDigestHtml`, `buildAgentNewsletterEmailHtml`, `buildSocialSharePack` — **tüm** çıktı `taste.md` §1–§4'e uygun olmalı. |
| `scripts/agent-dispatch.mjs` | `sendDailyTelegramDigestFromAgent`, `sendDailyNewsletterDigestFromAgent` — **quality gate** (§3) ve **fallback zinciri** (§4) burada zorlanır. |
| `api/_lib/telegramDigestFormatter.mjs` | `buildDailyDigestHtml`, `extractStructuredAlerts`, `sanitizeTelemetryText`, `buildDunMuğlaItems`, `buildBugunSokagaCikamadanItems`, `buildYarinVeYaklasanlarItems` — **tek yetkili hijyen katmanı**. |
| `api/_lib/newsletterMailer.mjs` | `buildNewsletterEmailContent`, `dispatchDailyNewsletterDigest` — e-posta spesifik render + **quality gate** tekrar kontrolü. |
| `api/telegram/send-digest.ts` | Vercel endpoint — **quality gate** son kontrol noktası. |
| `api/newsletter/send-digest.ts` | Vercel endpoint — **quality gate** son kontrol noktası. |
| `scripts/agent-dedupe.mjs` → `buildBridgeTablePayloads` | `ai_summaries` üretirken `taste.md` §1–§2'ye uygun metin üretmeli (ham metrik/telemetri yazmamalı). |

> **Yeni ajan / edge function eklendiğinde:** Bu tabloya satır eklenmeli ve PR review'da `taste.md` uyumu **zorunlu** kontrol edilmelidir.

---

## 6. Değişiklik Protokolü (Amendment Process)

1. `taste.md` **sadece** PR ile değiştirilebilir; `main` branch'e doğrudan push **yasaktır**.
2. Değişiklik PR'sinde **en az** şu testler güncellenmeli/yazılmalı:
   - `src/test/digest-quality-fixes.test.ts` (veya ilgili test dosyası)
   - `src/test/journalist-digest-quality.test.ts`
   - `src/test/newsletter-daily-delivery.test.ts`
3. `npm run typecheck && npm run lint && npx eslint --rule 'no-undef: error' scripts/agent-*.mjs` **geçmelidir**.
4. Değişiklik onaylandıktan sonra `AGENTS.md` içindeki "Son Güncelleme" tarihi ve özeti güncellenmelidir.

---

## 7. Hızlı Referans (Cheat Sheet)

| Ne Yapmalı? | Nerede? |
|---|---|
| Yasaklı telemetri stringi ekle/güncelle | `telegramDigestFormatter.mjs` → `TELEMETRY_LABEL_RULES` / `ROBOTIC_SYNC_LINE_RE` / `ZERO_SIGNAL_LINE_RE` / `SPIKE_SCANNER_TELEMETRY_RE` |
| Yeni kaynak etiketi ekle | `telegramDigestFormatter.mjs` → `INTERNAL_SOURCE_LABELS` |
| Protokol senior unvanı ekle | `telegramDigestFormatter.mjs` → `SENIOR_PROTOCOL_TITLES` |
| Quality gate eşiği değiştir | `agent-dispatch.mjs` → `qualityGatePasses` (ve `newsletterMailer.mjs` / API endpoint'lerde aynısı) |
| Fallback RSS kaynağı ekle | `agent-dispatch.mjs` veri çekme bloğu + `telegramDigestFormatter.mjs` → `buildDunMuğlaItems` |
| İkon değiştir (yalnızca tasarım revizyonunda) | `taste.md` §2.1 güncellenmeli + `telegramDigestFormatter.mjs` `buildDailyDigestHtml` + `newsletterMailer.mjs` `buildBugunSokagaCikamadanEmailHtml` |

---

**Son Güncelleme:** 2026-12-07 — PR #XX ile `taste.md` oluşturuldu; Dec 6 boş bülten bug'ı (§3, §4) ve `🚰`→`📍` ikon düzeltmesi (§2.1) kapsamlı olarak kodlanmıştır.
