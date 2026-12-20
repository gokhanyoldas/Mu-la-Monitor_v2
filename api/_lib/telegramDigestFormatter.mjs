// api/_lib/telegramDigestFormatter.mjs
// Muğla Monitör — Ortak Telegram Günlük Bülten Biçimlendirici & Veri Hijyeni Katmanı
//
// Hem Vercel Serverless (`api/telegram/send-digest.ts`) hem de 7/24 Otonom Ajan
// (`scripts/run-autonomous-agent.mjs`) tarafından ortak kullanılır:
// 1. Ham Markdown (`##`, `###`, `**`, `__`, `- `) sözdizimini temiz geçerli Telegram HTML'ine çevirir.
// 2. Asla kelime ortasından kesmez; son tam cümle veya kelime sınırında `…` ile keser.
// 3. Uyarı satırlarını tekilleştirir, başlığı tekrarlayan gövdeleri ve yinelenen kaynak öneklerini ayıklar.
// 4. "Mutfak-Salon" ayrımını uygular: dahili senkronizasyon/düğüm/0-sinyal ifadelerini vatandaş bülteninden temizler.
// 5. Protokol doğruluk koruması: yalnızca aktif Muğla protokol kayıtlarını alır, güncel Vali bilgisini doğrular.

import { buildMediaDigest, renderMediaDigestTelegramHtml } from "../../scripts/mediaDigestEngine.mjs";
import { isMuğlaRelevant } from "../../scripts/muglaRelevance.mjs";

export const TELEGRAM_MAX_MESSAGE_LENGTH = 3900;
const ALERT_MAX_VISIBLE_LENGTH = 140;
const SUMMARY_MAX_VISIBLE_LENGTH = 680;
const MONITOR_SNIPPET_MAX_LENGTH = 135;
// E-posta/Telegram uyarı kartındaki ayrı başlık ve açıklama alanlarının üst sınırları
// (kelime sınırında kesilir); aşırı uzun DB satırları kartları şişiremez.
const ALERT_CARD_TITLE_MAX_LENGTH = 120;
const ALERT_CARD_DESCRIPTION_MAX_LENGTH = 260;

// Vatandaşları organik paylaşım ve yanıt vermeye teşvik eden sıcak topluluk satırı.
// TEK KAYNAK (düz metin): hem Telegram hem e-posta bülteninin altında ortak kullanılır;
// HTML tarafı bu metni kaçışlayarak (escape) render eder, böylece metin asla dağılmaz.
export const DIGEST_COMMUNITY_FOOTER =
  "Saha gözlemlerinizi ve yerel bildirimlerinizi Muğla Monitör üzerinden iletebilir, bülteni ilgililerle paylaşabilirsiniz.";

// 25 Kasım 2026 tarihli 2026/398 sayılı Cumhurbaşkanlığı Atama Kararnamesi ile
// Muğla Valiliği'ne atanan GÜNCEL vali. Eski kayıt (Dr. İdris Akbıyık) stale'dir.
export const VERIFIED_ACTIVE_MUGLA_GOVERNOR = {
  isim: "Seddar Yavuz",
  unvan: "Muğla Valisi",
};

const MUGLA_DISTRICTS = [
  "Bodrum",
  "Dalaman",
  "Datça",
  "Fethiye",
  "Kavaklıdere",
  "Köyceğiz",
  "Marmaris",
  "Menteşe",
  "Milas",
  "Ortaca",
  "Seydikemer",
  "Ula",
  "Yatağan",
];

const CATEGORY_LABELS_TR = {
  genel: "Genel",
  ekonomi: "Ekonomi",
  cevre: "Çevre",
  turizm: "Turizm",
  ulasim: "Ulaşım",
  sosyal: "Sosyal",
  guvenlik: "Güvenlik",
  enerji: "Enerji",
  altyapi: "Altyapı",
};

// Vatandaş bülteninde "Sekme & İlçe Özetleri" altında gösterilmeyecek dahili/yinelenen sekmeler
const SKIPPED_MONITOR_CATEGORIES = new Set(["diyagram", "protokol", "ilceler"]);

// Dahili kaynak kodlarını vatandaş dostu etiketlere eşler
const INTERNAL_SOURCE_LABELS = {
  "autonomous-intel-agent": "Muğla Monitör",
  "otonom-ajan": "Muğla Monitör",
  "traffic-teyit": "Canlı Trafik İzleme",
  "spike-scan": "Şehir Nabzı",
  "spike scanner": "Şehir Nabzı",
  "news-scrape": "Yerel Basın",
  "twitter-collect": "Sosyal Akış",
  "executive-report": "Muğla Monitör",
  "city-briefing": "Muğla Monitör",
  "data-scrape": "Muğla Monitör",
  "reference-data": "Resmî Veri",
  "protocol-scrape": "Muğla Valiliği",
  tomtom: "TomTom Canlı Akış",
  afad: "AFAD",
  kandilli: "Kandilli",
  usgs: "USGS",
  muski: "MUSKİ",
  muttas: "MUTTAŞ",
};

// Kısa kısaltmalar cümle sonu sayılmamalı (örn. "Dr.", "Prof.", "Mah.", "No.", "ort.", "vb.")
const SENTENCE_ABBREVIATION_RE =
  /(?:^|[\s(])(?:dr|prof|doç|yrd|av|mh|mah|cad|sok|bul|apt|no|vb|vs|ort|yak|tl|km|sn|dk|sa|st|t\.c)\.?$/i;

// Mutfak (dahili ajan/sistem) dili tespiti — vatandaş bülteninde ASLA görünmemeli
const ROBOTIC_SYNC_LINE_RE =
  /(?:grup\s+[a-d]\b|canlı\s+senkronizasyon|senkronize\s+edildi|baraj\s+düğümü|protokol\s+düğümü|ilçe\s+düğümü|düğümü\s+senkronize|canlı\s+veritabanına\s+bağlandı|öncelikli\s+tarama)/i;

const ZERO_SIGNAL_LINE_RE =
  /(?:^|[\s(;,.])0\s+(?:güncel|yeni|aktif|barajda|kayıt|sinyal|bildirim|gelişme|sosyal|turizm|güvenlik|acil|ekonomi|enerji|yol)|son\s+0\s+sosyal|\(0\s+kayıt\)/i;

// Stale / Muğla dışı yanlış vali kaydı koruması.
// Güncel aktif Muğla Valisi Seddar Yavuz'dur (25 Kasım 2026, 2026/398 sayılı Kararname);
// eski/yanlış "Dr. İdris Akbıyık" kayıtları vatandaş bültenine asla girmemelidir.
// Türkçe-bilinçli eşleştirme: hem noktalı (İ/i) hem noktasız (ı) varyasyonları ve
// "Dr." öneki birlikte tanınır; tam ad "Seddar Yavuz" ile değiştirilir (parçalı kalmaz).
const STALE_GOVERNOR_FULL_NAME_RE =
  /(?<![\p{L}])(?:dr\.?\s*)?[iİı]dr[iİı]s\s+akb[iİı]y[iİı]k(?![\p{L}])/giu;
const STALE_GOVERNOR_SURNAME_RE = /\bakb[iİı]y[iİı]k\b/gi;

// Türkçe-bilinçli normalizasyon (normalizeTurkishForMatch) ile yaşlı vali adı tespiti.
// "Dr. İdris Akbıyık", "idrıs akbıyık", "AKBİYIK" vb. tüm varyasyonları yakalar.
function isStaleMuglaGovernorName(name) {
  const norm = normalizeTurkishForMatch(name);
  if (!norm) return false;
  return /(?:^|\s)akbiyik(?:\s|$)/.test(norm);
}

const INACTIVE_STATUS_RE = /^(?:inactive|passive|pasif|eski|archived|arsiv|removed|deleted|false|0)$/i;

// Günlük bültende (Telegram + E-Posta) kabul edilen en fazla veri yaşı.
export const DIGEST_FRESHNESS_HOURS = 48;

// USGS deprem verisi için Türkçe kompas yönü çevirici
const USGS_COMPASS_TO_TR = {
  N: "Kuzey",
  NNE: "Kuzey-Kuzey Doğu",
  NE: "Kuzey Doğu",
  ENE: "Doğu-Kuzey Doğu",
  E: "Doğu",
  ESE: "Doğu-Güney Doğu",
  SE: "Güney Doğu",
  SSE: "Güney-Güney Doğu",
  S: "Güney",
  SSW: "Güney-Güney Batı",
  SW: "Güney Batı",
  WSW: "Batı-Güney Batı",
  W: "Batı",
  WNW: "Batı-Kuzey Batı",
  NW: "Kuzey Batı",
  NNW: "Kuzey-Kuzey Batı",
};

// Türkçe kompas kısaltmaları (DGD, KD, GB, KB vb.)
const USGS_COMPASS_ABBR_TR = {
  N: "K",
  NNE: "KKD",
  NE: "KD",
  ENE: "DKD",
  E: "D",
  ESE: "DGD",
  SE: "GD",
  SSE: "GGD",
  S: "G",
  SSW: "GGB",
  SW: "GB",
  WSW: "BGB",
  W: "B",
  WNW: "BKB",
  NW: "KB",
  NNW: "KKB",
};

// Ülke kısaltmaları / yaygın bölge adları Türkçeleştirme
const USGS_REGION_TO_TR = {
  Greece: "Yunanistan",
  Turkey: "Türkiye",
  "Aegean Sea": "Ege Denizi",
  "Mediterranean Sea": "Akdeniz",
  "Marmara Sea": "Marmara Denizi",
  "Black Sea": "Karadeniz",
  Cyprus: "Kıbrıs",
  Greek: "Yunan",
  Turkish: "Türk",
};

/**
 * USGS deprem konum metnini vatandaş dostu Türkçeye çevirir.
 * Örn: "35 km ESE of Archángelos, Greece" -> "Archángelos (Yunanistan) 35 km DGD"
 * Derinlik (varsa) 1 ondalık basamağa yuvarlanarak eklenir: "45.2 km derinlikte"
 */
export function localizeUsgsLocation(rawLocation, depthKm = null) {
  if (!rawLocation || typeof rawLocation !== "string") return "";
  const text = rawLocation.trim();
  if (!text) return "";

  // "X km DIR of Place, Country" kalıbını yakala
  const match = text.match(
    /^([\d.,]+)\s*km\s+([A-Z]{1,3})\s+of\s+([^,]+)(?:,\s*(.+))?$/i
  );
  if (!match) return text; // Eşleşmezse orijinal metni döndür (güvenli düşüş)

  const [, distRaw, compassRaw, placeRaw, regionRaw] = match;
  const distance = Number(distRaw.replace(",", "."));
  const compass = compassRaw.toUpperCase();
  const place = placeRaw.trim();
  const region = regionRaw ? regionRaw.trim() : "";

  const compassTr = USGS_COMPASS_TO_TR[compass] || compass;
  // Türkçe kompas kısaltması (DGD, KD, GB, KB vb.)
  const compassAbbr = USGS_COMPASS_ABBR_TR[compass] || "";

  const regionTr = region ? USGS_REGION_TO_TR[region] || region : "";

  let result = "";
  if (place) result += place;
  if (regionTr) result += ` (${regionTr})`;
  if (Number.isFinite(distance)) result += ` ${distance} km`;
  if (compassTr) result += ` ${compassTr}`;
  if (compassAbbr && compassTr !== compassAbbr) result += ` (${compassAbbr})`;

  // Derinlik bilgisi varsa ekle (1 ondalık basamak)
  if (depthKm !== null && depthKm !== undefined) {
    const depth = Number(depthKm);
    if (Number.isFinite(depth)) {
      result += `, ${depth.toFixed(1)} km derinlikte`;
    }
  }

  return result.trim();
}

/**
 * Deprem uyarısı başlığından ham USGS konum metnini ayıklar ve yerelleştirir.
 * Başlıkta "X km DIR of Place, Country" veya "M X - Place, Country" kalıpları aranır.
 */
export function localizeEarthquakeTitle(rawTitle, alert) {
  if (!rawTitle || typeof rawTitle !== "string") return rawTitle;
  let title = rawTitle.trim();

  // 1) "35 km ESE of Archángelos, Greece" kalıbı
  // "Country" kısmında tire veya ek metin olabilir (örn. "Greece - AFAD"), sadece ilk virgül öncesini al
  const usgsMatch = title.match(
    /([\d.,]+)\s*km\s+([A-Z]{1,3})\s+of\s+([^,]+)(?:,\s*([^,\-]+))?/i
  );
  if (usgsMatch) {
    const [fullMatch, distRaw, compassRaw, placeRaw, regionRaw] = usgsMatch;
    const depthKm =
      alert?.metadata?.depth_km ?? alert?.depthKm ?? alert?.depth ?? null;
    const localized = localizeUsgsLocation(fullMatch, depthKm);
    if (localized && localized !== fullMatch) {
      title = title.replace(fullMatch, localized);
    }
  }

  // 2) "M 4.2 - 10 km NE of Datça, Turkey" kalıbı (büyüklük + konum)
  const magLocMatch = title.match(
    /\b[Mm]\s*[\d.]+\s*[-–]\s*([\d.,]+\s*km\s+[A-Z]{1,3}\s+of\s+[^,]+(?:,\s*[^,]+)?)/i
  );
  if (magLocMatch) {
    const [, locPart] = magLocMatch;
    const depthKm =
      alert?.metadata?.depth_km ?? alert?.depthKm ?? alert?.depth ?? null;
    const localized = localizeUsgsLocation(locPart, depthKm);
    if (localized && localized !== locPart) {
      title = title.replace(locPart, localized);
    }
  }

  return title;
}

/**
 * Uyarı başlığından ve gövdesinden ham domain uzantılarını (örn. "Aksiyon.com.TR")
 * temizler ki Telegram/E-posta istemcileri ortadaki noktayı URL olarak auto-link yapmasın.
 */
export function stripDomainExtensionsFromTitle(rawTitle) {
  if (!rawTitle || typeof rawTitle !== "string") return rawTitle;
  // Yaygın TLD'ler ve alt domain kalıpları: "site.com.tr", "site.org", "site.com" vb.
  // Kelime içindeki noktaları (örn. "örnek.site.com") yakalar, cümle sonu noktalarını korur.
  // .co.uk, .gov.tr, .edu.tr gibi iki parçalı TLD'ler de dahil
  // ÖNEMLİ: Uzun TLD'ler (co.uk, com.tr, net.tr, org.tr, gov.tr, edu.tr) KISA TLD'lerden (com, net, org, co, io, tv, me, vb.) ÖNCE yazılmalı
  const longTlds = "co\\.uk|com\\.tr|net\\.tr|org\\.tr|gov\\.tr|edu\\.tr";
  const shortTlds = "com|net|org|tr|gov|edu|io|co|tv|me|info|biz|app|dev|ai";
  const allTlds = `${longTlds}|${shortTlds}`;

  return rawTitle
    .replace(
      new RegExp(`\\b([a-z0-9-]+(?:\\.[a-z0-9-]+){1,4}\\.(?:${allTlds})(?:\\.tr)?)`, "gi"),
      (match) => {
        // Domain uzantısını kaldır, sadece site adını bırak
        return match
          .replace(new RegExp(`\\.(?:${allTlds})(\\.tr)?$`, "i"), "")
          .replace(/\.tr$/i, "");
      }
    )
    // "Aksiyon.com.TR" -> "Aksiyon" (büyük/küçük harf duyarsız)
    .replace(
      new RegExp(`\\b([A-Za-zÇĞİÖŞÜçğıöşü0-9-]{3,})\\.(?:${shortTlds})\\.tr\\b`, "gi"),
      "$1"
    )
    // "site.com" -> "site" (sadece bilinen TLD'ler için)
    .replace(
      new RegExp(`\\b([A-Za-zÇĞİÖŞÜçğıöşü0-9-]{3,})\\.(?:${allTlds})\\b`, "gi"),
      "$1"
    );
}

// Dahili telemetri / kod etiketlerini vatandaş dostu Türkçeye çeviren kural listesi.
// (Örn. `fire_disaster`, `tourism`, `Spike Scanner`, `baseline ~0.3/sa`, `0 kayıt işlendi`)
const TELEMETRY_LABEL_RULES = [
  [/\bfire[_ ]?disaster\b/gi, "Yangın/Afet"],
  [/\binfrastructure[_ ]?transport\b/gi, "Ulaşım/Altyapı"],
  [/\btourism\b/gi, "Turizm"],
  [/\bgovernance\b/gi, "Yönetişim"],
  [/\bcrisis\b/gi, "Acil Durum"],
  [/\bspike[ _-]?scanner\b/gi, "Şehir Nabzı"],
  [/\bspike[ _-]?scan\b/gi, "Şehir Nabzı"],
  // "(baseline ~0.3/sa, ×4.0 artış)" gibi dahili tarayıcı parantezlerini tümden kaldır
  [/\s*\(\s*baseline\b[^)]*\)/gi, ""],
  [/\bbaseline\s*~?\s*[\d.,]+\s*\/?\s*(?:sa|saat)\b/gi, ""],
  [/\b×\s*[\d.,]+\s*artış\b/gi, ""],
  [/\b\d+\s+(?:kayıt|sinyal)\s+işlendi\b/gi, ""],
  [/\bkayıt\s+işlendi\b/gi, ""],
  // Duygu ortalaması ve boş sektör sayımı dökümleri (editoryal olarak yasak):
  // "-0.08 ortalama duygu", "215 yerel gündem başlığı incelendi", "7 çevre gündemi",
  // "12 ulaşım gelişmesi", "440 protokol kaydı", "Olumlu 5 / Olumsuz 2 / Nötr 9"
  [/-?\b\d+[.,]\d+\s+ortalama\s+duygu\b/gi, ""],
  [/\bortalama\s+duygu\s*[:=]?\s*-?\d+[.,]\d+\b/gi, ""],
  [
    /\b\d+\s+(?:yerel\s+gündem\s+başlığı|çevre\s+gündemi|ulaşım\s+gelişmesi|protokol\s+(?:kaydı|üyesi)|güvenlik\s+gelişmesi|ekonomi\s+(?:gelişmesi|sinyali)|turizm\s+sinyali)(?:\s+(?:incelendi|işlendi|doğrulandı))?/gi,
    "",
  ],
  [/\bson\s+\d+\s+(?:sosyal\/?basın\s+gönderisi|haber(?:ler)?)\s+analiz\s+edildi\b/gi, ""],
  [
    /\b\d+\s+güncel\s+(?:haber\/?sosyal\s+gönderi|haber|başlık)(?:\s+(?:analiz\s+edildi|incelendi|işlendi))?/gi,
    "",
  ],
  [/\bolumlu\s+\d+\s*\/\s*olumsuz\s+\d+\s*\/\s*n[oö]tr\s+\d+\b/gi, ""],
   // taste.md §1.1: Yasaklı telemetri kalıpları - tamamen silinmeli
   [/\bprotocol\s+change:?/gi, ""],
   [/\bprotokol\s+değişikliği\b/gi, ""],
   [/\bDEMO\b/gi, ""],
];

// Vatandaşa ASLA gösterilmemesi gereken dahili tarayıcı (spike-scanner) telemetri uyarıları.
// Bunlar sistem hacim sıçraması bildirimleridir: "Ani yoğunluk sıçraması", "Şehir Nabzı",
// "Son 1 saatte N gönderi (baseline ..., ×X artış)" gibi başlık/gövde metinleri taşırlar.
const SPIKE_SCANNER_TELEMETRY_RE =
  /(?:ani\s+yo[gğ]unluk\s+s[iı][cç]ramas[iı])|(?:[şs]ehir\s+nabz[iı])|(?:son\s+\d+\s+saatte\s+\d+\s+g[oö]nderi)|(?:baseline\s*~?\s*[\d.,]+)|(?:[×x]\s*[\d.,]+\s*art[ıi][şs])/i;
const SPIKE_SCANNER_SOURCE_RE = /\bspike[ _-]?scan(?:ner)?\b/i;

/**
 * Dahili telemetri kaynaklı (spike-scanner / hacim sıçraması) bir uyarıyı tespit eder.
 * Bu kayıtlar vatandaş bültenine (Telegram + E-Posta) asla girmemelidir.
 */
export function isSuppressedInternalAlert(alert) {
  if (!alert || typeof alert !== "object") return false;
  const source = String(alert.source || "").trim();
  if (source && SPIKE_SCANNER_SOURCE_RE.test(source)) return true;
  const haystack = [alert.title, alert.description, alert.summary, alert.body, alert.message]
    .filter((value) => typeof value === "string" && value.trim())
    .join(" ");
  if (!haystack) return false;
  return SPIKE_SCANNER_TELEMETRY_RE.test(haystack);
}

// Bültene girmemesi gereken mikro-deprem eşiği (M < 3.0 hissedilmez, gürültüdür).
export const MICRO_EARTHQUAKE_MAGNITUDE_THRESHOLD = 3.0;
const EARTHQUAKE_HINT_RE = /deprem|sismik|earthquake|afad|kandilli/i;

/** Uyarı kaydının deprem ile ilgili olup olmadığını tespit eder. */
export function isEarthquakeAlert(alert) {
  if (!alert || typeof alert !== "object") return false;
  const type = String(
    alert.type || alert.category || alert.metadata?.type || alert.metadata?.category || ""
  )
    .trim()
    .toLowerCase();
  if (type === "deprem" || type === "earthquake") return true;
  const haystack = [alert.title, alert.description, alert.summary, alert.body, alert.message]
    .filter((value) => typeof value === "string" && value.trim())
    .join(" ");
  return EARTHQUAKE_HINT_RE.test(haystack);
}

/** Uyarı kaydından deprem büyüklüğünü (magnitude) çıkarır; yoksa `null`. */
export function extractEarthquakeMagnitude(alert) {
  if (!alert || typeof alert !== "object") return null;
  const numericCandidates = [
    alert.magnitude,
    alert.mag,
    alert.metadata?.magnitude,
    alert.metadata?.mag,
  ];
  for (const candidate of numericCandidates) {
    if (candidate === null || candidate === undefined || candidate === "") continue;
    const value = Number(candidate);
    if (Number.isFinite(value) && value > 0 && value < 10) return value;
  }
  const haystack = [alert.title, alert.description, alert.summary, alert.body, alert.message]
    .filter((value) => typeof value === "string" && value.trim())
    .join(" ");
  if (!haystack) return null;
  const normalized = haystack.replace(/(\d),(\d)/g, "$1.$2");
  const match =
    normalized.match(/([0-9](?:\.[0-9]{1,2})?)\s*(?:büyüklüğünde|büyüklüğü|şiddetinde|magnitude)/i) ||
    normalized.match(/\b(?:m|mw|ml)\s*[:=]?\s*([0-9](?:\.[0-9]{1,2})?)/i);
  if (!match) return null;
  const value = Number(match[1]);
  return Number.isFinite(value) && value > 0 && value < 10 ? value : null;
}

/**
 * Mikro-deprem (M < 3.0) uyarılarını tespit eder. Bunlar vatandaş bültenine girmemelidir;
 * yalnızca hissedilir/önemli depremler (M ≥ 3.0) yüzeye çıkar.
 */
export function isMicroEarthquakeAlert(alert) {
  if (!isEarthquakeAlert(alert)) return false;
  const magnitude = extractEarthquakeMagnitude(alert);
  return magnitude !== null && magnitude < MICRO_EARTHQUAKE_MAGNITUDE_THRESHOLD;
}

// Telegram/HTML çıktısında ham görünmemesi gereken yaygın HTML varlıkları (entity).
const NAMED_HTML_ENTITIES = {
  nbsp: " ",
  amp: "&",
  quot: '"',
  apos: "'",
  lt: "<",
  gt: ">",
  hellip: "…",
  mdash: "—",
  ndash: "–",
  laquo: "«",
  raquo: "»",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  middot: "·",
  bull: "•",
  euro: "€",
  deg: "°",
  times: "×",
  shy: "",
};

export function getIstanbulDateKey(now = new Date()) {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "Europe/Istanbul",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

export function formatTurkishDateHeader(now = new Date()) {
  try {
    return new Intl.DateTimeFormat("tr-TR", {
      timeZone: "Europe/Istanbul",
      day: "numeric",
      month: "long",
      year: "numeric",
      weekday: "long",
    }).format(now);
  } catch {
    return getIstanbulDateKey(now);
  }
}

const TURKISH_MONTHS = new Map([
  ["ocak", 0],
  ["şubat", 1],
  ["mart", 2],
  ["nisan", 3],
  ["mayıs", 4],
  ["haziran", 5],
  ["temmuz", 6],
  ["ağustos", 7],
  ["eylül", 8],
  ["ekim", 9],
  ["kasım", 10],
  ["aralık", 11],
]);

/**
 * `formatTurkishDateHeader` ile üretilen "28 Kasım 2026 Cumartesi" biçimindeki
 * tarih başlığını geri Date nesnesine çevirir. `buildDailyDigestHtml` içinde
 * `now` açıkça verilmediğinde referans zaman olarak kullanılır.
 */
export function parseTurkishDateHeader(dateHeader) {
  if (typeof dateHeader !== "string") return null;
  const match = dateHeader.match(/^(\d{1,2})\s+([A-Za-zÇçĞğİıÖöŞşÜü]+)\s+(\d{4})\b/);
  if (!match) return null;
  const day = Number.parseInt(match[1], 10);
  const monthName = match[2].toLocaleLowerCase("tr-TR");
  const year = Number.parseInt(match[3], 10);
  const month = TURKISH_MONTHS.get(monthName);
  if (month === undefined || !Number.isFinite(day) || !Number.isFinite(year)) return null;
  return new Date(Date.UTC(year, month, day));
}

/**
 * Ham metindeki HTML varlıklarını (`&nbsp;`, `&amp;`, `&quot;`, `&#39;`, `&#x27;` ...)
 * kaçışlamadan ÖNCE temiz karakterlere/boşluklara çözer. Böylece Telegram/E-Posta
 * çıktısında ham `&nbsp;&nbsp;` asla görünmez.
 */
export function decodeHtmlEntities(input) {
  let text = String(input ?? "");
  if (!text || !text.includes("&")) return text;

  // Çift kodlanmış varlıkları da (`&amp;nbsp;`) yakalamak için sınırlı döngü
  for (let pass = 0; pass < 3 && text.includes("&"); pass += 1) {
    const before = text;
    text = text
      .replace(/&#x([0-9a-fA-F]+);/g, (match, hex) => {
        const code = Number.parseInt(hex, 16);
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : match;
      })
      .replace(/&#(\d+);/g, (match, dec) => {
        const code = Number.parseInt(dec, 10);
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : match;
      })
      .replace(/&([a-zA-Z][a-zA-Z0-9]*);/g, (match, name) => {
        const key = name.toLowerCase();
        return Object.prototype.hasOwnProperty.call(NAMED_HTML_ENTITIES, key)
          ? NAMED_HTML_ENTITIES[key]
          : match;
      });
    if (text === before) break;
  }
  return text;
}

/**
 * Dahili telemetri/kod etiketlerini (`fire_disaster`, `tourism`, `Spike Scanner`,
 * `baseline ~0.3/sa`, `N kayıt işlendi`) vatandaş dostu Türkçeye çevirir veya kaldırır.
 */
/**
 * Kuru bürokratik "-mıştır / -miştir / -mektedir" kalıplarını sıcak, aktif ve
 * doğrudan gazeteci Türkçesine çevirir (ör. "kapatılmıştır" -> "kapatıldı").
 * Yalnızca bilinen, güvenli fiil çekimlerini dönüştürür; uydurma metin üretmez.
 */
const BUREAUCRATIC_TONE_RULES = [
  [/\btespit\s+edilmiştir\b/gi, "tespit edildi"],
  [/\btespit\s+edilmektedir\b/gi, "tespit ediliyor"],
  [/\bedilmiştir\b/gi, "edildi"],
  [/\bedilmektedir\b/gi, "ediliyor"],
  [/\bbildirilmiştir\b/gi, "bildirildi"],
  [/\bbildirilmektedir\b/gi, "bildiriliyor"],
  [/\bkaydedilmiştir\b/gi, "kaydedildi"],
  [/\bkaydedilmektedir\b/gi, "kaydediliyor"],
  [/\bbaşlatılmıştır\b/gi, "başlatıldı"],
  [/\btamamlanmıştır\b/gi, "tamamlandı"],
  [/\bkapatılmıştır\b/gi, "kapatıldı"],
  [/\baçılmıştır\b/gi, "açıldı"],
  [/\byapılmıştır\b/gi, "yapıldı"],
  [/\bverilmiştir\b/gi, "verildi"],
  [/\bolunmuştur\b/gi, "olundu"],
  [/\bolunmaktadır\b/gi, "olunuyor"],
  [/\bugulanmıştır\b/gi, "uygulandı"],
  [/uygulanmaktad[iı]r\b/gi, "uygulanıyor"],
  [/\bgerekmektedir\b/gi, "gerekiyor"],
  [/\bulunmaktadır\b/gi, "bulunuyor"],
];

export function softenBureaucraticTone(input) {
  let text = String(input ?? "");
  if (!text) return "";
  for (const [pattern, replacement] of BUREAUCRATIC_TONE_RULES) {
    text = text.replace(pattern, replacement);
  }
  return text;
}

export function sanitizeTelemetryText(input) {
  let text = decodeHtmlEntities(input);
  if (!text) return "";
  for (const [pattern, replacement] of TELEMETRY_LABEL_RULES) {
    text = text.replace(pattern, replacement);
  }
  return softenBureaucraticTone(
    text
      // Sayım dökümü silindikten sonra artakalan boş etiketleri ("Çevre:", "Ulaşım:") temizle
      .replace(/\b(?:ekonomi|çevre|turizm|ulaşım|sosyal|güvenlik|protokol|genel)\s*:\s*(?=[.,;!?]|$)/gi, "")
      .replace(/\s{2,}/g, " ")
      .replace(/\s+([.,;:!?])/g, "$1")
      .replace(/\(\s*[,;]?\s*\)/g, "")
      .trim()
  );
}

export function escapeTelegramHtml(input) {
  return decodeHtmlEntities(input)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Günlük bültende kabul edilen en fazla veri yaşına göre ISO kesim zamanı üretir
 * (varsayılan 48 saat). Supabase sorgularında `created_at=gte.<cutoff>` olarak kullanılır.
 */
export function getFreshnessCutoffIso(now = new Date(), hours = DIGEST_FRESHNESS_HOURS) {
  const base = now instanceof Date ? now.getTime() : Date.parse(String(now));
  const safeBase = Number.isFinite(base) ? base : Date.now();
  return new Date(safeBase - hours * 3600 * 1000).toISOString();
}

function readRowFreshnessMs(row, fields) {
  for (const field of fields) {
    // `metadata.published_at` gibi iç içe alanları da destekle: haber kaynağının
    // gerçek yayın tarihi, ingest anındaki `created_at`'ten önce değerlendirilmelidir.
    const raw = field.startsWith("metadata.")
      ? row?.metadata?.[field.slice("metadata.".length)]
      : row?.[field];
    if (!raw) continue;
    const value = String(raw).trim();
    if (!value) continue;
    // Yalnızca tarih (`YYYY-MM-DD`) ise günün sonuna kadar geçerli say
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      const ms = Date.parse(`${value}T23:59:59.999Z`);
      if (Number.isFinite(ms)) return ms;
      continue;
    }
    const ms = Date.parse(value);
    if (Number.isFinite(ms)) return ms;
  }
  return null;
}

/**
 * Satırları zaman damgasına göre son `hours` saatle sınırlar:
 * - Zaman damgası olan ve kesimden eski satırlar (örn. aylar önceki yangın arşivi) ELENİR.
 * - Zaman damgası hiç olmayan satırlar (eski şema / canlı fallback) korunur.
 */
export function filterRowsByFreshness(rows, fields, now = new Date(), hours = DIGEST_FRESHNESS_HOURS) {
  const list = Array.isArray(rows) ? rows : [];
  const base = now instanceof Date ? now.getTime() : Date.parse(String(now));
  const safeBase = Number.isFinite(base) ? base : Date.now();
  const cutoff = safeBase - hours * 3600 * 1000;
  return list.filter((row) => {
    const ms = readRowFreshnessMs(row, fields);
    if (ms === null) return true;
    return ms >= cutoff;
  });
}

/**
 * Uyarı kayıtlarının tazelik/sıralama alanları: önce olayın GERÇEK yayın/olay tarihi,
 * en son ingest anındaki `created_at`. Hem 48 saat filtresi hem en-yeni-önce sıralaması
 * aynı sırayı kullanır; böylece bülten teslimi ile özet aynı kümeyi görür.
 */
export const ALERT_RECENCY_FIELDS = [
  "metadata.published_at",
  "published_at",
  "occurred_at",
  "detected_at",
  "created_at",
  "timestamp",
];

/**
 * Satırları en yeni (en güncel zaman damgası) önce olacak şekilde sıralar. Zaman damgası
 * olmayan satırlar en sona düşer; eşitlikte özgün sıra korunur (stable). Böylece yeni kabul
 * edilen uyarılar eski depo satırları tarafından sınırın dışına itilmez.
 */
export function sortRowsByRecency(rows, fields = ALERT_RECENCY_FIELDS) {
  const list = Array.isArray(rows) ? rows : [];
  return list
    .map((row, index) => ({ row, index, ms: readRowFreshnessMs(row, fields) }))
    .sort((a, b) => {
      const am = a.ms === null ? -Infinity : a.ms;
      const bm = b.ms === null ? -Infinity : b.ms;
      if (bm !== am) return bm - am;
      return a.index - b.index;
    })
    .map((entry) => entry.row);
}

export function sanitizePublicSiteUrl(raw) {
  const fallback = "https://muglamonitor.vercel.app";
  if (!raw || typeof raw !== "string") return fallback;
  const trimmed = raw.trim();
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString().replace(/\/+$/, "");
    }
  } catch {
    // geçersiz URL
  }
  return fallback;
}

function normalizeTurkishForMatch(input) {
  return String(input ?? "")
    .toLocaleLowerCase("tr-TR")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/ı/g, "i")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/**
 * İki bölümü de kapsayan başlık dedup anahtarı üretir: normalized title + district.
 * sourceUrl'e ihtiyaç duymadan, farklı kaynaklardan gelen aynı haberin tekilleştirilmesini sağlar.
 */
function makeDedupKey(title, district) {
  const normTitle = normalizeTurkishForMatch(String(title || "")).slice(0, 120);
  const normDistrict = normalizeTurkishForMatch(String(district || "")).trim();
  return `${normTitle}|||${normDistrict}`;
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Metni asla kelime ortasından kesmeden son tam cümle veya kelime sınırında kısaltır.
 * Kısaltma yapıldığında cümle sonu değilse (veya `alwaysEllipsis` açıksa) sonuna `…` ekler.
 */
export function truncateAtBoundary(rawText, maxLength, options = {}) {
  const { preferSentence = true } = options;
  const text = String(rawText ?? "").replace(/\s+/g, " ").trim();
  if (!text) return "";
  if (maxLength <= 1) return "…";
  if (text.length <= maxLength) return text;

  const budget = maxLength - 1; // `…` için 1 karakter rezerve et
  const slice = text.slice(0, budget);

  if (preferSentence) {
    // Son tam cümle bitişini ara (ondalık sayılar 44.8 ve "Dr." gibi kısaltmalar hariç)
    const minSentencePos = Math.floor(budget * 0.45);
    let lastSentenceEnd = -1;
    for (let i = slice.length - 1; i >= minSentencePos; i -= 1) {
      const ch = slice[i];
      if (ch !== "." && ch !== "!" && ch !== "?") continue;
      const nextChar = text[i + 1];
      // Ondalık sayı (örn. 44.8) veya URL parçası değilse
      if (ch === "." && /\d/.test(slice[i - 1] || "") && /\d/.test(nextChar || "")) {
        continue;
      }
      if (nextChar && !/\s/.test(nextChar)) continue;
      const beforePunct = slice.slice(0, i);
      if (ch === "." && SENTENCE_ABBREVIATION_RE.test(beforePunct)) continue;
      lastSentenceEnd = i;
      break;
    }
    if (lastSentenceEnd !== -1) {
      return slice.slice(0, lastSentenceEnd + 1).trimEnd();
    }
  }

  // Tam kelime sınırında kes: kesme noktası tam bir kelimenin sonundaysa o kelimeyi koru
  const nextCharAfterSlice = text[budget];
  let wordBoundaryText = slice;
  if (nextCharAfterSlice && !/[\s,.;:!?()[\]—–\-/]/.test(nextCharAfterSlice)) {
    const lastSpaceIdx = slice.lastIndexOf(" ");
    if (lastSpaceIdx > 0) {
      wordBoundaryText = slice.slice(0, lastSpaceIdx);
    }
  }

  // Sonda kalan noktalama / ayırıcı karakterleri temizle ve `…` ekle
  const cleaned = wordBoundaryText.replace(/[\s,;:—–\-/(]+$/g, "").trimEnd();
  if (!cleaned) {
    return `${slice.trimEnd()}…`;
  }
  return `${cleaned}…`;
}

/**
 * Satır içi Markdown sözdizimini (`**kalın**`, `__kalın__`, `*italik*`, `_italik_`,
 * `[etiket](url)`, `` `kod` ``) parçalara ayırır; kalan ham Markdown işaretlerini temizler.
 */
function parseInlineMarkdownTokens(rawLine) {
  // Markdown bağlantılarını `[etiket](url)` -> `etiket` olarak sadeleştir
  let line = String(rawLine ?? "")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/`([^`\n]+)`/g, "$1");

  const tokens = [];
  const tokenRe =
    /\*\*([^*\n]+?)\*\*|__([^_\n]+?)__|(?<![\p{L}\p{N}*])\*([^*\n]+?)\*(?![\p{L}\p{N}*])|(?<![\p{L}\p{N}_])_([^_\n]+?)_(?![\p{L}\p{N}_])/gu;

  let lastIndex = 0;
  let match;
  while ((match = tokenRe.exec(line)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ style: "plain", text: line.slice(lastIndex, match.index) });
    }
    if (match[1] !== undefined) {
      tokens.push({ style: "bold", text: match[1] });
    } else if (match[2] !== undefined) {
      tokens.push({ style: "bold", text: match[2] });
    } else if (match[3] !== undefined) {
      tokens.push({ style: "italic", text: match[3] });
    } else if (match[4] !== undefined) {
      tokens.push({ style: "italic", text: match[4] });
    }
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < line.length) {
    tokens.push({ style: "plain", text: line.slice(lastIndex) });
  }

  // Kapanmamış/artık ham Markdown işaretlerini (`**`, `__`, `##`, `` ` ``) temizle ve boşlukları normalleştir
  const cleanedTokens = [];
  for (const tok of tokens) {
    const text = tok.text
      .replace(/#{2,6}\s*/g, "")
      .replace(/\*{2,}/g, "")
      .replace(/_{2,}/g, "")
      .replace(/`+/g, "")
      .replace(/[ \t]+/g, " ");
    if (!text) continue;
    cleanedTokens.push({ style: tok.style, text });
  }
  if (cleanedTokens.length > 0) {
    cleanedTokens[0].text = cleanedTokens[0].text.replace(/^\s+/, "");
    const lastIdx = cleanedTokens.length - 1;
    cleanedTokens[lastIdx].text = cleanedTokens[lastIdx].text.replace(/\s+$/, "");
  }
  return cleanedTokens.filter((tok) => tok.text.length > 0);
}

/**
 * Token dizisini görünür karakter sınırında kelime/cümle bütünlüğünü koruyarak kırpar
 * ve güvenli Telegram HTML (`<b>`, `<i>`) olarak derler.
 */
function renderTokensToTelegramHtml(tokens, maxVisibleChars, preferSentence = true) {
  // Düz metni, kaynak token indekslerini koruyarak karakter karakter haritala.
  // Böylece kırpma her zaman TAM kelime/cümle sınırında olur, token içi stilsiz bozulmaz.
  const plainChars = [];
  for (let ti = 0; ti < tokens.length; ti += 1) {
    const txt = tokens[ti].text;
    for (let oi = 0; oi < txt.length; oi += 1) {
      const ch = txt[oi];
      if (/\s/.test(ch)) {
        if (plainChars.length > 0 && plainChars[plainChars.length - 1].ch !== " ") {
          plainChars.push({ ti, ch: " " });
        }
      } else {
        plainChars.push({ ti, ch });
      }
    }
  }
  while (plainChars.length > 0 && plainChars[plainChars.length - 1].ch === " ") plainChars.pop();
  while (plainChars.length > 0 && plainChars[0].ch === " ") plainChars.shift();

  const fullPlain = plainChars.map((c) => c.ch).join("");
  if (!fullPlain) return { html: "", plainLength: 0, truncated: false };

  if (fullPlain.length <= maxVisibleChars) {
    const html = tokens
      .map((t) => {
        const escaped = escapeTelegramHtml(t.text);
        if (t.style === "bold") return `<b>${escaped}</b>`;
        if (t.style === "italic") return `<i>${escaped}</i>`;
        return escaped;
      })
      .join("")
      .replace(/[ \t]{2,}/g, " ")
      .trim();
    return { html, plainLength: fullPlain.length, truncated: false };
  }

  // Sınırı aşıyorsa düz metni cümle/kelime sınırında kes, sonra karakter→token haritasıyla
  // yalnızca korunan karakterleri yeniden birleştir (kelime ortasından asla kesmez).
  const truncatedPlain = truncateAtBoundary(fullPlain, maxVisibleChars, { preferSentence });
  const hasEllipsis = truncatedPlain.endsWith("…");
  const keepLen = hasEllipsis ? truncatedPlain.length - 1 : truncatedPlain.length;

  const parts = [];
  let currentTi = -1;
  let buffer = "";
  const flush = () => {
    if (buffer && currentTi >= 0) {
      const escaped = escapeTelegramHtml(buffer);
      const style = tokens[currentTi]?.style;
      if (style === "bold") parts.push(`<b>${escaped}</b>`);
      else if (style === "italic") parts.push(`<i>${escaped}</i>`);
      else parts.push(escaped);
    }
    buffer = "";
  };

  for (let i = 0; i < keepLen && i < plainChars.length; i += 1) {
    const c = plainChars[i];
    if (c.ti !== currentTi) {
      flush();
      currentTi = c.ti;
      buffer = c.ch;
    } else {
      buffer += c.ch;
    }
  }
  flush();

  let html = parts.join("").replace(/[ \t]{2,}/g, " ").trimEnd();
  if (hasEllipsis) {
    // Kapanan etiketin hemen öncesindeki artık noktalama/boşluğu temizlemeden dışına ekle
    html = html.replace(/([\s,;:—–\-/(]+)(<\/(?:b|i)>)?$/g, "$2").trimEnd();
    html = `${html}…`;
  }
  return { html, plainLength: truncatedPlain.length, truncated: true };
}

/**
 * Ham düz metinden tüm Markdown sözdizimini temizler (başlık/uyarı/özet metinleri için).
 */
export function stripMarkdownPlain(input) {
  if (!input || typeof input !== "string") return "";
  return decodeHtmlEntities(input)
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^[-*+]\s+/gm, "")
    .replace(/\*{1,3}([^*\n]+?)\*{1,3}/g, "$1")
    .replace(/_{1,3}([^_\n]+?)_{1,3}/g, "$1")
    .replace(/\*{2,}|_{2,}|`+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * `ai_summaries` içeriğindeki Markdown'ı temiz, okunabilir Telegram HTML'ine dönüştürür.
 * - `##` / `###` başlıkları `<b>...</b>` olur.
 * - `**kalın**` / `__kalın__` -> `<b>...</b>`, `*italik*` -> `<i>...</i>`.
 * - `- ` liste maddeleri `• ` olur.
 * - Asla kelime ortasından veya açık HTML etiketi ortasından kesmez.
 */
export function formatMarkdownToTelegramHtml(rawMarkdown, maxVisibleChars = SUMMARY_MAX_VISIBLE_LENGTH) {
  if (!rawMarkdown || typeof rawMarkdown !== "string") return "";

  const normalized = decodeHtmlEntities(rawMarkdown)
    .replace(/\r\n?/g, "\n")
    .replace(/```[a-zA-Z0-9_-]*\n?/g, "")
    .replace(/```/g, "")
    .trim();

  if (!normalized) return "";

  const rawLines = normalized.split("\n");
  const outLines = [];
  let usedChars = 0;

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    // Yatay çizgileri (`---`, `***`, `___`) atla
    if (/^[-*_]{3,}$/.test(trimmed)) continue;

    // Dahili ajan grup bilgisini, senkronizasyon dilini ve eski vali bilgisini sadeleştir
    const sanitizedLine = sanitizeTelemetryText(trimmed)
      .replace(/\s*\(Grup\s+[A-D]\s*[—–-]\s*[^)]+\)/gi, "")
      .replace(/\bGrup\s+[A-D]\s+canlı\s+senkronizasyon\b[^.!?]*/gi, "")
      .replace(STALE_GOVERNOR_FULL_NAME_RE, VERIFIED_ACTIVE_MUGLA_GOVERNOR.isim)
      .replace(STALE_GOVERNOR_SURNAME_RE, VERIFIED_ACTIVE_MUGLA_GOVERNOR.isim)
      .replace(/\bsenkronize\s+edildi\b/gi, "güncellendi")
      .trim();

    if (!sanitizedLine) continue;

    const remaining = maxVisibleChars - usedChars;
    if (remaining < 20) break;

    // Markdown başlık (`#`, `##`, `###`, ...)
    const headingMatch = sanitizedLine.match(/^#{1,6}\s+(.+)$/);
    if (headingMatch) {
      const cleanHeading = stripMarkdownPlain(headingMatch[1]).replace(/[:#]+$/g, "").trim();
      if (!cleanHeading) continue;
      // Başlık tek başına bütçe sonunda kalmasın (ardından içerik sığabilecekse ekle)
      if (remaining < cleanHeading.length + 30 && outLines.length > 0) break;
      const truncatedHeading = truncateAtBoundary(cleanHeading, Math.min(remaining, 90), {
        preferSentence: false,
      });
      if (outLines.length > 0) {
        outLines.push("");
      }
      outLines.push(`<b>${escapeTelegramHtml(truncatedHeading)}</b>`);
      usedChars += truncatedHeading.length + 2;
      continue;
    }

    // Markdown liste maddesi (`- `, `* `, `+ `, `• `, `1. `)
    const bulletMatch = sanitizedLine.match(/^(?:[-*+•]|\d+[.)])\s+(.+)$/);
    if (bulletMatch) {
      const bodyText = bulletMatch[1].trim();
      if (!bodyText) continue;
      const tokens = parseInlineMarkdownTokens(bodyText);
      const rendered = renderTokensToTelegramHtml(tokens, Math.max(20, remaining - 2), true);
      if (!rendered.html) continue;
      outLines.push(`• ${rendered.html}`);
      usedChars += rendered.plainLength + 3;
      if (rendered.truncated) break;
      continue;
    }

    // Normal paragraf satırı
    const tokens = parseInlineMarkdownTokens(sanitizedLine);
    const rendered = renderTokensToTelegramHtml(tokens, remaining, true);
    if (!rendered.html) continue;
    outLines.push(rendered.html);
    usedChars += rendered.plainLength + 1;
    if (rendered.truncated) break;
  }

  return outLines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

function cleanSourceLabel(rawSource, metadata) {
  const candidates = [
    metadata?.source_name,
    metadata?.sourceName,
    metadata?.source,
    rawSource,
  ];

  for (const cand of candidates) {
    if (typeof cand !== "string") continue;
    const trimmed = cand.trim();
    if (!trimmed) continue;
    const key = trimmed.toLocaleLowerCase("tr-TR");
    if (INTERNAL_SOURCE_LABELS[key]) {
      return INTERNAL_SOURCE_LABELS[key];
    }
    // Ham URL ise hostname'i sadeleştir
    if (/^https?:\/\//i.test(trimmed)) {
      try {
        return new URL(trimmed).hostname.replace(/^www\./i, "");
      } catch {
        continue;
      }
    }
    return stripMarkdownPlain(sanitizeTelemetryText(trimmed)).slice(0, 42);
  }
  return "";
}

/**
 * Alert kaynağının geçerli http:/https: URL'sini döndürür (bülten kaynak bağlantısı için).
 * metadata.source_url, metadata.sourceUrl, url, link alanlarını dener;
 * sadece http:/https: şemalı URL'leri kabul eder.
 */
function extractAlertSourceUrl(alert) {
  if (!alert || typeof alert !== "object") return "";
  const candidates = [
    alert?.metadata?.source_url,
    alert?.metadata?.sourceUrl,
    alert?.url,
    alert?.link,
    alert?.source_url,
    alert?.sourceUrl,
  ];
  for (const cand of candidates) {
    if (typeof cand !== "string" || !cand.trim()) continue;
    try {
      const parsed = new URL(cand.trim());
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        return parsed.toString().replace(/\/+$/, "");
      }
    } catch {
      continue;
    }
  }
  return "";
}

function extractDistrictForAlert(alert, rawTitle, rawBody) {
  const explicitCandidates = [
    alert?.district,
    alert?.region,
    alert?.district_name,
    alert?.metadata?.district,
    alert?.metadata?.region,
  ];
  for (const cand of explicitCandidates) {
    if (typeof cand !== "string" || !cand.trim()) continue;
    const normCand = normalizeTurkishForMatch(cand);
    const matched = MUGLA_DISTRICTS.find((d) => normalizeTurkishForMatch(d) === normCand);
    if (matched) return matched;
  }

  // Başlıkta `[İlçe]` biçimi varsa öncelikle onu yakala
  const bracketMatch = rawTitle.match(/^\[([^\]]{2,30})\]/);
  if (bracketMatch) {
    const normBracket = normalizeTurkishForMatch(bracketMatch[1]);
    const matched = MUGLA_DISTRICTS.find((d) => normalizeTurkishForMatch(d) === normBracket);
    if (matched) return matched;
  }

  // Başlıkta ve gövdede Muğla ilçelerinden birini ara
  const normTitle = normalizeTurkishForMatch(rawTitle);
  for (const district of MUGLA_DISTRICTS) {
    if (normTitle.includes(normalizeTurkishForMatch(district))) return district;
  }
  const normBody = normalizeTurkishForMatch(rawBody);
  for (const district of MUGLA_DISTRICTS) {
    if (normBody.includes(normalizeTurkishForMatch(district))) return district;
  }

  return "Muğla";
}

function stripRedundantPrefixesFromTitle(rawTitle, district, sourceLabel) {
  let title = stripMarkdownPlain(sanitizeTelemetryText(rawTitle));
  let prev = "";

  // Kaynak ve köşeli ilçe öneklerini yinelemeli temizle (örn. "AFAD: [Bodrum] Bodrum: ...")
  while (title !== prev) {
    prev = title;

    // `[Bodrum]` veya `[AFAD]` gibi başlangıç köşeli ayraçlarını kaldır
    if (district) {
      const distRe = new RegExp(`^\\[\\s*${escapeRegExp(district)}\\s*\\]\\s*[:\\-—–|]*\\s*`, "i");
      title = title.replace(distRe, "");
      const distColonRe = new RegExp(`^${escapeRegExp(district)}\\s*[:|—–-]\\s+`, "i");
      title = title.replace(distColonRe, "");
    }

    if (sourceLabel) {
      const srcBracketRe = new RegExp(
        `^\\[\\s*${escapeRegExp(sourceLabel)}\\s*\\]\\s*[:\\-—–|]*\\s*`,
        "i"
      );
      title = title.replace(srcBracketRe, "");
      const srcPrefixRe = new RegExp(`^${escapeRegExp(sourceLabel)}\\s*[:|—–-]\\s+`, "i");
      title = title.replace(srcPrefixRe, "");
      const srcSuffixRe = new RegExp(
        `\\s*(?:[:|—–-]\\s*${escapeRegExp(sourceLabel)}|\\(\\s*${escapeRegExp(sourceLabel)}\\s*\\))\\s*$`,
        "i"
      );
      title = title.replace(srcSuffixRe, "");
    }

    // Bilinen haber/kurum kısaltma öneklerini de kontrol et (örn. "SON DAKİKA:", "HABER:")
    title = title.replace(/^(?:son\s+dakika|acil\s+uyarı)\s*[:|—–-]\s+/i, "");
    title = title.trim();
  }

  return title;
}

/**
 * Başlık, gövdenin kelime ortasında kesilmiş bir ön eki mi? (örn. başlık
 * "...itibariyle Bod", gövde "...itibariyle Bodrum yarımadasında ...").
 * Böylece yarım kelime bültene sızmaz; başlık gövdenin tam cümlesiyle iyileştirilir.
 */
function isMidWordTruncation(cleanTitle, cleanBody) {
  if (!cleanTitle || !cleanBody) return false;
  const title = cleanTitle.trim();
  const body = cleanBody.trim();
  if (title.length < 12 || body.length <= title.length) return false;
  // Gövde, başlıkla (büyük/küçük harf duyarsız) başlıyor mu?
  if (body.slice(0, title.length).toLocaleLowerCase("tr-TR") !== title.toLocaleLowerCase("tr-TR")) {
    return false;
  }
  // Başlık cümle sonu işaretiyle bitmiyorsa ve gövde hemen bir harfle devam ediyorsa
  // bu bir kelime-ortası kesintisidir (normal ayrı başlık/gövde boşlukla ayrılır).
  if (/[.!?…:;]$/.test(title)) return false;
  const nextChar = body.charAt(title.length);
  return /[\p{L}]/u.test(nextChar);
}

function isBodyDuplicateOfTitle(cleanTitle, cleanBody) {
  if (!cleanBody) return true;
  const normTitle = normalizeTurkishForMatch(cleanTitle);
  const normBody = normalizeTurkishForMatch(cleanBody);
  if (!normBody) return true;
  if (!normTitle) return false;

  if (normBody === normTitle) return true;
  if (normBody.startsWith(normTitle)) return true;
  if (normTitle.startsWith(normBody)) return true;
  if (normTitle.length >= 16 && normBody.includes(normTitle)) return true;

  // Yüksek kelime örtüşmesi (>= %75) varsa tekrardır
  const titleWords = new Set(normTitle.split(" ").filter((w) => w.length >= 3));
  const bodyWords = normBody.split(" ").filter((w) => w.length >= 3);
  if (titleWords.size >= 3 && bodyWords.length >= 3) {
    let overlap = 0;
    for (const w of bodyWords) {
      if (titleWords.has(w)) overlap += 1;
    }
    const minLen = Math.min(titleWords.size, bodyWords.length);
    if (overlap / minLen >= 0.75) return true;
  }

  return false;
}

// Başlıklara "yapışık" eklenmiş kare/daire renk emojileri (🟥 🟧 🟨 🟩 🟦 🟪 ⬛ ⬜ 🔴 🟠 🟡 ...)
const LEADING_ALERT_EMOJI_RE =
  /^[\s\uFEFF]*(?:[\u{1F534}\u{1F535}\u{1F7E0}-\u{1F7EB}\u{26AA}\u{26AB}\u{2B1B}\u{2B1C}]+\s*)+/u;

/** Bir uyarı başlığının başına yapıştırılmış kare/daire emojisini temizler. */
function stripLeadingAlertEmoji(rawText) {
  return String(rawText ?? "").replace(LEADING_ALERT_EMOJI_RE, "").trim();
}

function severityRankOf(severity) {
  return severity === "critical" ? 3 : severity === "high" ? 2 : 1;
}

/** Metindeki ilk "%NN" yoğunluk yüzdesini sayı olarak çıkarır. */
function extractTrafficDensityPct(text) {
  const match = String(text ?? "").match(/%\s?(\d{1,3})/);
  if (!match) return null;
  const value = Number(match[1]);
  return Number.isFinite(value) ? value : null;
}

/**
 * "Trafik"/"Trafik anomali" YOĞUNLUK uyarılarını tanır; bunlar aynı ilçe için
 * tekilleştirilerek gösterilmelidir (çelişkili %74 / %72 önlenir).
 *
 * ÖNEMLİ: Kaza / yol kapanması gibi olaylar trafik ailesi SAYILMAZ. Yalnızca:
 * - `type === "traffic"`, VEYA
 * - normalize başlık/gövdede yoğunluk sinyali (`yogunlug` / `anomali`) + `%NN` değeri
 *   birlikte bulunan kayıtlar bu aileye girer.
 */
function isTrafficFamilyAlert(rawTitle, alert, rawBody = "") {
  const type = String(alert?.type || alert?.metadata?.type || "").trim().toLowerCase();
  if (type === "traffic") return true;
  const rawCombined = `${rawTitle} ${rawBody}`;
  if (!/%\s?\d{1,3}/.test(rawCombined)) return false;
  const norm = normalizeTurkishForMatch(rawCombined);
  return /\byogunlug/.test(norm) || /\banomali/.test(norm);
}

/** İlçe adına Türkçe bulunma hâli ekini üretir (Bodrum'da, Marmaris'te, Fethiye'de ...). */
function turkishLocativeSuffix(name) {
  const lower = String(name ?? "").toLocaleLowerCase("tr-TR");
  const vowels = "aeıioöuü";
  let lastVowel = "";
  for (let i = lower.length - 1; i >= 0; i -= 1) {
    if (vowels.includes(lower[i])) {
      lastVowel = lower[i];
      break;
    }
  }
  const frontVowels = "eiöü";
  const hardConsonants = "fstkçşhp";
  let suffix = frontVowels.includes(lastVowel) ? "de" : "da";
  if (hardConsonants.includes(lower.slice(-1))) suffix = suffix.replace("d", "t");
  return `'${suffix}`;
}

/**
 * Trafik uyarısından temiz, gazeteci üslubu tek satırlık başlık üretir:
 * "Trafik: Bodrum: Bodrum yoğunluğu %74" -> "Bodrum'da trafik yoğunluğu %74".
 *
 * Teyitsiz veya düşük güvenli (%100 probe yanılgısı, < %85) trafik verisi için
 * kesin "%100" ifadesi kullanılmaz; bunun yerine "ölçülemiyor / teyit bekleniyor"
 * dizgisi döner.
 *
 * @param district - Muğla ilçesi adı
 * @param rawTitle - Ham başlık
 * @param rawBody - Ham gövde
 * @param alert - Tam alert nesnesi (teyit kontrolü için; opsiyonel)
 */
function buildTrafficHeadline(district, rawTitle, rawBody, alert) {
  const density = extractTrafficDensityPct(rawBody) ?? extractTrafficDensityPct(rawTitle);
  const normAll = normalizeTurkishForMatch(`${rawTitle} ${rawBody}`);
  const isAnomaly = /anomali|ani artis|yukselis|sicrama/.test(normAll);
  const place = `${district}${turkishLocativeSuffix(district)}`;

  // Teyit kontrolü: alert nesnesi varsa hasTrafficVerification kullanır.
  let isVerified = false;
  if (alert && typeof alert === "object") {
    isVerified = hasTrafficVerification(alert);
  }

  // Teyitsiz %100 veya < %85 yoğunluk: kesin ifade kullanma
  if (density !== null && !isVerified) {
    if (density >= UNREALISTIC_TRAFFIC_DENSITY_THRESHOLD || density < SEVERE_CONGESTION_PCT) {
      return isAnomaly
        ? `${place} trafik yoğunluğu ani artış gösterdi (ölçülemiyor / teyit bekleniyor)`
        : `${place} trafik yoğunluğu (ölçülemiyor / teyit bekleniyor)`;
    }
  }

  const densityText = density !== null ? ` %${density}` : "";
  return isAnomaly
    ? `${place} trafik yoğunluğu ani artış gösterdi${densityText}`
    : `${place} trafik yoğunluğu${densityText}`;
}

// TomTom probe gürültüsünden kaynaklanan gerçek dışı %100 (tam tıkanıklık) değerleri:
// kış aylarında sık görülen bu uç değerler vatandaş bülteninde yanlış alarmdır.
export const UNREALISTIC_TRAFFIC_DENSITY_THRESHOLD = 100;

/**
 * Gerçek dışı trafik yoğunluğu uyarısını (örn. kışın `%100`) tespit eder. Trafik ailesine
 * girmeyen kaza/kapanma kayıtları bu filtreden etkilenmez.
 */
export function isUnrealisticTrafficAlert(alert) {
  if (!alert || typeof alert !== "object") return false;
  // Teyitli (corroborated) trafik uyarıları gerçek dışı %100 bile olsa KORUNUR;
  // yalnızca teyitsiz probe okumaları bastırılır.
  if (hasTrafficVerification(alert)) return false;
  const rawTitle = typeof alert.title === "string" ? alert.title.trim() : "";
  const rawBodyCandidate = alert.description || alert.summary || alert.body || alert.message || "";
  const rawBody = typeof rawBodyCandidate === "string" ? rawBodyCandidate.trim() : "";
  if (!isTrafficFamilyAlert(rawTitle, alert, rawBody)) return false;
  const density = extractTrafficDensityPct(rawBody) ?? extractTrafficDensityPct(rawTitle);
  return density !== null && density >= UNREALISTIC_TRAFFIC_DENSITY_THRESHOLD;
}

/**
 * Günlük vatandaş bülteninden (Telegram + E-Posta) tamamen çıkarılması gereken uyarıları
 * tek noktadan tespit eder: dahili spike-scanner telemetrisi, mikro-deprem (M < 3.0) ve
 * gerçek dışı %100 trafik yoğunluğu.
 */
export function isSuppressedDigestAlert(alert) {
  return (
    isSuppressedInternalAlert(alert) ||
    isMicroEarthquakeAlert(alert) ||
    isUnrealisticTrafficAlert(alert)
  );
}

/**
 * Bir `alert_events` satırının ait olduğu Muğla ilçesini (ya da il düzeyi `"Muğla"`
 * yedeğini) çözer. Bölgesel grupla sınırlı özet, yalnızca kendi ilçe kümesine (ve il
 * düzeyi uyarılara) ait kayıtları sayıp alıntılamak için bunu kullanır.
 */
export function extractAlertDistrict(alert) {
  const rawTitle =
    typeof alert?.title === "string" ? stripLeadingAlertEmoji(alert.title.trim()) : "";
  const rawBodyCandidate =
    alert?.description || alert?.summary || alert?.body || alert?.message || "";
  const rawBody = typeof rawBodyCandidate === "string" ? rawBodyCandidate.trim() : "";
  return extractDistrictForAlert(alert, rawTitle, rawBody);
}

/**
 * Vatandaşa gösterilmeye değer, doğrulanmış trafik/altyapı olayı mı?
 * - Gerçek kaza, kapanma, ağır hasar veya doğal afet (heyelan/sel) sinyali varsa: göster.
 * - Aksi halde %100 (ve üzeri) yoğunluk, TomTom'un kırsal ilçelerdeki gerçek dışı
 *   kış "yüzde yüz tıkanıklık" yanılgısıdır → bastırılır.
 * - Teyitli olay yoksa ve yoğunluk <%85 ise düşük/orta gürültü sayılır → bastırılır.
 */
const VERIFIED_TRAFFIC_INCIDENT_RE =
  /(?:kaza|çarpış|zincirleme|can kaybı|yaral|facia|devril|takla|kapan|kapalı|heyelan|göçük|çökme|su baskını|patlama|yangın|barikat|yol kapal|\bsel\b|sel bas|taşkın)/i;
const SEVERE_CONGESTION_PCT = 85;

function isVerifiedTrafficIncidentText(text) {
  return VERIFIED_TRAFFIC_INCIDENT_RE.test(String(text ?? ""));
}

/**
 * Metinde açık bir trafik/yoğunluk sinyali var mı?
 * Yalnızca "yoğunluk(ları)" / "trafik yoğunluğu" / "tıkanıklık" gibi trafik-density
 * ifadeleri yeterlidir. Ekonomi/enerji "%100 değişiklik" gibi trafik-olmayan
 * yüzdelik anomaliler trafik sayılmaz ve ASLA bastırılmaz.
 */
function hasTrafficDensitySignal(rawTitle, rawBody) {
  const norm = normalizeTurkishForMatch(`${rawTitle} ${rawBody}`);
  if (!norm) return false;
  return /yogunlug|trafik yogunlugu|tikanik|trafik sikismasi/.test(norm);
}

/**
 * Teyitli (corroborated) trafik uyarısı mı?
 * `traffic-teyit` edge function'ı doğrulandığında `metadata.verified=true` ve
 * `metadata.verified_sources=[...]` yazar. Bu tür kayıtlar %100 bile olsa bastırılmaz.
 */
function hasTrafficVerification(alert) {
  if (!alert || typeof alert !== "object") return false;
  const meta = alert.metadata && typeof alert.metadata === "object" ? alert.metadata : {};
  if (alert.verified === true || meta.verified === true || meta.corroborated === true) {
    return true;
  }
  const sources = meta.verified_sources ?? meta.verifiedSources ?? alert.verified_sources;
  return Array.isArray(sources) && sources.length > 0;
}

export function isUnverifiedTrafficNoise(rawTitle, rawBody) {
  // Trafik-density sinyali yoksa (%100 ekonomi/enerji anomalisi dahil) bastırma UYGULANMAZ.
  if (!hasTrafficDensitySignal(rawTitle, rawBody)) return false;
  if (isVerifiedTrafficIncidentText(`${rawTitle} ${rawBody}`)) return false;
  const density = extractTrafficDensityPct(rawBody) ?? extractTrafficDensityPct(rawTitle);
  if (density === null) return false; // Yoğunluk bilgisi yoksa standart eleme geçerli
  if (density >= 100) return true; // %100 kış/probe yanılgısı (teyitsiz)
  if (density < SEVERE_CONGESTION_PCT) return true; // Teyitli ağır tıkanıklık değil
  return false; // %85+ ağır tıkanıklık (teyitli sayılır)
}

const EARTHQUAKE_RE = /(?:\bdeprem\b|\bearthquake\b|\bsars(?:ıntı|inti)\b)/i;

/** Metindeki deprem büyüklüğünü (M, Mw, "2.4 büyüklüğünde" ...) sayı olarak çıkarır. */
export function extractMagnitude(rawText) {
  const text = String(rawText ?? "");
  const patterns = [
    /\b(?:m|mw|ml|mb|magnitude|büyüklük|büyüklüğünde|şiddetinde)\s*[:=]?\s*(\d(?:[.,]\d+)?)/i,
    /(\d(?:[.,]\d+)?)\s*(?:büyüklük|büyüklüğünde|şiddetinde|magnitude|\bmw\b|\bml\b|\bm\b)/i,
  ];
  for (const re of patterns) {
    const match = text.match(re);
    if (match) {
      const value = Number(match[1].replace(",", "."));
      if (Number.isFinite(value)) return value;
    }
  }
  return null;
}

/**
 * Mikro-deprem (M < 3.0) kayıtlarını tespit eder. Bunlar vatandaş bülteninde
 * gürültü yaratır; yalnızca hissedilen/anlamlı depremler gösterilmelidir.
 * Büyüklük bilgisi yoksa bastırılmaz (doğrulanamayan veri korunur).
 */
export function isMicroEarthquake(alert) {
  if (!alert || typeof alert !== "object") return false;
  const haystack = [alert.title, alert.description, alert.summary, alert.body, alert.message]
    .filter((value) => typeof value === "string" && value.trim())
    .join(" ");
  const type = String(alert.type || alert.category || "").toLowerCase();
  const isQuake = EARTHQUAKE_RE.test(haystack) || type === "deprem";
  if (!isQuake) return false;
  const rawMag = alert.magnitude ?? alert.mag ?? extractMagnitude(haystack);
  const mag = rawMag === null || rawMag === undefined || rawMag === "" ? null : Number(rawMag);
  if (mag === null || !Number.isFinite(mag)) return false;
  return mag < 3.0;
}

/**
 * `alert_events` kayıtlarını tekilleştirip temiz yapılandırılmış öğelere dönüştürür
 * (hem Telegram hem E-Posta bülteni tarafından ortak kullanılır).
 *
 * - Kaza / yol kapanması gibi olaylar trafik yoğunluk ailesine SOKULMAZ (bkz. `isTrafficFamilyAlert`).
 * - Trafik ailesi ilçe başına en güçlü temsilciyle değiştirilir ve bu temsilci, uyarı sınırı
 *   (`maxAlerts`) uygulanmadan ÖNCE ilk görülme konumuna yerleştirilir; böylece en güçlü trafik
 *   uyarısı sıradan uyarıların ardında kalıp düşmez.
 * - Başlık/açıklama kelime sınırında sınırlanır; başlık bütçede yer bırakıyorsa tekrar olmayan
 *   açıklamadan kısa bir alıntı `headline`a eklenir.
 */
export function extractStructuredAlerts(alerts, maxAlerts = 4) {
  const list = Array.isArray(alerts) ? alerts : [];

  // Strict Muğla allowlist: yabancı (Muğla sınırları dışında) depremler ve
  // Muğla/ilçe referansı içermeyen uyarılar REDDEDilir. Ülke kara listesi YOK;
  // sadece coğrafi sınır (lat 35.0–38.2, lon 26.0–30.5) ve metin allowlist'i kullanılır.
  const MUGLA_DISTRICT_SET = new Set([
    "Bodrum", "Datça", "Dalaman", "Fethiye", "Kavaklıdere", "Köyceğiz",
    "Marmaris", "Menteşe", "Milas", "Ortaca", "Seydikemer", "Ula", "Yatağan",
  ]);
  const muglaFilteredList = list.filter((alert) => {
    if (!alert || typeof alert !== "object") return false;
    // District alanı Muğla ilçesiyle doğrulanmışsa kabul et
    const district = String(alert?.district || "").trim();
    if (district && MUGLA_DISTRICT_SET.has(district)) return true;
    const text = [
      alert.title,
      alert.description,
      alert.summary,
      alert.body,
      alert.message,
    ]
      .filter((value) => typeof value === "string" && value.trim())
      .join(" ");
    return isMuğlaRelevant(text);
  });

  const readSeverity = (alert) => {
    const sev = String(alert?.severity || "").toLowerCase();
    return sev === "critical" || sev === "kritik"
      ? "critical"
      : sev === "high" || sev === "yuksek" || sev === "yüksek"
        ? "high"
        : "medium";
  };

  const readText = (alert) => {
    const rawTitle =
      typeof alert?.title === "string" ? stripLeadingAlertEmoji(alert.title.trim()) : "";
    const rawBodyCandidate = alert?.description || alert?.summary || alert?.body || alert?.message || "";
    const rawBody = typeof rawBodyCandidate === "string" ? rawBodyCandidate.trim() : "";
    // Deprem uyarıları için USGS konum yerelleştirmesi ve domain uzantısı temizliği
    let cleanTitle = rawTitle;
    if (isEarthquakeAlert(alert)) {
      cleanTitle = localizeEarthquakeTitle(rawTitle, alert);
    }
    cleanTitle = stripDomainExtensionsFromTitle(cleanTitle);
    return { rawTitle: cleanTitle, rawBody };
  };

  // 1. Geçiş: her ilçe için en güçlü trafik kaydını (en yüksek şiddet, sonra en yüksek
  // yoğunluk) ve o ilçenin trafik kaydının ilk görülme konumunu belirle.
  const bestTrafficByDistrict = new Map();
  const firstTrafficIndexByDistrict = new Map();
  muglaFilteredList.forEach((alert, index) => {
    if (isSuppressedDigestAlert(alert)) return;
    const { rawTitle, rawBody } = readText(alert);
    if (!rawTitle) return;
    if (!isTrafficFamilyAlert(rawTitle, alert, rawBody)) return;

    const district = extractDistrictForAlert(alert, rawTitle, rawBody);
    if (!firstTrafficIndexByDistrict.has(district)) {
      firstTrafficIndexByDistrict.set(district, index);
    }
    const severity = readSeverity(alert);
    const density = extractTrafficDensityPct(rawBody) ?? extractTrafficDensityPct(rawTitle) ?? 0;
    const existing = bestTrafficByDistrict.get(district);
    if (
      !existing ||
      severityRankOf(severity) > severityRankOf(existing.severity) ||
      (severityRankOf(severity) === severityRankOf(existing.severity) && density > existing.density)
    ) {
      bestTrafficByDistrict.set(district, { severity, density, alert });
    }
  });

  // 2. Geçiş: trafik ailesini ilçe başına en güçlü temsilciyle (ilk görülme konumunda) değiştir;
  // sıradan uyarılar özgün sırasını korur. Böylece en güçlü trafik uyarısı `maxAlerts`
  // sınırı uygulanmadan önce listeye girer, eski depo kayıtları onu dışarı itemez.
  const preparedAlerts = [];
  muglaFilteredList.forEach((alert, index) => {
    if (isSuppressedDigestAlert(alert)) return;
    const { rawTitle, rawBody } = readText(alert);
    if (!rawTitle) return;
    if (isTrafficFamilyAlert(rawTitle, alert, rawBody)) {
      const district = extractDistrictForAlert(alert, rawTitle, rawBody);
      if (firstTrafficIndexByDistrict.get(district) !== index) return;
      const best = bestTrafficByDistrict.get(district);
      preparedAlerts.push(best?.alert ? best.alert : alert);
      return;
    }
    preparedAlerts.push(alert);
  });

  const seenKeys = new Set();
  const items = [];

  for (const alert of preparedAlerts) {
    const { rawTitle, rawBody } = readText(alert);
    if (!rawTitle) continue;

    const severity = readSeverity(alert);
    const icon = severity === "critical" ? "🔴" : severity === "high" ? "🟠" : "🟡";

    const district = extractDistrictForAlert(alert, rawTitle, rawBody);
    const sourceLabel = cleanSourceLabel(alert.source, alert.metadata);
    const isTraffic = isTrafficFamilyAlert(rawTitle, alert, rawBody);

    // Görünür uzunluk bütçesi: `${icon} [${district}] ${headline}${sourcePart}` <= 140
    const prefixPlain = `${icon} [${district}] `;
    const sourcePlain = sourceLabel ? ` — ${sourceLabel}` : "";
    const headlineBudget = Math.max(36, ALERT_MAX_VISIBLE_LENGTH - prefixPlain.length - sourcePlain.length);

    let titlePart;
    let descriptionPart = "";

    if (isTraffic) {
      const dedupeKey = `${normalizeTurkishForMatch(district)}|__traffic__`;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);
      titlePart = buildTrafficHeadline(district, rawTitle, rawBody, alert);
    } else {
      let cleanTitle = stripRedundantPrefixesFromTitle(rawTitle, district, sourceLabel);
      const cleanBody = stripRedundantPrefixesFromTitle(rawBody, district, sourceLabel);
      // İyileştirme: başlık gövdenin kelime-ortasında kesilmiş ön eki ise başlığı
      // gövdenin tam cümlesine çevir; "itibariyle Bod" gibi yarım kelime bültene girmez.
      const healedTitle =
        cleanBody && isMidWordTruncation(cleanTitle, cleanBody) ? cleanBody : cleanTitle;
      const duplicateBody = isBodyDuplicateOfTitle(healedTitle, cleanBody);

      const dedupeKey = `${normalizeTurkishForMatch(district)}|${normalizeTurkishForMatch(healedTitle).slice(0, 80)}`;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);

      titlePart = healedTitle;
      descriptionPart = duplicateBody ? "" : cleanBody;
    }

    if (!titlePart) continue;

    // E-posta kartındaki ayrı başlık/açıklama alanları kelime sınırında sınırlanır (kart şişmez).
    const boundedTitle = truncateAtBoundary(titlePart, ALERT_CARD_TITLE_MAX_LENGTH, {
      preferSentence: false,
    });
    const boundedDescription = descriptionPart
      ? truncateAtBoundary(descriptionPart, ALERT_CARD_DESCRIPTION_MAX_LENGTH, {
          preferSentence: false,
        })
      : "";

    // Başlık bütçede yer bırakıyorsa, tekrar olmayan açıklamadan kelime sınırında kısa bir
    // alıntı `headline`a katılır; açıklama tümden düşürülmez.
    const roomForDescription = headlineBudget - boundedTitle.length - 2;
    const headlineSource =
      descriptionPart && roomForDescription >= 12
        ? `${boundedTitle}: ${descriptionPart}`
        : boundedTitle;
    const headline = truncateAtBoundary(headlineSource, headlineBudget, {
      preferSentence: false,
    });
    if (!headline) continue;

    const sourceUrl = extractAlertSourceUrl(alert);
    items.push({
      icon,
      severity,
      district,
      headline,
      sourceLabel,
      title: boundedTitle,
      description: boundedDescription,
      sourceUrl,
    });

    if (items.length >= maxAlerts) break;
  }

  return items;
}

/**
 * `alert_events` kayıtlarını tekilleştirip her biri en fazla 140 görünür karakterlik
 * temiz Telegram HTML satırlarına dönüştürür:
 * `🟠 <b>[İlçe]</b> Temiz kısa başlık — <i>Kaynak</i>`
 */
function renderAlertItemForTelegram(item) {
  const sourceHtml = item.sourceLabel ? ` — <i>${escapeTelegramHtml(item.sourceLabel)}</i>` : "";
  return `${item.icon} <b>[${escapeTelegramHtml(item.district)}]</b> ${escapeTelegramHtml(item.headline)}${sourceHtml}`;
}

export function formatAlertsForTelegram(alerts, maxAlerts = 4) {
  return extractStructuredAlerts(alerts, maxAlerts).map((item) => renderAlertItemForTelegram(item));
}

/**
 * Bir sekmenin `metrics` nesnesinden YALNIZCA somut, doğrulanmış ve eyleme dönük
 * vatandaş bilgisini üretir. Analitik/dahili sayımlar (`N gündemi`, `N gelişmesi`,
 * `N başlık incelendi`, duygu ortalaması, sıçrama çarpanı) KESİNLİKLE gösterilmez;
 * gerçek doğrulanmış bilgi yoksa ilgili sekme bültenden tamamen çıkarılır ("" döner).
 */
function buildCitizenMetricSummary(catKey, metrics) {
  if (!metrics || typeof metrics !== "object") return "";

  const num = (v) => {
    if (v === null || v === undefined || v === "") return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };

  if (catKey === "ekonomi") {
    // Statik, her gün tekrarlayan "Yerel yönetim bütçesi X Milyar ₺ (Y)" satırı YASAK.
    // Yalnızca bu turda doğrulanan, gerçekten yeni bir bütçe/ihale/yatırım gelişmesi varsa onu göster.
    const updates =
      metrics.economyUpdates && typeof metrics.economyUpdates === "object"
        ? metrics.economyUpdates
        : null;
    const items = Array.isArray(updates?.items) ? updates.items : [];
    const freshItem = items.find(
      (item) => item && typeof item.title === "string" && item.title.trim()
    );
    if (freshItem) {
      const amount =
        typeof freshItem.amountLabel === "string" && freshItem.amountLabel.trim()
          ? ` — ${freshItem.amountLabel.trim()}`
          : "";
      return `${freshItem.title.trim()}${amount}`;
    }
    return "";
  }

  if (catKey === "cevre") {
    const avgOcc = num(metrics.avgOccupancyPct);
    const verifiedCount = num(metrics.verifiedDamCount) ?? 0;
    const damCount = num(metrics.damCount) ?? 0;
    if (avgOcc !== null && verifiedCount > 0) {
      return `Baraj doluluğu ort. %${avgOcc} (${verifiedCount}/${damCount || verifiedCount} baraj)`;
    }
    if (verifiedCount > 0) {
      return `${verifiedCount} barajda güncel ölçüm paylaşıldı`;
    }
    return "";
  }

  if (catKey === "turizm") {
    const occ = num(metrics.hotelOccupancyPct);
    const tourists =
      typeof metrics.annualTourists === "string" && metrics.annualTourists.trim()
        ? metrics.annualTourists.trim()
        : "";
    const passengers =
      typeof metrics.airportPassengers === "string" && metrics.airportPassengers.trim()
        ? metrics.airportPassengers.trim()
        : "";
    const parts = [];
    if (occ !== null) parts.push(`Otel doluluğu %${occ}`);
    if (tourists) parts.push(`Turist: ${tourists}`);
    if (passengers) parts.push(`Havalimanı yolcu: ${passengers}`);
    return parts.join(" · ");
  }

  if (catKey === "ulasim") {
    const incidents = num(metrics.activeIncidentsCount) ?? 0;
    if (incidents > 0) return `Yol ve altyapıda ${incidents} aktif bildirim`;
    return "";
  }

  if (catKey === "enerji") {
    const outages = num(metrics.activeOutagesCount) ?? 0;
    if (outages <= 0) return "";
    const provider =
      typeof metrics.provider === "string" && metrics.provider.trim()
        ? metrics.provider.trim()
        : "ADM Elektrik";
    // Yalnızca etkilenen ilçe/saat bilgisi VERİLEN kesintileri göster.
    // Ham sayım (örn. "ADM Elektrik: 5 aktif kesinti") bültene eklenmez.
    const affectedDistricts =
      Array.isArray(metrics.affectedDistricts) && metrics.affectedDistricts.length > 0
        ? metrics.affectedDistricts.filter(Boolean).join(", ")
        : null;
    const affectedHours =
      typeof metrics.affectedHours === "string" && metrics.affectedHours.trim()
        ? metrics.affectedHours.trim()
        : null;
    if (!affectedDistricts && !affectedHours) return "";
    const details = [];
    if (affectedDistricts) details.push(`ilçeler: ${affectedDistricts}`);
    if (affectedHours) details.push(`saatler: ${affectedHours}`);
    return `${provider} — ${details.join("; ")}`;
  }

  // `sosyal`, `guvenlik`, `genel` gibi sekmeler yalnızca analitik sayım/duygu ortalaması
  // taşır; bunlar Günün Özeti ve Güncel Uyarılar bölümlerinde zaten işlenir. Ham sayım
  // dökümü olarak bültene eklenmez.
  return "";
}

function sanitizeCitizenMonitorText(rawText) {
  let text = sanitizeTelemetryText(stripMarkdownPlain(rawText));
  if (!text) return "";

  // Dahili senkronizasyon satırlarını buda (başta veya çizgiyle ayrılmış)
  text = text
    .replace(/^Grup\s+[A-D]\s+canlı\s+senkronizasyon[^.!?]*\.?/gi, "")
    .replace(/\s*[—–-]\s*Grup\s+[A-D]\s+canlı\s+senkronizasyon[^.!?]*\.?/gi, "")
    .replace(/\s*;\s*0\s+güncel[^.!?]*\.?/gi, "")
    .replace(/\s+ve\s+0\s+(?:güncel|yeni|aktif|turizm|yol|acil)[^.!?]*\.?/gi, "")
    .replace(/\s*\(0\s+kayıt\)/gi, "")
    .replace(/\s*;\s*0\s+barajda[^.!?]*\.?/gi, "")
    .replace(/\s+/g, " ")
    .trim();

  if (!text) return "";
  // Hâlâ dahili sistem/senkronizasyon jargonu veya 0-sinyal bildirimi taşıyorsa tamamen atla
  if (ROBOTIC_SYNC_LINE_RE.test(text) || ZERO_SIGNAL_LINE_RE.test(text)) {
    return "";
  }

  return truncateAtBoundary(text, MONITOR_SNIPPET_MAX_LENGTH, { preferSentence: true });
}

/**
 * `monitor_data` satırlarını vatandaş dostu ("Salon") dile dönüştürür;
 * dahili senkronizasyon kayıtlarını ve `0` sinyalli boş bölümleri atlar.
 */
export function summarizeMonitorRowForCitizen(row) {
  const catKey = String(row?.category || "").trim().toLowerCase() || "genel";
  if (SKIPPED_MONITOR_CATEGORIES.has(catKey)) return "";

  const rawContent = row?.content;
  if (!rawContent || typeof rawContent !== "string") return "";
  const trimmed = rawContent.trim();
  if (!trimmed) return "";

  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed);
      const effectiveCat = String(parsed?.tabKey || catKey).trim().toLowerCase();
      if (SKIPPED_MONITOR_CATEGORIES.has(effectiveCat)) return "";

      // 1) Yapılandırılmış `metrics` nesnesi varsa temiz vatandaş özetini doğrudan üret
      if (parsed?.metrics && typeof parsed.metrics === "object") {
        const metricSummary = buildCitizenMetricSummary(effectiveCat, parsed.metrics);
        if (metricSummary) {
          return truncateAtBoundary(metricSummary, MONITOR_SNIPPET_MAX_LENGTH, {
            preferSentence: true,
          });
        }
        // Bilinen sekme metriği 0/boş ise, metin alanında anlamlı robotik-olmayan bilgi yoksa atla
        if (
          effectiveCat === "genel" ||
          effectiveCat === "ekonomi" ||
          effectiveCat === "cevre" ||
          effectiveCat === "turizm" ||
          effectiveCat === "ulasim" ||
          effectiveCat === "sosyal" ||
          effectiveCat === "guvenlik" ||
          effectiveCat === "enerji"
        ) {
          return "";
        }
      }

      // 2) Metin adaylarını vatandaş filtresinden geçir
      for (const candidate of [
        parsed?.summary,
        parsed?.headline,
        parsed?.title,
        parsed?.note,
        parsed?.status,
      ]) {
        if (typeof candidate === "string" && candidate.trim()) {
          const cleaned = sanitizeCitizenMonitorText(candidate);
          if (cleaned) return cleaned;
        }
      }
      return "";
    } catch {
      // Düz metin olarak devam et
    }
  }

  return sanitizeCitizenMonitorText(trimmed);
}

function isProtocolRowActive(member) {
  if (!member || typeof member !== "object") return false;
  if (member.is_active === false || member.active === false) return false;
  if (typeof member.status === "string" && INACTIVE_STATUS_RE.test(member.status.trim())) {
    return false;
  }

  // Başka bir ile ait açık kayıt varsa ele
  const province = member.province || member.il;
  if (typeof province === "string" && province.trim()) {
    const normProv = normalizeTurkishForMatch(province);
    if (normProv && !normProv.includes("mugla")) return false;
  }

  const name = String(member.isim || member.name || "").trim();
  if (!name) return false;

  // Stale / yanlış Muğla Valisi kaydını (Dr. İdris Akbıyık) Türkçe-bilinçli eşleştirmeyle kesinlikle ele
  if (isStaleMuglaGovernorName(name)) return false;

  return true;
}

function getRowTimestampMs(row) {
  const raw = row?.updated_at || row?.scraped_at || row?.created_at;
  if (!raw) return 0;
  const ms = Date.parse(String(raw));
  return Number.isFinite(ms) ? ms : 0;
}

function isExactMuglaGovernorTitle(rawTitle) {
  const norm = normalizeTurkishForMatch(rawTitle);
  if (!norm) return false;
  // "Vali Yardımcısı", "Valilik Özel Kalem", "Vali Vekili" gibi unvanları hariç tut
  if (
    norm.includes("yardimci") ||
    norm.includes("vekil") ||
    norm.includes("ozel kalem") ||
    norm.includes("mudur") ||
    norm.includes("danisman") ||
    norm.includes("sekreter")
  ) {
    return false;
  }
  return norm === "vali" || norm === "mugla valisi" || norm === "t c mugla valisi" || norm === "tc mugla valisi";
}

function isExactMuglaMayorTitle(rawTitle) {
  const norm = normalizeTurkishForMatch(rawTitle);
  if (!norm) return false;
  if (
    norm.includes("yardimci") ||
    norm.includes("vekil") ||
    norm.includes("danisman") ||
    norm.includes("ozel kalem") ||
    norm.includes("genel sekreter")
  ) {
    return false;
  }
  return norm.includes("buyuksehir belediye baskani");
}

/**
 * Vatandaş bülteninde gösterilecek üst düzey kamu görevlisi unvanlarını tanır.
 * Bu liste, resmi protokol sırasına göre senior rolleri kapsar.
 * Orta yönetim / şube müdürlüğü / vekil müdür (Müdür V.) gibi içsel atamalar hariç tutulur.
 * Not: normalizeTurkishForMatch ile eşleştirileceği için hem 'ı' hem 'i' varyantları eklendi.
 */
export const SENIOR_PROTOCOL_TITLES = [
  // Vali ve doğrudan yardımcıları (Vali Yardımcısı hariç - zaten filtrelenir)
  "vali",
  "mugla valisi",
  // Büyükşehir / İlçe Belediye Başkanları
  "buyuksehir belediye baskani",
  "belediye baskani",
  // Kaymakamlar
  "kaymakam",
  "kaymakami", // normalize edilmiş form
  // Yargı ve Güvenlik başrolleri
  "il emniyet muduru",
  "il emniyet müdürü",
  "cumhuriyet bassavcisi",
  "cumhuriyet başsavcısı",
  "il jandarma komutani",
  "il jandarma komutanı",
  // Akademik başroller
  "rektor",
  "universite rektoru",
  "üniversite rektörü",
  // Sağlık ve Eğitim il müdürleri
  "il saglik muduru",
  "il sağlık müdürü",
  "il milli egitim muduru",
  "il milli eğitim müdürü",
  "il millî eğitim müdürü",
];

/**
 * Verilen unvanın vatandaş bültenine uygun bir senior protokol rolü olup olmadığını kontrol eder.
 * "Müdür V.", "Müdür Vekili", "Müdür Yardımcısı", "Danışman", "Sekreter" vb. orta yönetim
 * rollerini ve vekil/faile unvanlarını elemek için tasarlanmıştır.
 * Not: "Şube Müdürü" asıl müdür rolüdür, vekil değildir; filtrelenmez.
 */
export function isSeniorProtocolTitle(rawTitle) {
  if (!rawTitle || typeof rawTitle !== "string") return false;
  const norm = normalizeTurkishForMatch(rawTitle);
  if (!norm) return false;

  // Önce eksiksenlik kontrolü: vekil/faile/yardımcı unvanları
  // "Şube Müdürü" asıl müdürdür, sadece "Şube Müdür V." / "Şube Müdür Vekili" filtrelenir
  const hasNonSeniorSuffix =
    /\byardimcisi\b/.test(norm) ||
    /\bvekili\b/.test(norm) ||
    /\bdanisman\b/.test(norm) ||
    /\bsekreter\b/.test(norm) ||
    /\bmudur\s+v\b/.test(norm) ||
    /\bmudur\s+v\./.test(norm) ||
    /\bkaymakam\s+v\b/.test(norm) ||
    /\bkaymakam\s+v\./.test(norm);

  if (hasNonSeniorSuffix) return false;

  // Senior rollerin tam/prefix eşleşmesi
  for (const senior of SENIOR_PROTOCOL_TITLES) {
    if (norm === senior || norm.startsWith(senior + " ") || norm.endsWith(" " + senior) || norm.includes(" " + senior + " ")) {
      return true;
    }
  }

  return false;
}

/**
 * Aynı ofis (unvan) için "Müdür"/"Müdür V." ve "Kaymakam"/"Kaymakam V." çiftlerini tekilleştirir.
 * Eğer aynı ofis için hem asıl hem vekil kayıtı varsa, sadece asıl kaydını tutar.
 * Bu, vekil/faile gürültüsünün bültende çoğalmaması için tasarlanmıştır.
 */
export function deduplicateActingRoles(members) {
  if (!Array.isArray(members)) return members;
  const byOffice = new Map();

  for (const member of members) {
    const rawTitle = String(member?.unvan || member?.title || "").trim();
    const norm = normalizeTurkishForMatch(rawTitle);

    // Ofis anahtarı: "mudur" veya "kaymakam" içeren unvanlar için temel ofise indir
    let officeKey = norm;
    if (norm.includes("mudur")) {
      // "Bilgi Islem Sube Mudur V." -> "bilgi islem sube mudur"
      // "Mudur V." -> "mudur"
      officeKey = norm
        .replace(/\bmudur\s+v\b/, "mudur")
        .replace(/\bmudur\s+v\./, "mudur")
        .replace(/\bmudur\s+vekili/, "mudur")
        .replace(/\bsube\s+mudur\w*/, "sube mudur")
        .trim();
    } else if (norm.includes("kaymakam")) {
      // "Kaymakam V." -> "kaymakam"
      // "Kaymakam Vekili" -> "kaymakam"
      officeKey = norm
        .replace(/\bkaymakam\s+v\b/, "kaymakam")
        .replace(/\bkaymakam\s+v\./, "kaymakam")
        .replace(/\bkaymakam\s+vekili/, "kaymakam")
        .trim();
    }

    if (!byOffice.has(officeKey)) {
      byOffice.set(officeKey, member);
    } else {
      // Zaten bu ofis için bir kayıt var; asıl kaydını koru (vekil değil)
      const existing = byOffice.get(officeKey);
      const existingNorm = normalizeTurkishForMatch(
        String(existing?.unvan || existing?.title || "")
      );
      const currentIsActing =
        /mudur\s+v\b/.test(norm) ||
        /mudur\s+v\./.test(norm) ||
        /kaymakam\s+v\b/.test(norm) ||
        /kaymakam\s+v\./.test(norm);
      const existingIsActing =
        /mudur\s+v\b/.test(existingNorm) ||
        /mudur\s+v\./.test(existingNorm) ||
        /kaymakam\s+v\b/.test(existingNorm) ||
        /kaymakam\s+v\./.test(existingNorm);

      if (existingIsActing && !currentIsActing) {
        // Mevcut vekil asıl ile değiştirilir
        byOffice.set(officeKey, member);
      }
      // Aksi halde mevcut kaydı koru
    }
  }

  return Array.from(byOffice.values());
}

/**
 * Protokol üyelerini vatandaş bültenine uygun senior rollere filtreler ve
 * vekil/faile (Müdür V.) gürültüsünü temizler.
 */
export function filterCitizenProtocolMembers(protocolMembers) {
  const rawList = Array.isArray(protocolMembers) ? protocolMembers : [];
  if (rawList.length === 0) return [];

  // 1. Aktif ve geçerli Muğla kayıtlarını al
  const active = rawList.filter(isProtocolRowActive);

  // 2. Senior rolleri (Vali, Kaymakam, Belediye Başkanı, Emniyet, Başsavcı, Rektör, İl Sağlık/MEB Müdürü)
  const senior = active.filter((m) =>
    isSeniorProtocolTitle(m?.unvan || m?.title || "")
  );

  // 3. Aynı ofis için Müdür / Müdür V. çiftlerini tekilleştir
  const deduplicated = deduplicateActingRoles(senior);

  // 4. En güncel kayıtları öne al (updated_at / scraped_at / created_at)
  return deduplicated.sort((a, b) => getRowTimestampMs(b) - getRowTimestampMs(a));
}

/**
 * Protokol doğruluk koruması:
 * - Yalnızca aktif Muğla protokol kayıtlarını süzer; görevden alınmış eski vali
 *   (`"Dr. İdris Akbıyık"`) ve pasif/eski kayıtları kesinlikle eler.
 * - Muğla Valisi seçiminde `"Vali Yardımcısı"` karışmasını önler, 25.11.2026 kararnamesiyle
 *   atanan GÜNCEL valiyi (`"Seddar Yavuz"`) doğrular; kayıt yoksa güvenli düşüş yapar.
 */
export function resolveActiveMuglaProtocol(protocolMembers) {
  const rawList = Array.isArray(protocolMembers) ? protocolMembers : [];
  if (rawList.length === 0) {
    return { activeMembers: [], governor: null, mayor: null };
  }

  const activeMembers = rawList.filter(isProtocolRowActive);

  // Vali adaylarını sırala: önce doğrulanmış güncel vali (Seddar Yavuz), eşitlikte en güncel kayıt
  const governorCandidates = activeMembers
    .filter((m) => isExactMuglaGovernorTitle(m?.unvan || m?.title || ""))
    .sort((a, b) => {
      const aVerified = normalizeTurkishForMatch(a?.isim || a?.name).includes("seddar yavuz") ? 1 : 0;
      const bVerified = normalizeTurkishForMatch(b?.isim || b?.name).includes("seddar yavuz") ? 1 : 0;
      if (aVerified !== bVerified) return bVerified - aVerified;
      return getRowTimestampMs(b) - getRowTimestampMs(a);
    });

  const matchedGov = governorCandidates[0] || null;
  const hadAnyGovernorEntry = rawList.some((m) =>
    isExactMuglaGovernorTitle(m?.unvan || m?.title || "")
  );

  const governor = matchedGov
    ? {
        isim: String(matchedGov.isim || matchedGov.name).trim(),
        unvan: String(matchedGov.unvan || matchedGov.title || VERIFIED_ACTIVE_MUGLA_GOVERNOR.unvan).trim(),
      }
    : hadAnyGovernorEntry
      ? { ...VERIFIED_ACTIVE_MUGLA_GOVERNOR }
      : null;

  const mayorCandidates = activeMembers
    .filter((m) => isExactMuglaMayorTitle(m?.unvan || m?.title || ""))
    .sort((a, b) => getRowTimestampMs(b) - getRowTimestampMs(a));

  const matchedMayor = mayorCandidates[0] || null;
  const mayor = matchedMayor
    ? {
        isim: String(matchedMayor.isim || matchedMayor.name).trim(),
        unvan: String(matchedMayor.unvan || matchedMayor.title || "Muğla Büyükşehir Belediye Başkanı").trim(),
      }
    : null;

  return {
    activeMembers,
    governor,
    mayor,
  };
}

export function extractCitizenMonitorItems(monitorData, maxItems = 6) {
  const seenCategories = new Set();
  const items = [];
  for (const row of Array.isArray(monitorData) ? monitorData : []) {
    const catKey = String(row?.category || "").trim().toLowerCase() || "genel";
    if (seenCategories.has(catKey) || SKIPPED_MONITOR_CATEGORIES.has(catKey)) continue;
    const snippet = summarizeMonitorRowForCitizen(row);
    if (!snippet) continue;
    seenCategories.add(catKey);
    const label = CATEGORY_LABELS_TR[catKey] || catKey.toUpperCase();
    const rawDistrict = typeof row?.district_name === "string" ? row.district_name.trim() : "";
    const district =
      rawDistrict &&
      normalizeTurkishForMatch(rawDistrict) !== "mugla" &&
      !normalizeTurkishForMatch(snippet).includes(normalizeTurkishForMatch(rawDistrict))
        ? rawDistrict
        : "";
    items.push({
      category: catKey,
      label,
      district,
      rawDistrict,
      snippet,
    });
    if (items.length >= maxItems) break;
  }
  return items;
}

export function selectPrimaryAiSummary(aiSummaries) {
  const list = Array.isArray(aiSummaries) ? aiSummaries : [];
  const withText = list.filter((s) => {
    const text = s?.summary || s?.content;
    return typeof text === "string" && text.trim().length > 0;
  });
  if (withText.length === 0) return "";

  const preferredTypes = new Set(["daily", "executive", "executive_report", "city_briefing"]);
  const preferred = withText.find((s) =>
    preferredTypes.has(String(s?.type || "").trim().toLowerCase())
  );
  const chosen = preferred || withText[0];
  return String(chosen.summary || chosen.content || "").trim();
}

// Günün Özeti'nde aktif uyarılar varken çıkan çelişkili / jenerik "acil uyarı
// bulunmuyor" kalıp satırları. Gerçek uyarı varsa bu satırlar bültene sızmamalı.
const CONTRADICTORY_SUMMARY_LINE_RE =
  /(?:acil\s+uyar[ıi]\s+bulunmuyor|baraj\s+ve\s+deniz\s+durumu\s+izleniyor|yol\s+ve\s+altyap[ıi]\s+ak[ıi][şs][ıi]nda\s+g[üu]ncel\s+bir\s+aksama\s+bildirilmedi)/i;

/**
 * Günün Özeti'ni (ham AI özeti) aktif uyarılarla senkronize eder:
 * - Listede bastırılmamış gerçek bir uyarı varsa, özetteki çelişkili "acil uyarı
 *   bulunmuyor / izleniyor / aksam a bildirilmedi" satırlarını ayıklar.
 * - Aktif uyarı yoksa özeti olduğu gibi döner (bilgi kaybı olmaz).
 * Hem e-posta hem Telegram bülteni aynı fonksiyonu kullanır; böylece iki kanalda
 * asla çelişkili metin üretmez.
 */
export function sanitizeDailySummaryAgainstAlerts(rawSummary, alerts) {
  const text = String(rawSummary ?? "").trim();
  if (!text) return "";
  const list = Array.isArray(alerts) ? alerts : [];
  const hasActiveAlert = list.some(
    (alert) => alert && typeof alert === "object" && !isSuppressedDigestAlert(alert)
  );
  if (!hasActiveAlert) return text;
  // Aktif uyarı varken çelişkili satırları ayıkla; özette başka gerçek satır yoksa
  // boş metin döner (bülten "acil uyarı bulunmuyor" çelişkisine asla düşmez).
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !CONTRADICTORY_SUMMARY_LINE_RE.test(line))
    .join("\n")
    .trim();
}

/**
 * Satır bazlı güvenli mesaj uzunluğu sınırı:
 * HTML etiketlerini veya kelimeleri asla ortadan kesmez; üst başlık ile alt panel bağlantısını korur.
 */
function clampTelegramHtmlSafely(lines, footerLine, maxLength = TELEGRAM_MAX_MESSAGE_LENGTH) {
  const full = [...lines, footerLine].join("\n").replace(/\n{3,}/g, "\n\n").trim();
  if (full.length <= maxLength) return full;

  const kept = [];
  const reserve = footerLine.length + 6; // "\n…\n\n" + footer
  let currentLen = 0;

  for (const line of lines) {
    const addition = (kept.length > 0 ? 1 : 0) + line.length;
    if (currentLen + addition + reserve > maxLength) {
      break;
    }
    kept.push(line);
    currentLen += addition;
  }

  while (kept.length > 0 && kept[kept.length - 1] === "") {
    kept.pop();
  }

  return [...kept, "…", "", footerLine].join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/**
 * Geçerli http:/https: URL'si için satır içi tıklanabilir kaynak bağlantısı üretir.
 * URL geçerli değilse boş string döner (asla uydurma bağlantı yok).
 */
export function renderSourceLink(url) {
  if (typeof url !== "string" || !url.trim()) return "";
  try {
    const parsed = new URL(url.trim());
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    return ` — <a href="${escapeTelegramHtml(parsed.toString().replace(/\/+$/, ""))}">Kaynak ↗</a>`;
  } catch {
    return "";
  }
}

/**
 * "Dün Muğla'da" bölümü için 1–3 doğrulanmış gelişme seçer (son 24–48 saat).
 * monitor_data'dan non-protokol, non-diyagram gelişmeleri ve alerts'tan
 * bilgilendirici (non-critical) uyarıları alır. "tatbikat" gibi nitelendirmeler
 * korunur. En fazla 3 öğe döner.
 *
 * Aynı haber başlığı (title + district, sourceUrl zorunlu değil) 24 saat
 * penceresinde birden fazla kez gösterilmez (dedupe). `seenTitles` dışarıdan
 * verildiyse buildBugunSokagaCikamadanItems ile paylaşılır ve iki bölümde de
 * aynı başlık tekrarlanmaz.
 *
 * @param seenTitles - Paylaşılan başlık dedup kümeleri (title + district)
 */
export function buildDunMuğlaItems(monitorData, alerts, now, seenTitles = new Set()) {
  const items = [];
  const cutoff = now instanceof Date ? now.getTime() - 48 * 3600 * 1000 : Date.now() - 48 * 3600 * 1000;
  const dedupCutoff = now instanceof Date ? now.getTime() - 24 * 3600 * 1000 : Date.now() - 24 * 3600 * 1000;

  const considerItem = (text, sourceUrl, ts, district) => {
    if (!text || text.length < 10) return false;
    if (ts && Number.isFinite(Date.parse(String(ts))) && Date.parse(String(ts)) < cutoff) return false;
    // 24 saatlik dedup: aynı title + district kombinasyonu tekrarlanır (sourceUrl zorunlu değil)
    const key = makeDedupKey(text, district);
    if (seenTitles.has(key)) return false;
    seenTitles.add(key);
    const districtTag = typeof district === "string" && district.trim()
      ? ` [${escapeTelegramHtml(district.trim())}]`
      : "";
    items.push({
      text: `${escapeTelegramHtml(text)}${districtTag}`,
      sourceUrl: sourceUrl || "",
    });
    return true;
  };

  // 1) monitor_data'dan gerçek gelişmeler (protokol/diyagram hariç, içerik barındıran)
  for (const row of Array.isArray(monitorData) ? monitorData : []) {
    if (items.length >= 3) break;
    const catKey = String(row?.category || "").trim().toLowerCase();
    if (catKey === "protokol" || catKey === "diyagram" || catKey === "ilceler") continue;
    const content = summarizeMonitorRowForCitizen(row);
    if (!content || content.length < 10) continue;
    const ts = row?.created_at || row?.updated_at;
    if (ts && Number.isFinite(Date.parse(String(ts))) && Date.parse(String(ts)) < dedupCutoff) continue;
    const district = typeof row?.district_name === "string" && row.district_name.trim()
      ? row.district_name.trim()
      : "";
    considerItem(content, "", ts, district);
  }

  // 2) alerts'tan bilgilendirici (non-critical) gelişmeler
  for (const alert of Array.isArray(alerts) ? alerts : []) {
    if (items.length >= 3) break;
    const severity = String(alert?.severity || "").toLowerCase();
    if (severity === "critical" || severity === "kritik" || severity === "high" || severity === "yüksek")
      continue;
    // Mikro-depremler (M < 3.0) bültene girmez
    if (isMicroEarthquake(alert)) continue;
    // Trafik uyarıları yalnızca Bugün Sokağa Çıkmadan'da görünür (Dün'de tekrarlanmaz)
    if (isTrafficFamilyAlert(alert?.title || alert?.headline || "", alert, alert?.description || alert?.summary || alert?.body || ""))
      continue;
    const title = alert?.title || alert?.headline || "";
    const body = alert?.description || alert?.summary || alert?.body || "";
    const text = (body && body !== title ? `${title}: ${body}` : title).trim();
    const ts = alert?.metadata?.published_at || alert?.published_at || alert?.occurred_at || alert?.created_at;
    const district = typeof alert?.district_name === "string" && alert.district_name.trim()
      ? alert.district_name.trim()
      : "";
    considerItem(text, extractAlertSourceUrl(alert), ts, district);
  }

  return items.slice(0, 3);
}

/**
 * "Bugün Sokağa Çıkmadan" bölümü için aktif kesintiler, hava/rüzgar/deniz,
 * yol çalışması/kapanışı ve resmi görev (sadece gerçek protokol değişikliği) öğeleri seçer.
 * Alert_events boşsa (örn. Gemini 429 fallback), taze ai_summaries ve RSS başlıkları
 * (monitor_data kaynak: news-scrape, executive-report, reference-data) fallback olarak kullanılır.
 *
 * @param seenTitles - buildDunMuğlaItems ile paylaşılan başlık dedup kümesi (title + district)
 * @param protocolChanges - Gerçek protocol_changes kayıtları (boşsa protokol öğesi eklenmez)
 * @param aiSummaries - Taze AI özetleri (fallback için)
 * @param monitorData - Taze monitor_data (RSS başlıkları fallback için)
 */
export function buildBugunSokagaCikamadanItems(alerts, protocolMembers = [], protocolChanges = [], aiSummaries = [], monitorData = [], now = new Date(), seenTitles = new Set()) {
  const items = [];

  // 1) Kritik/yüksek uyarılar (kesinti, hava uyarısı, yol kapanışı vb.)
  // extractStructuredAlerts zaten deduplikasyon, başlık temizleme ve kaynak etiketlemeyi yapar.
  const structuredAlerts = extractStructuredAlerts(
    Array.isArray(alerts) ? alerts : [],
    20
  ).filter((item) => item.severity === "critical" || item.severity === "high");
  for (const alert of structuredAlerts) {
    // extractStructuredAlerts zaten yüksek şiddetli uyarıları içerir;
    // burada sourceUrl'i orijinal alert nesnesinden almak için eşleştiriyoruz.
    const original = (Array.isArray(alerts) ? alerts : []).find((a) =>
      String(a?.title || a?.headline || "") === alert.title
    );
    const title = escapeTelegramHtml(alert.title || alert.headline || "");
    const description = alert.description ? escapeTelegramHtml(alert.description) : "";
    const text = description ? `${title}. ${description}` : title;
    const district = typeof alert?.district_name === "string" && alert.district_name.trim()
      ? alert.district_name.trim()
      : "";
    // Başlık+district bazlı dedup: aynı haber farklı outlet'lerden tek tek düşmez
    if (seenTitles.has(makeDedupKey(alert.title || alert.headline || "", district))) continue;
    seenTitles.add(makeDedupKey(alert.title || alert.headline || "", district));
    items.push({
      text,
      sourceUrl: original ? extractAlertSourceUrl(original) : alert.sourceUrl || "",
    });
  }

  // 2) Senior protokol değişikliği varsa vatanca-dostu haber şikli olarak ekle
  // Sadece gerçek protocol_changes verisi varsa görünür; rostersindeki her üye gösterilmez.
  const seniorChanges = extractSeniorProtocolChanges(protocolChanges, protocolMembers, now);
  for (const change of seniorChanges) {
    items.push({
      text: change.text,
      sourceUrl: change.sourceUrl,
    });
  }

  // 3) FALLBACK: Eğer alert_events boşsa (veya hiç öğe yoksa), taze ai_summaries ve RSS başlıklarını kullan
  // Bu, Gemini 429/rate-limit durumunda boş/tek-satır bülten önler (taste.md §4).
  // Fallback öğeleri "Bugün" bölümüne düştüğü için seenTitles deduplikasyonunu ATLAYIZ;
  // seenTitles sadece "Dün" ve "Bugün" ikisinde de alert varsa tekrarlama önlemek içindir.
  if (items.length === 0) {
    // 3a) ai_summaries'ten günlük/executive özeti çıkar -> maddelere böl
    const primarySummary = selectPrimaryAiSummary(aiSummaries);
    if (primarySummary) {
      const summaryHtml = formatMarkdownToTelegramHtml(primarySummary, 600);
      if (summaryHtml) {
        const summaryLines = summaryHtml.split("\n").filter(l => l.trim());
        for (const line of summaryLines) {
          if (items.length >= 3) break;
          // Başlık satırlarını (kalın) ve madde satırlarını (bullet) işle
          const cleanLine = line.replace(/^<b>(.+)<\/b>$/, "$1").replace(/^•\s*/, "").trim();
          if (cleanLine && cleanLine.length >= 15) {
            // Fallback: seenTitles kontrolü YOK - "Bugün" bölümüne düştüğü için
            items.push({ text: cleanLine, sourceUrl: "" });
          }
        }
      }
    }

    // 3b) monitor_data'dan (news-scrape, executive-report, reference-data) taze RSS başlıkları
    if (items.length < 3) {
      const rssSources = new Set(["news-scrape", "executive-report", "reference-data", "city-briefing", "data-scrape"]);
      for (const row of Array.isArray(monitorData) ? monitorData : []) {
        if (items.length >= 3) break;
        const source = String(row?.source || "").trim().toLowerCase();
        if (!rssSources.has(source)) continue;
        const catKey = String(row?.category || "").trim().toLowerCase();
        if (catKey === "protokol" || catKey === "diyagram" || catKey === "ilceler") continue;
        const content = summarizeMonitorRowForCitizen(row);
        if (!content || content.length < 15) continue;
        const ts = row?.created_at || row?.updated_at;
        const cutoff = now instanceof Date ? now.getTime() - 48 * 3600 * 1000 : Date.now() - 48 * 3600 * 1000;
        if (ts && Number.isFinite(Date.parse(String(ts))) && Date.parse(String(ts)) < cutoff) continue;
        const district = typeof row?.district_name === "string" && row.district_name.trim()
          ? row.district_name.trim()
          : "";
        // Fallback: seenTitles kontrolü YOK - "Bugün" bölümüne düştüğü için
        const districtTag = district ? ` [${escapeTelegramHtml(district)}]` : "";
        items.push({ text: `${escapeTelegramHtml(content)}${districtTag}`, sourceUrl: "" });
      }
    }
  }

  return items.slice(0, 3);
}

/**
 * Protokol kayıtlarından yalnızca gerçek protocol_changes verisi varsa
 * vatanca-dostu Türkçe haber şikli üretir. protocol_members rostersindeki
 * her üye "atanadı/güncellendi" olarak gösterilmez; yalnızca
 * protocol_changes tablosunda gerçek bir değişiklik kaydı olan senior roller
 * görünür. "Protocol change:" kalıbı kullanılmaz; küçük/parti/geçici diff'ler atılır.
 *
 * @param protocolChanges - Gerçek protocol_changes kayıtları (boşsa sonuç da boş)
 * @param protocolMembers - protocol_members rostersi (unvan/isim çözümleme için)
 * @param now - Referans zaman (24-48h pencere kontrolü için)
 */
export function extractSeniorProtocolChanges(protocolChanges, protocolMembers = [], now = new Date()) {
  const changes = [];
  if (!Array.isArray(protocolChanges) || protocolChanges.length === 0) return changes;

  const cutoff = now instanceof Date ? now.getTime() - 48 * 3600 * 1000 : Date.now() - 48 * 3600 * 1000;

  // protocol_members üzerinden lookup haritası oluştur (unvan + isim anahtarı)
  const memberLookup = new Map();
  for (const m of Array.isArray(protocolMembers) ? protocolMembers : []) {
    const unvan = String(m.unvan || m.title || "").trim();
    const isim = String(m.isim || m.name || "").trim();
    if (unvan && isim) {
      memberLookup.set(`${unvan}|||${isim}`, m);
    }
  }

  const seenKeys = new Set();
  for (const ch of protocolChanges) {
    const ts = ch?.updated_at || ch?.created_at || ch?.changed_at;
    if (ts && Number.isFinite(Date.parse(String(ts))) && Date.parse(String(ts)) < cutoff) continue;

    const unvan = String(ch?.unvan || ch?.title || "").trim();
    const isim = String(ch?.isim || ch?.name || "").trim();
    const changeType = String(ch?.change_type || ch?.action || "").trim();

    // Küçük/parti/geçici diff'leri atla: yalnızca gerçek atama/güncelleme
    if (!unvan || !isim) continue;
    if (/atama|güncelleme|değişiklik|nam|atek/.test(changeType) === false && changeType !== "") {
      // change_type belirlıysa ama anlamlı değilse atla
      continue;
    }

    const key = `${unvan}|||${isim}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);

    // protocol_members'dan eşleşen kaydı bul (daha tam bilgi için)
    const member = memberLookup.get(key);
    const displayUnvan = member ? String(member.unvan || member.title || unvan).trim() : unvan;
    const displayIsim = member ? String(member.isim || member.name || isim).trim() : isim;

    changes.push({
      text: `${escapeTelegramHtml(displayUnvan)}: ${escapeTelegramHtml(displayIsim)} atanadı/güncellendi.`,
      sourceUrl: "",
    });
  }
  return changes;
}

/**
 * "Yarın ve Yaklaşanlar" bölümü için yarının hava/fırtına uyarısı, planlı kesinti,
 * yol çalışması veya yaklaşan etkinlik öğelerini seçer. Veri yoksa boş dizi döner.
 */
export function buildYarinVeYaklasanlarItems(alerts, monitorData, now) {
  const items = [];
  const tomorrowStart = new Date(now);
  tomorrowStart.setHours(0, 0, 0, 0);
  tomorrowStart.setDate(tomorrowStart.getDate() + 1);
  const tomorrowEnd = new Date(tomorrowStart);
  tomorrowEnd.setDate(tomorrowEnd.getDate() + 1);

  // Yarına yönelik planlı kesinti / yol çalışması / etkinlik (published_at veya created_at yarın)
  for (const row of Array.isArray(monitorData) ? monitorData : []) {
    const ts = row?.created_at || row?.updated_at;
    if (!ts || !Number.isFinite(Date.parse(String(ts)))) continue;
    const rowDate = new Date(Date.parse(String(ts)));
    if (rowDate >= tomorrowStart && rowDate < tomorrowEnd) {
      const content = String(row?.content || "").trim();
      if (!content) continue;
      const district = typeof row?.district_name === "string" && row.district_name.trim()
        ? ` [${escapeTelegramHtml(row.district_name.trim())}]`
        : "";
      items.push({ text: `${escapeTelegramHtml(content)}${district}`, sourceUrl: "" });
    }
  }
  for (const alert of Array.isArray(alerts) ? alerts : []) {
    const ts = alert?.metadata?.published_at || alert?.published_at || alert?.occurred_at || alert?.created_at;
    if (!ts || !Number.isFinite(Date.parse(String(ts)))) continue;
    const rowDate = new Date(Date.parse(String(ts)));
    if (rowDate >= tomorrowStart && rowDate < tomorrowEnd) {
      const title = alert?.title || alert?.headline || "";
      const body = alert?.description || alert?.summary || alert?.body || "";
      const text = (body && body !== title ? `${title}: ${body}` : title).trim();
      if (!text) continue;
      const district = typeof alert?.district_name === "string" && alert.district_name.trim()
        ? ` [${escapeTelegramHtml(alert.district_name.trim())}]`
        : "";
      items.push({ text: `${escapeTelegramHtml(text)}${district}`, sourceUrl: extractAlertSourceUrl(alert) });
    }
  }
  return items;
}

export function buildDailyDigestHtml({
  dateHeader,
  now = null,
  monitorData = [],
  alerts = [],
  protocolMembers = [],
  protocolChanges = [],
  aiSummaries = [],
  socialPosts = [],
  mediaItems = [],
  mediaMode = false,
  siteUrl,
} = {}) {
  const resolvedNow = now ?? parseTurkishDateHeader(dateHeader) ?? new Date();
  const resolvedDateHeader =
    typeof dateHeader === "string" && dateHeader.trim()
      ? dateHeader.trim()
      : formatTurkishDateHeader(resolvedNow);
  const safeSiteUrl = sanitizePublicSiteUrl(siteUrl);

  // Veri tazeliği: yalnızca son 48 saat içindeki kayıtlar bültene girer.
  // Uyarılarda önce olayın GERÇEK yayın/olay tarihi (metadata.published_at, published_at,
  // occurred_at) değerlendirilir; böylece aylar önce yayınlanıp yeni ingest edilen arşiv
  // haberleri (örn. yaz yangını) `created_at` tazeliğine rağmen elenir.
  const freshAlerts = filterRowsByFreshness(
    alerts,
    [
      "metadata.published_at",
      "published_at",
      "occurred_at",
      "detected_at",
      "created_at",
      "timestamp",
    ],
    resolvedNow
  );
  const freshMonitorData = filterRowsByFreshness(monitorData, ["created_at", "updated_at"], resolvedNow);
  const freshAiSummaries = filterRowsByFreshness(aiSummaries, ["generated_at", "created_at", "date"], resolvedNow);

  // 4-bölümlük medya izleme modu: social_posts/monitor_data/alerts/protocol_changes
  // bir araya getirilir, kümelenir ve yalnızca dolu 4 bölüm Telegram HTML'inde yer alır.
  const socialPostsList = Array.isArray(socialPosts) ? socialPosts : [];
  const mediaItemsList = Array.isArray(mediaItems) ? mediaItems : [];
  const useMediaDigest =
    mediaMode === true || socialPostsList.length > 0 || mediaItemsList.length > 0;
  if (useMediaDigest) {
    try {
      const mediaDigest = buildMediaDigest({
        socialPosts: socialPostsList,
        mediaItems: mediaItemsList,
        monitorData: freshMonitorData,
        alerts: freshAlerts,
        protocolChanges,
        now: resolvedNow,
        siteUrl: safeSiteUrl,
      });
      return renderMediaDigestTelegramHtml(mediaDigest, {
        now: resolvedNow,
        siteUrl: safeSiteUrl,
      });
    } catch (error) {
      // Bozuk girdi bülteni durdurmasın: legacy akışa düşülür.
      console.warn("[Telegram] Medya bülteni oluşturulamadı, legacy akışa düşülüyor");
    }
  }

  const lines = [
    `<b>📍 MUĞLA MONİTÖR</b>`,
    `<i>${escapeTelegramHtml(resolvedDateHeader)}</i>`,
    "",
  ];

  // --- Dün Muğla'da: 1–3 doğrulanmış gelişme (son 24–48 saat) ---
  // sharedTitles iki bölümde de aynı haberin tekrarlanmasını engeller
  const sharedTitles = new Set();
  const dunItems = buildDunMuğlaItems(freshMonitorData, freshAlerts, resolvedNow, sharedTitles);
  if (dunItems.length > 0) {
    lines.push(`<b>📰 Dün Muğla'da</b>`);
    for (const item of dunItems) {
      lines.push(`• ${item.text}${renderSourceLink(item.sourceUrl)}`);
    }
    lines.push("");
  }

  // --- Bugün Sokağa Çıkmadan: aktif kesintiler, hava/rüzgar/deniz, yol çalışması/kapanışı, resmi görevler ---
  const bugunItems = buildBugunSokagaCikamadanItems(freshAlerts, protocolMembers, protocolChanges, freshAiSummaries, freshMonitorData, resolvedNow, sharedTitles);
  if (bugunItems.length > 0) {
    lines.push(`<b>📍 Bugün Sokağa Çıkmadan</b>`);
    for (const item of bugunItems) {
      lines.push(`• ${item.text}${renderSourceLink(item.sourceUrl)}`);
    }
    lines.push("");
  }

  // --- Yarın ve Yaklaşanlar: yarının hava/fırtına uyarısı, planlı kesinti, yol çalışması, yaklaşan etkinlikler ---
  const varinItems = buildYarinVeYaklasanlarItems(freshAlerts, freshMonitorData, resolvedNow);
  if (varinItems.length > 0) {
    lines.push(`<b>🔮 Yarın ve Yaklaşanlar</b>`);
    for (const item of varinItems) {
      lines.push(`• ${item.text}${renderSourceLink(item.sourceUrl)}`);
    }
    lines.push("");
  }

  const footerLine = `<b>${escapeTelegramHtml(DIGEST_COMMUNITY_FOOTER)}</b>\n🔗 <a href="${escapeTelegramHtml(safeSiteUrl)}">Muğla Monitör Canlı Panel</a>`;
  return clampTelegramHtmlSafely(lines, footerLine, TELEGRAM_MAX_MESSAGE_LENGTH);
}

/**
 * Telegram bülteni HTML'indeki doğrulanmış, anlamlı öğe sayısını sayar.
 * Quality gate için kullanılır (taste.md §3).
 * Kriter: öğe metni ≥15 karakter VE (sourceUrl varsa geçerli http/https) VE yasaklı telemetri kalıbı YOK.
 */
export function countVerifiedDigestItemsTelegram(htmlText) {
  const bannedPatterns = [
    /ortalama duygu/i,
    /baseline\s*~?\s*[\d.,]+\s*\/?\s*(?:sa|saat)/i,
    /[×x]\s*[\d.,]+\s*art[iı][şs]/i,
    /\bspike[ _-]?scan(?:ner)?\b/i,
    /\bşehir\s+nabz[ıi]\b/i,
    /\bani\s+yo[ğg]unluk\s+s[ıi][çc]ramas[ıi]/i,
    /\bprotocol\s+change:/i,
    /\bprotokol\s+değişikliği\b/i,
    /\bDEMO\b/i,
    /\bgenel\b(?=\s*:)/i, // "Genel:" gibi ham kategori etiketi
    /\b\d+\s+(?:kayıt|sinyal|gönderi|gelişme|başlık)\s+(?:işlendi|incelendi|analiz\s+edildi)/i,
    /\bolumlu\s+\d+\s*\/\s*olumsuz\s+\d+\s*\/\s*n[oö]tr\s+\d+/i,
  ];

  function isBanned(text) {
    return bannedPatterns.some((re) => re.test(text));
  }

  function hasValidSourceUrl(text) {
    const urlMatch = text.match(/href=["'](https?:\/\/[^"']+)["']/i);
    if (!urlMatch) return false;
    try {
      const u = new URL(urlMatch[1]);
      return u.protocol === "http:" || u.protocol === "https:";
    } catch {
      return false;
    }
  }

  // Bullet maddelerini ara (• ile başlayan satırlar)
  const bulletLines = htmlText.split("\n").filter((line) => {
    const trimmed = line.trim();
    return /^[•]/.test(trimmed) || trimmed.startsWith("•");
  });

  let count = 0;
  for (const line of bulletLines) {
    const cleanText = line.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (cleanText.length < 15) continue;
    if (isBanned(cleanText)) continue;
    const hasSource = /Kaynak\s*↗|href=["']https?:\/\//i.test(line);
    if (hasSource && !hasValidSourceUrl(line)) continue;
    count += 1;
  }

  // Ayrıca Günün Özeti bölümündeki anlamlı paragrafları da say (bullet yoksa)
  if (count === 0) {
    const summarySection = htmlText.split(/Günün Özeti/i)[1];
    if (summarySection) {
      const paras = summarySection
        .split(/<\/p>|\n\n|\.\s+/)
        .map((p) => p.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim())
        .filter((p) => p.length >= 20 && !isBanned(p));
      count = Math.min(paras.length, 3);
    }
  }

  return count;
}
