// src/lib/muglaRelevance.ts
// Muğla-only relevance filter + content deduplication for `social_posts` ingestion.
//
// Pure, dependency-free (no DOM, no node:crypto) so it is unit-testable under
// vitest/jsdom and portable to the Node ingestion scripts.
// Mirrors the geographic allowlist in scripts/mediaWatchlist.mjs.

/** 13 doğrulanmış Muğla ilçesi (kaynak: scripts/mediaWatchlist.mjs DISTRICTS). */
export const MUGLA_DISTRICTS = Object.freeze([
  "Bodrum",
  "Datça",
  "Dalaman",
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
]);

/** İlçe adı varyantları (küçük harf, Türkçe karakterler kaldırılmış). */
export const MUGLA_DISTRICT_ALIASES = Object.freeze({
  mugla: "Menteşe",
  "mugla merkezi": "Menteşe",
  "mugla merkez": "Menteşe",
  mentese: "Menteşe",
  kavaklidere: "Kavaklıdere",
  bodrum: "Bodrum",
  datca: "Datça",
  datça: "Datça",
  dalaman: "Dalaman",
  fethiye: "Fethiye",
  koycegez: "Köyceğiz",
  köyceğiz: "Köyceğiz",
  marmaris: "Marmaris",
  milas: "Milas",
  ortaca: "Ortaca",
  seydikemer: "Seydikemer",
  ula: "Ula",
  yatagan: "Yatağan",
  yatağan: "Yatağan",
});

/** Muğla havaalanları — 11 aylık yolcu sayılarıyla ilgili metrikler burada ayırt edilir. */
export const MUGLA_AIRPORTS = Object.freeze([
  "Milas-Bodrum (BJV)",
  "Milas Bodrum BJV",
  "BJV",
  "Milas-Bodrum Havalimanı",
  "Milas Bodrum Havalimanı",
  "Dalaman (DLM)",
  "Dalaman DLM",
  "Dalaman Havalimanı",
]);

/** Resmî Muğla kurumları — otomatik onay gate'inde "explicit official institution" kanıtı. */
export const MUGLA_INSTITUTIONS = Object.freeze([
  "DHMİ",
  "Devlet Hava Meydanları İşletmesi",
  "TÜİK",
  "Türkiye İstatistik Kurumu",
  "DSİ",
  "Devlet Su İşleri",
  "MUSKİ",
  "MUSKI",
  "Muğla Su ve Kanalizasyon İdaresi",
  "ADM Elektrik",
  "Anadolu Elektrik Dağıtım",
  "Kültür ve Turizm Bakanlığı",
  "Kultur ve Turizm Bakanligi",
  "Kültür-Turizm",
  "Muğla Büyükşehir Belediyesi",
  "Muğla Valiliği",
]);

/** Kesinlikle Muğla dışı gürültü (Muğla ilişki yoksa reddedilir). */
export const NON_MUGLA_CITIES = Object.freeze([
  "Sabiha Gökçen",
  "Sabiha Gokcen",
  "Batman Belediyesi",
  "Batman",
  "İstanbul",
  "Istanbul",
  "Ankara",
  "İzmir",
  "Izmir",
  "Antalya",
  "Bursa",
]);

const DISTRICT_RE_BY_ALIAS = new Map(
  Object.entries(MUGLA_DISTRICT_ALIASES).map(([alias, district]) => [normalizeMuğlaText(alias), district])
);

const AIRPORT_KEYS = MUGLA_AIRPORTS.map((a) => normalizeMuğlaText(a));
const INSTITUTION_KEYS = MUGLA_INSTITUTIONS.map((i) => normalizeMuğlaText(i));
const NON_MUGLA_KEYS = NON_MUGLA_CITIES.map((c) => normalizeMuğlaText(c));

/** Türkçe-bilinçli metin normalizasyonu (mediaWatchlist.mjs normalizeMediaText ile uyumlu). */
export function normalizeMuğlaText(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw
    .toLocaleLowerCase("tr-TR")
    .replace(/ı/g, "i")
    .replace(/ğ/g, "g")
    .replace(/ü/g, "u")
    .replace(/ş/g, "s")
    .replace(/ö/g, "o")
    .replace(/ç/g, "c")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** İçerikten eşleşen Muğla ilçelerini döndürür. */
export function extractMuğlaDistricts(text: string): string[] {
  const normalized = normalizeMuğlaText(text);
  const found = new Set<string>();
  for (const [aliasNorm, district] of DISTRICT_RE_BY_ALIAS) {
    if (!aliasNorm) continue;
    if (new RegExp(`(^|\\s)${escapeRegExp(aliasNorm)}(\\s|$)`.replace(/\\s/g, "\\s"), "i").test(normalized)) {
      found.add(district);
    }
  }
  // "Muğla" tek başına il geneli olarak sayılır (ilişki kanıtı).
  if (/\bmugla\b/.test(normalized) && found.size === 0) found.add("Muğla (il geneli)");
  return [...found];
}

/** İçerikte Muğla havalanı geçiyor mu? */
export function hasMuğlaAirport(text: string): boolean {
  const normalized = normalizeMuğlaText(text);
  return AIRPORT_KEYS.some((key) => (key ? normalized.includes(key) : false));
}

/** İçerikte doğrulanmış Muğla kurumu geçiyor mu? */
export function hasMuğlaInstitution(text: string): boolean {
  const normalized = normalizeMuğlaText(text);
  return INSTITUTION_KEYS.some((key) => (key ? normalized.includes(key) : false));
}

/** İçerikte kesinlikle Muğla dışı şehir geçiyor mu? */
export function hasNonMuğlaCity(text: string): boolean {
  const normalized = normalizeMuğlaText(text);
  return NON_MUGLA_KEYS.some((key) => (key ? normalized.includes(key) : false));
}

/**
 * Bir sosyal medya/haber öğesinin Muğla ile ilişkilidirliği.
 * Kriterler (herhangi biri yeterli):
 *  1. 13 ilçeden biri geçiyor,
 *  2. Muğla havalanı (BJV/DLM) geçiyor,
 *  3. Doğrulanmış Muğla kurumu geçiyor,
 *  4. "Muğla" il genel geçiyor.
 * Reddedilme: Muğla ilişkisi yoksa false (Sabiha Gökçen, Batman Belediyesi vb.).
 */
export function isMuğlaRelevant(text: string): boolean {
  const normalized = normalizeMuğlaText(text);
  if (!normalized) return false;

  const hasDistrict = extractMuğlaDistricts(text).length > 0;
  if (hasDistrict) return true;

  if (hasMuğlaAirport(text)) return true;
  if (hasMuğlaInstitution(text)) return true;
  if (/\bmugla\b/.test(normalized)) return true;

  return false;
}

/**
 * İçerik üzerinden deterministik bir dedup anahtarı üretir (başlık + içerik özeti,
 * normalizasyon sonrası). Aynı başlığın / içeriklerin tekrarlı insert edilmesini engeller.
 * `social_posts.content_hash` (md5(platform:content)) UNIQUE kısıtlamasıyla eş zamanlı
 * uygulanır; bu fonksiyon uygulama katmanındaki erken engeldir.
 */
export function contentDedupKey({ title = "", content = "", platform = "" }: { title?: string; content?: string; platform?: string }): string {
  const norm = normalizeMuğlaText(`${platform || ""} || ${title} || ${content}`);
  return stableStringHash(norm);
}

/** Basit, deterministik dize hash'i (node:crypto'ye bağımlı değil). */
function stableStringHash(value: string): string {
  let hash = 0;
  for (let i = 0; i < value.length; i++) {
    const char = value.charCodeAt(i);
    hash = (hash << 5) - hash + char;
    hash |= 0;
  }
  return Math.abs(hash).toString(36);
}

/**
 * Gönderi listesini içeriğe göre tekilleştirir. Aynı dedup anahtarına sahip sonraki
 * kayıtları drops eder ve `{ accepted, dropped, keys }` döner.
 */
export function dedupePostsByContentHash<Post extends { title?: string; content?: string; platform?: string }>(
  posts: Post[],
  seenKeys = new Set<string>()
): { accepted: Post[]; dropped: Post[]; keys: Set<string> } {
  const accepted: Post[] = [];
  const dropped: Post[] = [];
  for (const post of posts) {
    const key = contentDedupKey(post);
    if (seenKeys.has(key)) {
      dropped.push(post);
      continue;
    }
    seenKeys.add(key);
    accepted.push(post);
  }
  return { accepted, dropped, keys: seenKeys };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Türkçe-bilinçli kelime sınırı eşleşmesi. `word` metnin içinde tam kelime olarak
 * geçiyorsa true döner; `ulaşım` içinde `ula`, `pusula` içinde `ula` gibi alt dize
 * false positive'larını engeller. Kelime karakteri = [a-zçğıöşü0-9].
 */
export function wholeWordMatch(text: string, word: string): boolean {
  const lower = text.toLocaleLowerCase("tr-TR");
  const target = word.toLocaleLowerCase("tr-TR");
  if (!target) return false;
  const escaped = escapeRegExp(target);
  const regex = new RegExp(`(^|[^a-zçğıöşü0-9])${escaped}([^a-zçğıöşü0-9]|$)`);
  return regex.test(lower);
}

/**
 * RSS / USGS / haber kaynağı metinlerindeki HTML varlıklarını güvenli çözümler
 * (&nbsp; → boşluk, &deg; → °, &amp; → &, &#37; → %, vb.). DOM'a bağımlı değil.
 */
export function decodeHtmlEntities(input: string): string {
  return String(input ?? "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&#0*39;/g, "'")
    .replace(/&deg;/gi, "°")
    .replace(/&nbsp;/gi, " ")
    .replace(/&#(\d+);/g, (_match, code: string) => {
      const codePoint = Number(code);
      return Number.isFinite(codePoint) ? String.fromCodePoint(codePoint) : "";
    })
    .replace(/\s+/g, " ")
    .trim();
}

/** Muğla relevance raporu: bir öğe kabul edilip edilmediği ve nedeni. */
export interface MuğlaRelevanceReport {
  relevant: boolean;
  districts: string[];
  hasAirport: boolean;
  hasInstitution: boolean;
  hasMuğlaToken: boolean;
  reason: string;
}

export function assessMuğlaRelevance(text: string): MuğlaRelevanceReport {
  const districts = extractMuğlaDistricts(text);
  const hasAirport = hasMuğlaAirport(text);
  const hasInstitution = hasMuğlaInstitution(text);
  const hasMuğlaToken = /\bmugla\b/.test(normalizeMuğlaText(text));
  const relevant = isMuğlaRelevant(text);
  const reason = relevant
    ? districts.length > 0
      ? `ilçe: ${districts.join(", ")}`
      : hasAirport
        ? "havalanı (BJV/DLM)"
        : hasInstitution
          ? "resmî kurum"
          : "Muğla (il geneli)"
    : "Muğla ilişki yok";
  return { relevant, districts, hasAirport, hasInstitution, hasMuğlaToken, reason };
}
