// src/utils/trafficVerification.ts
// Sıkı ilçe + fiziksel trafik eşleştirmesi, dürüst kaynak atfı,
// dahili kimlik temizliği ve uyarı tekilleştirme (deduplication).

export interface TrafficCorroborationCandidate {
  title?: string | null;
  text?: string | null;
  content?: string | null;
  region?: string | null;
  district?: string | null;
  source?: string | null;
  url?: string | null;
  published_at?: string | null;
}

export interface RawTrafficVerificationAlert {
  id: number | string;
  title: string;
  body: string | null;
  severity: string;
  source: string | null;
  created_at: string;
  metadata?: {
    verified?: boolean;
    district?: string | null;
    source_url?: string | null;
    url?: string | null;
    density?: number;
    speed?: number;
    freeFlow?: number;
    verified_sources?: TrafficCorroborationCandidate[];
  } | null;
}

export interface ValidatedTrafficSource {
  source: string;
  text: string;
  url: string | null;
  published_at?: string;
}

export interface ProcessedTrafficAlert {
  id: string;
  title: string;
  body: string;
  severity: string;
  sourceLabel: string;
  district: string;
  sourceUrl: string | null;
  created_at: string;
  hasGenuineCorroboration: boolean;
  attributionLabel: string;
  verifiedSources: ValidatedTrafficSource[];
  dedupeKey: string;
}

export const MUGLA_DISTRICTS = [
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
] as const;

const GENERIC_REGIONS = new Set([
  "",
  "mugla",
  "mugla geneli",
  "il geneli",
  "genel",
  "turkiye",
  "turkey",
  "ege",
  "bolge",
]);

/**
 * Türkçe karakter duyarlı normalizasyon:
 * ı/İ -> i, ğ -> g, ü -> u, ş -> s, ö -> o, ç -> c
 */
export function normalizeTurkishText(value: unknown): string {
  return String(value ?? "")
    .replace(/İ/g, "i")
    .replace(/I/g, "i")
    .toLocaleLowerCase("tr-TR")
    .replace(/[ıî]/g, "i")
    .replace(/ğ/g, "g")
    .replace(/[üû]/g, "u")
    .replace(/ş/g, "s")
    .replace(/ö/g, "o")
    .replace(/ç/g, "c")
    .replace(/â/g, "a")
    .replace(/['’`]/g, " ")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * İdari ceza, paylaşımlı yolculuk denetimi, siyaset veya genel gündem haberleri
 * ASLA fiziksel trafik/yol tıkanıklığı teyidi olarak kabul edilmez.
 */
export const EXCLUDED_NON_TRAFFIC_PHRASES: readonly string[] = [
  "marti tag",
  "tag surucu",
  "tag sofor",
  "korsan tasimacilik",
  "korsan taksi",
  "ceza",
  "para cezasi",
  "idari ceza",
  "trafik cezasi",
  "idari yaptirim",
  "bin tl",
  "ihale",
  "meclis",
  "belediye meclis",
  "milletvekili",
  "secim",
  "siyasi",
  "parti",
  "butce",
  "vergi",
  "zam",
  "tarife",
  "mahkeme",
  "dava",
  "tutuklandi",
  "gozalti",
  "operasyon",
  "uyusturucu",
  "dolandiricilik",
  "festival",
  "konser",
];

/**
 * Fiziksel yol / trafik akış bozulmasını doğrudan anlatan ifadeler.
 */
export const PHYSICAL_TRAFFIC_PHRASES: readonly string[] = [
  "kaza",
  "kazasi",
  "zincirleme",
  "carpisti",
  "devrildi",
  "takla atti",
  "yol calismasi",
  "yol calismalari",
  "kapandi",
  "trafige kapali",
  "trafige kapandi",
  "ulasima kapali",
  "ulasima kapandi",
  "yol kapali",
  "kuyruk",
  "arac kuyrugu",
  "sikisiklik",
  "sikisikligi",
  "kilitlendi",
  "heyelan",
  "toprak kaymasi",
  "kaya dusmesi",
  "bakim",
  "onarim",
  "asfalt calismasi",
  "cokme",
  "yol cokmesi",
  "trafik durdu",
  "trafik akisi durdu",
  "tek serit",
  "serit kapandi",
  "su baskini",
];

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function containsPhrase(normalizedText: string, phrase: string): boolean {
  if (!normalizedText || !phrase) return false;
  const escaped = escapeRegex(phrase);
  return new RegExp(`(?:^|\\s)${escaped}(?:$|\\s|[a-z0-9]*)`, "i").test(normalizedText);
}

function containsExactBoundaryPhrase(normalizedText: string, phrase: string): boolean {
  if (!normalizedText || !phrase) return false;
  const escaped = escapeRegex(phrase);
  // Türkçe ekleri (örn. "bodrum da", "bodrumda", "kazada", "cezasi", "kapandi") güvenli şekilde yakalar
  // ancak tamamen ilgisiz kelime içinde eşleşmeyi önler (kelime başı sınırı zorunlu).
  return new RegExp(`(?:^|\\s)${escaped}`, "i").test(normalizedText);
}

/**
 * Metnin idari ceza / siyaset / genel haber olmadığını ve gerçek bir fiziksel
 * yol/trafik durumunu tarif ettiğini doğrular.
 */
export function isPhysicalTrafficCondition(text: string): boolean {
  const normalized = normalizeTurkishText(text);
  if (!normalized) return false;

  // İdari ceza, Martı TAG, ihale, meclis vb. kesin ret
  if (EXCLUDED_NON_TRAFFIC_PHRASES.some((phrase) => containsExactBoundaryPhrase(normalized, phrase))) {
    return false;
  }

  return PHYSICAL_TRAFFIC_PHRASES.some((phrase) => containsExactBoundaryPhrase(normalized, phrase));
}

/**
 * Haber / sosyal paylaşım metninin başlık, içerik veya doğrulanmış `region`
 * alanında hedef ilçe adını açıkça geçirdiğini doğrular.
 */
export function matchesDistrictStrictly(
  district: string,
  item: Pick<TrafficCorroborationCandidate, "title" | "text" | "content" | "region" | "district">
): boolean {
  const normDistrict = normalizeTurkishText(district);
  if (!normDistrict || GENERIC_REGIONS.has(normDistrict)) return false;

  const combinedText = normalizeTurkishText([item.title, item.text, item.content].filter(Boolean).join(" "));
  if (combinedText && containsExactBoundaryPhrase(combinedText, normDistrict)) {
    return true;
  }

  const normRegion = normalizeTurkishText(item.region);
  if (normRegion && !GENERIC_REGIONS.has(normRegion) && containsPhrase(normRegion, normDistrict)) {
    return true;
  }

  return false;
}

/**
 * Bir haberin veya sosyal gönderinin belirtilen ilçenin trafik uyarısını
 * teyit edip edemeyeceğini sıkı kurallarla kontrol eder:
 *  a) İlçe adı başlık, içerik veya doğrulanmış `region` alanında açıkça geçmeli
 *  b) Metin gerçek bir fiziksel yol/trafik koşulu anlatmalı (ceza/Martı TAG/ihale/meclis reddedilir)
 */
export function isValidTrafficCorroboration(
  district: string,
  item: TrafficCorroborationCandidate
): boolean {
  if (!matchesDistrictStrictly(district, item)) return false;
  const combinedText = [item.title, item.text, item.content].filter(Boolean).join(" ").trim();
  if (!combinedText) return false;
  return isPhysicalTrafficCondition(combinedText);
}

export function normalizeAlertSourceUrl(url: unknown): string {
  if (typeof url !== "string") return "";
  const trimmed = url.trim();
  if (!trimmed) return "";
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    const pathname = parsed.pathname.replace(/\/+$/, "");
    return `${parsed.protocol}//${parsed.host.toLowerCase()}${pathname}${parsed.search}`;
  } catch {
    return "";
  }
}

export function filterValidTrafficSources<T extends TrafficCorroborationCandidate>(
  district: string,
  sources: T[] | null | undefined
): ValidatedTrafficSource[] {
  if (!Array.isArray(sources) || sources.length === 0) return [];
  const seen = new Set<string>();
  const valid: ValidatedTrafficSource[] = [];

  for (const item of sources) {
    if (!item || typeof item !== "object") continue;
    if (!isValidTrafficCorroboration(district, item)) continue;
    const text = String(item.text ?? item.title ?? item.content ?? "").trim();
    const safeUrl = normalizeAlertSourceUrl(item.url) || null;
    const key = `${normalizeTurkishText(text)}|${safeUrl ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    valid.push({
      source: String(item.source ?? "Yerel Kaynak").trim() || "Yerel Kaynak",
      text,
      url: safeUrl,
      published_at: typeof item.published_at === "string" ? item.published_at : undefined,
    });
  }

  return valid;
}

/**
 * İç servis / edge-function adlarını (örn. "traffic-teyit") kullanıcıya
 * sızdırmadan yerelleştirilmiş temiz etiketlere dönüştürür.
 */
export function formatAlertSourceLabel(
  source: unknown,
  lang: "tr" | "en" | "de" = "tr"
): string {
  const isEn = lang === "en";
  const raw = String(source ?? "").trim();
  if (!raw) return isEn ? "Live Traffic Monitor" : "Canlı Trafik İzleme";

  const norm = normalizeTurkishText(raw);
  if (
    norm === "traffic teyit" ||
    norm === "traffic verify" ||
    norm === "traffic verification" ||
    norm === "trafik teyit" ||
    norm === "canli trafik izleme" ||
    norm === "live traffic monitor"
  ) {
    return isEn ? "Live Traffic Monitor" : "Canlı Trafik İzleme";
  }
  if (norm === "spike scan" || norm === "anomaly scan") {
    return isEn ? "City Anomaly Monitor" : "Şehir Anomali İzleme";
  }
  if (norm === "news scrape") {
    return isEn ? "Local Press Monitor" : "Yerel Basın İzleme";
  }
  return raw;
}

export function getTrafficAttributionLabel(
  hasGenuineCorroboration: boolean,
  lang: "tr" | "en" | "de" = "tr"
): string {
  const isEn = lang === "en";
  if (hasGenuineCorroboration) {
    return isEn ? "TomTom + verified field source" : "TomTom + saha kaynağı teyidi";
  }
  return isEn ? "TomTom Live Flow" : "TomTom Canlı Akış";
}

/**
 * Gerçek teyit kaynağı eşleşmediyse "TomTom + sosyal kaynak teyidi" ifadesini
 * "TomTom Canlı Akış" ile değiştirir ve dahili "traffic-teyit" etiketini temizler.
 */
export function sanitizeTrafficAlertBody(
  body: unknown,
  hasGenuineCorroboration: boolean,
  lang: "tr" | "en" | "de" = "tr"
): string {
  const isEn = lang === "en";
  let text = String(body ?? "").trim();
  if (!text) {
    return getTrafficAttributionLabel(hasGenuineCorroboration, lang);
  }

  // Dahili fonksiyon adı sızıntısını temizle
  text = text.replace(/\btraffic[-_ ]teyit\b/gi, isEn ? "Live Traffic Monitor" : "Canlı Trafik İzleme");

  if (!hasGenuineCorroboration) {
    const replacement = isEn ? "TomTom Live Flow" : "TomTom Canlı Akış";
    text = text
      .replace(/TomTom\s*\+\s*sosyal\s+kaynak\s+teyidi/gi, replacement)
      .replace(/TomTom\s*\+\s*basın\s+teyidi/gi, replacement)
      .replace(/TomTom\s*\+\s*basin\s+teyidi/gi, replacement)
      .replace(/TomTom\s*\+\s*social\s+source\s+verification/gi, replacement)
      .replace(/sosyal\s+kaynak\s+teyidi/gi, replacement);
  }

  return text;
}

export function extractAlertDistrict(alert: {
  title?: unknown;
  body?: unknown;
  metadata?: { district?: unknown } | null;
}): string {
  const metaDistrict = String(alert.metadata?.district ?? "").trim();
  if (metaDistrict) return metaDistrict;

  const title = String(alert.title ?? "");
  const normTitle = normalizeTurkishText(title);
  for (const district of MUGLA_DISTRICTS) {
    if (containsExactBoundaryPhrase(normTitle, normalizeTurkishText(district))) {
      return district;
    }
  }

  const body = String(alert.body ?? "");
  const normBody = normalizeTurkishText(body);
  for (const district of MUGLA_DISTRICTS) {
    if (containsExactBoundaryPhrase(normBody, normalizeTurkishText(district))) {
      return district;
    }
  }

  return "";
}

/**
 * Normalize edilmiş `(district + title + sourceUrl)` tekilleştirme anahtarı.
 */
export function buildTrafficAlertDedupeKey(params: {
  district?: unknown;
  title?: unknown;
  sourceUrl?: unknown;
}): string {
  const normDistrict = normalizeTurkishText(params.district);
  const normTitle = normalizeTurkishText(params.title);
  const normUrl = normalizeAlertSourceUrl(params.sourceUrl);
  return `${normDistrict}|${normTitle}|${normUrl}`;
}

export function isTrafficVerificationAlertSource(source: unknown): boolean {
  const norm = normalizeTurkishText(source);
  return (
    norm === "traffic teyit" ||
    norm === "traffic verify" ||
    norm === "canli trafik izleme" ||
    norm === "live traffic monitor"
  );
}

/**
 * `TEYİTLİ TRAFİK UYARILARI` listesi için:
 *  1) Her uyarının `verified_sources` kayıtlarını sıkı ilçe + fiziksel trafik kuralıyla filtreler
 *  2) Teyit yoksa "TomTom + sosyal kaynak teyidi" yerine "TomTom Canlı Akış" yazar
 *  3) Dahili "traffic-teyit" etiketini temizler
 *  4) Normalize edilmiş `(district + title + sourceUrl)` anahtarıyla tekilleştirir
 */
export function processTrafficVerificationAlerts(
  alerts: RawTrafficVerificationAlert[],
  lang: "tr" | "en" | "de" = "tr"
): ProcessedTrafficAlert[] {
  const byKey = new Map<string, ProcessedTrafficAlert>();

  for (const alert of alerts) {
    if (!alert || typeof alert !== "object") continue;

    const district = extractAlertDistrict(alert);
    const validSources = filterValidTrafficSources(district, alert.metadata?.verified_sources);
    const hasGenuineCorroboration = validSources.length > 0;

    const sourceUrl =
      validSources[0]?.url ??
      (normalizeAlertSourceUrl(alert.metadata?.source_url ?? alert.metadata?.url) || null);

    const dedupeKey = buildTrafficAlertDedupeKey({
      district,
      title: alert.title,
      sourceUrl,
    });

    const processed: ProcessedTrafficAlert = {
      id: String(alert.id),
      title: String(alert.title ?? (lang === "en" ? "Traffic Alert" : "Trafik Uyarısı")).trim(),
      body: sanitizeTrafficAlertBody(alert.body, hasGenuineCorroboration, lang),
      severity: String(alert.severity ?? "medium"),
      sourceLabel: formatAlertSourceLabel(alert.source, lang),
      district,
      sourceUrl,
      created_at: String(alert.created_at ?? ""),
      hasGenuineCorroboration,
      attributionLabel: getTrafficAttributionLabel(hasGenuineCorroboration, lang),
      verifiedSources: validSources,
      dedupeKey,
    };

    const existing = byKey.get(dedupeKey);
    if (!existing) {
      byKey.set(dedupeKey, processed);
      continue;
    }

    // Çakışma varsa: gerçek teyit kaynağı olanı, eşitse daha yeni olanı tut
    const existingTime = Date.parse(existing.created_at) || 0;
    const candidateTime = Date.parse(processed.created_at) || 0;
    if (
      (processed.hasGenuineCorroboration && !existing.hasGenuineCorroboration) ||
      (processed.hasGenuineCorroboration === existing.hasGenuineCorroboration && candidateTime > existingTime)
    ) {
      byKey.set(dedupeKey, processed);
    }
  }

  return Array.from(byKey.values());
}
