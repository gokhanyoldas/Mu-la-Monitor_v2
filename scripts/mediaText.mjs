/**
 * Paylaşılan metin temizleme yardımcıları (Medya İzleme / bültenler).
 * Tek kaynak: src/lib/muglaRelevance.ts bu dosyayı yeniden dışa aktarır;
 * e-posta ve Telegram renderer'ları bu implementasyonu kullanır.
 */

/**
 * RSS / USGS / haber kaynağı metinlerindeki HTML varlıklarını güvenli çözümler.
 * Çift kodlanmış varlıklar (&amp;nbsp; → &nbsp; → " ") için en fazla 3 tur.
 */
export function decodeHtmlEntities(input) {
  let value = String(input ?? "");
  let prev = "";
  let rounds = 0;
  while (value !== prev && rounds < 3) {
    prev = value;
    value = value
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
      .replace(/&amp;/gi, "&")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/&quot;/gi, '"')
      .replace(/&apos;/gi, "'")
      .replace(/&#0*39;/g, "'")
      .replace(/&deg;/gi, "°")
      .replace(/&nbsp;/gi, " ")
      .replace(/&#(\d+);/g, (_match, code) => {
        const codePoint = Number(code);
        return Number.isFinite(codePoint) ? String.fromCodePoint(codePoint) : "";
      });
    rounds++;
  }
  return value.replace(/\s+/g, " ").trim();
}

/**
 * Başlıkta kendi kendini tekrarlayan yarıyı kaldırır:
 * "X - Milliyet X Milliyet" → "X - Milliyet".
 */
export function stripRepeatedTitleHalf(title) {
  const value = String(title ?? "").trim();
  if (!value) return value;

  const separators = [" - ", " | ", " : ", " • ", " · ", " – ", " — "];
  let best = null;

  for (const sep of separators) {
    const idx = value.indexOf(sep);
    if (idx < 0) continue;
    const head = value.slice(0, idx).trim();
    const tail = value.slice(idx + sep.length).trim();
    if (!head || !tail) continue;
    // "X - Milliyet X Milliyet" / "Başlık - Kaynak Başlık Kaynak": aynı etiket
    // başta ve sonda tekrarlıyorsa tekrarlanan yarıyı at, kaynağı koru.
    if (head.length >= 1) {
      const headIndex = tail.indexOf(head);
      if (headIndex >= 0) {
        const prefix = tail.slice(0, headIndex).trim();
        const suffix = tail.slice(headIndex + head.length).trim();
        if (prefix === suffix) {
          return prefix ? `${head} - ${prefix}` : head;
        }
      }
    }
    if (tail.startsWith(head)) {
      best = { head, tail };
      break;
    }
    if (tail === head) {
      best = { head, tail };
      break;
    }
    // "X - Milliyet X Milliyet" gibi kaynak etiketi aralıklı tekrar: head, tail
    // içinde en az iki kez geçiyorsa ilk tekrar önindeki kaynak etiketini koru.
    if (head.length >= 6) {
      const occurrences = tail.split(head).length - 1;
      if (occurrences >= 2) {
        const prefix = tail.slice(0, tail.indexOf(head)).trim();
        return prefix ? `${head} - ${prefix}` : head;
      }
    }
    // Kaynak etiketi aralıklı tekrar: "Başlık - Kaynak Başlık" → tail'in sonunda
    // head geçiyorsa (örn. "X - Gazete X") sadece head kalır.
    if (tail.endsWith(head)) {
      best = { head, tail };
      break;
    }
  }

  if (!best) return value;
  return best.head;
}

const EMOJI_RE = /[\u{1F300}-\u{1F9FF}\u{2600}-\u{27BF}\u{200D}\u{FE0F}]/gu;

const CLICKBAT_PREFIX_RE =
  /^(?:\s*(?:📢|🔔|🚨|⚠️|🔴|🟢|👇|🔗|📰|📣|🛑)\s*)*(?:GÜNCEL\s*HABER\s*\|\s*|SON\s*DAKİKA\s*\|\s*|SON\s*Dakika\s*\|\s*|BREAKING\s*\|\s*)/i;

const CLICKBAT_SUFFIX_RE =
  /\s*(?:Haberin\s*perde\s*arkası\s*ve\s*ayrıntıları\s*:|ayrıntılı\s*bilgi\s*için|devamını\s*okumak\s*için|haberinin\s*ayrıntıları)\s*[🔗👇📰]?\s*$/i;

const URL_RE = /https?:\/[^<>"'\s]+/gi;

const EMSC_BOT_RE = /M\s*\d[.,]\d+\s+strikes\b/i;

function trimPunct(text) {
  return String(text ?? "")
    .replace(/\s+([.,;:!])/g, "$1")
    .replace(/[.,;:!]+$/, "")
    .trim();
}

/** Emoji karakterlerini kaldırır. */
export function stripEmojis(text = "") {
  return String(text).replace(EMOJI_RE, "").replace(/\s+/g, " ").trim();
}

/**
 * Başlık önek/sonundaki tıklatma klibini ve emojileri kaldırır.
 * "📢 GÜNCEL HABER | Muğla Yatağan'da ... 👇 Haberin perde arkası ... 🔗"
 * → "Muğla Yatağan'da ..."
 */
export function stripClickbaitFromHeadline(text = "") {
  let value = stripEmojis(String(text));
  value = value.replace(CLICKBAT_PREFIX_RE, "");
  value = value.replace(CLICKBAT_SUFFIX_RE, "");
  value = value.replace(/^\s*[\|_\-:]\s*/, "").replace(/\s*[\|_\-:]\s*$/, "");
  return trimPunct(value);
}

/** Ham http/https URL'lerini metinden kaldırır. */
export function stripUrls(text = "") {
  return String(text).replace(URL_RE, " ").replace(/\s+/g, " ").trim();
}

/** #hashtag işaretini kaldırır (kelimeyi korur, örn. "# Dalaman" → "Dalaman"). */
export function stripHashtags(text = "") {
  return String(text).replace(/#\s*/g, "").replace(/\s+/g, " ").trim();
}

/**
 * Ham EMSC bot gövdesini temiz Türkçe 1 cümlelik bir özetle yeniden yazar.
 * "M3.5 strikes 25 km S of # Dalaman (Türkiye) 6 min ago. More info: ..."
 * → "Dalaman bölgesinde 3,5 büyüklüğünde deprem."
 *
 * Başlık zaten temiz bir Türkçe deprem özeti içeriyorsa boş string döner
 * (özet bırakılır / düşürülür).
 */
export function rewriteEmscBotBody(text = "", headline = "") {
  const raw = String(text ?? "");
  if (!EMSC_BOT_RE.test(raw) && !/m\.emsc\.eu/i.test(raw)) return "";

  // Başlık zaten temizse EMSC ham metni at.
  if (headline && /deprem|sarsıntı|büyüklük/i.test(headline)) return "";

  let place = "";
  const placeMatch = raw.match(/of\s+([A-Za-zŞşĞğÜüÖöÇçİı\s]+?)\s*\(/i);
  if (placeMatch) place = placeMatch[1].trim();
  if (!place) {
    const ofMatch = raw.match(/of\s+([A-Za-zŞşĞğÜüÖöÇçİı\s]+?)\s/i);
    if (ofMatch) place = ofMatch[1].trim();
  }

  let mag = "";
  const magMatch = raw.match(/M\s*(\d[.,]\d+)/i);
  if (magMatch) mag = magMatch[1].replace(".", ",");

  const cleanPlace = place.replace(/\s+/g, " ").trim();
  if (cleanPlace && mag) return `${cleanPlace} bölgesinde ${mag} büyüklüğünde deprem.`;
  if (mag) return `${mag} büyüklüğünde deprem.`;
  if (cleanPlace) return `${cleanPlace} bölgesinde deprem.`;
  return "Deprem kaydı.";
}

const DISTRICT_NAMES = new Set([
  "bodrum",
  "datça",
  "datca",
  "dalaman",
  "fethiye",
  "kavaklıdere",
  "kavaklidere",
  "köyceğiz",
  "koycegez",
  "marmaris",
  "menteşe",
  "mentese",
  "milas",
  "ortaca",
  "seydikemer",
  "ula",
  "yatağan",
  "yatagan",
  "muğla",
  "mugla",
]);

/**
 * Kaynak/etiket label temizler: ilçe adı veya e-posta benzeri Mastodon handle'ı
 * bir yayıncı olarak çıkmamalıdır. Temiz bir label döner.
 * "emsc@masto.ai" → "EMSC", "Yatağan" → "Yerel Basın".
 */
export function cleanPublisherLabel(source = "") {
  const raw = String(source ?? "").trim();
  if (!raw) return "Yerel Basın";

  const lower = raw.toLocaleLowerCase("tr-TR");

  // E-posta benzeri Mastodon handle: "emsc@masto.ai"
  const atIdx = lower.indexOf("@");
  if (atIdx >= 0) {
    if (/emsc/i.test(raw)) return "EMSC";
    const domain = raw.slice(atIdx + 1).trim();
    if (domain) return domain.charAt(0).toUpperCase() + domain.slice(1);
    return "Yerel Basın";
  }

  // İlçe adı yayıncı değildir.
  if (DISTRICT_NAMES.has(lower)) return "Yerel Basın";

  return raw;
}

/**
 * Özeti temizler: emoji, tıklatma klibi sonu, URL, hashtag, tekrar, EMSC ham metni.
 * `headline` özet zaten yeterliyse EMSC ham metni bırakmak için verilir.
 */
export function sanitizeSummary(summary = "", headline = "") {
  let value = stripEmojis(String(summary ?? ""));
  value = value.replace(CLICKBAT_SUFFIX_RE, "");
  value = stripUrls(value);
  value = stripHashtags(value);
  value = stripRepeatedTitleHalf(value);

  if (EMSC_BOT_RE.test(value) || /m\.emsc\.eu/i.test(value)) {
    return rewriteEmscBotBody(value, headline);
  }

  return trimPunct(value);
}

/**
 * Başlığı temizler: emoji, tıklatma klibi, tekrar, URL/hashtag kalıntıları.
 */
export function sanitizeHeadline(title = "") {
  let value = stripClickbaitFromHeadline(String(title ?? ""));
  value = stripRepeatedTitleHalf(value);
  value = stripUrls(stripHashtags(value));
  return trimPunct(value);
}