export interface TrafficSocialPost {
  content?: string | null;
  platform?: string | null;
  url?: string | null;
  district?: string | null;
  region?: string | null;
  published_at?: string | null;
}

export interface TrafficNewsItem {
  district: string | null;
  region?: string | null;
  text: string;
  source: string;
  link: string | null;
  published_at: string;
}

export interface TrafficHotspot {
  name: string;
  lat?: number;
  lon?: number;
  density: number;
  [key: string]: unknown;
}

function safeHttpUrl(value?: string | null): string | null {
  if (!value) return null;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

export function normalizeTurkishTrafficText(value?: string | null): string {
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

const EXCLUDED_NON_TRAFFIC = [
  "marti tag",
  "tag surucu",
  "korsan tasimacilik",
  "ceza",
  "para cezasi",
  "idari ceza",
  "bin tl",
  "ihale",
  "meclis",
  "milletvekili",
  "secim",
  "siyasi",
  "butce",
  "vergi",
  "mahkeme",
  "dava",
  "festival",
  "konser",
];

const PHYSICAL_TRAFFIC_TERMS = [
  "kaza",
  "kazasi",
  "zincirleme",
  "carpisti",
  "devrildi",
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
  "bakim",
  "onarim",
  "cokme",
  "trafik durdu",
  "tek serit",
  "serit kapandi",
];

const GENERIC_REGIONS = new Set(["", "mugla", "mugla geneli", "il geneli", "genel", "turkiye", "turkey"]);

function hasWordStartPhrase(normalizedText: string, phrase: string): boolean {
  if (!normalizedText || !phrase) return false;
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|\\s)${escaped}`, "i").test(normalizedText);
}

export function isValidDistrictTrafficCorroboration(
  district: string,
  item: Pick<TrafficNewsItem, "text" | "region">,
): boolean {
  const normDistrict = normalizeTurkishTrafficText(district);
  if (!normDistrict || GENERIC_REGIONS.has(normDistrict)) return false;

  const normText = normalizeTurkishTrafficText(item.text);
  const normRegion = normalizeTurkishTrafficText(item.region);
  const districtMatched =
    hasWordStartPhrase(normText, normDistrict) ||
    (!GENERIC_REGIONS.has(normRegion) && hasWordStartPhrase(normRegion, normDistrict));
  if (!districtMatched) return false;

  if (EXCLUDED_NON_TRAFFIC.some((term) => hasWordStartPhrase(normText, term))) return false;
  return PHYSICAL_TRAFFIC_TERMS.some((term) => hasWordStartPhrase(normText, term));
}

export function toTrafficNewsItem(post: TrafficSocialPost): TrafficNewsItem | null {
  const text = String(post.content ?? "").trim();
  const publishedAt = String(post.published_at ?? "").trim();
  if (!text || !publishedAt) return null;
  return {
    district: post.district?.trim() || null,
    region: post.region?.trim() || null,
    text: text.slice(0, 600),
    source: post.platform?.trim() || "Sosyal medya",
    link: safeHttpUrl(post.url),
    published_at: publishedAt,
  };
}

export function isTrafficNews(item: TrafficNewsItem, keywords: string[]): boolean {
  const text = item.text.toLocaleLowerCase("tr-TR");
  return keywords.some((keyword) => {
    const escaped = keyword.toLocaleLowerCase("tr-TR").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(?:^|[^\\p{L}\\p{N}])${escaped}(?:$|[^\\p{L}\\p{N}])`, "u").test(text);
  });
}

export function mergeTrafficHotspots(
  expectedDistricts: TrafficHotspot[],
  freshHotspots: TrafficHotspot[],
  previousHotspots: TrafficHotspot[],
  fetchedAt: string,
) {
  const freshByDistrict = new Map(freshHotspots.map((hotspot) => [hotspot.name, hotspot]));
  const previousByDistrict = new Map(previousHotspots.map((hotspot) => [hotspot.name, hotspot]));
  const hotspots = expectedDistricts.flatMap((district) => {
    const fresh = freshByDistrict.get(district.name);
    if (fresh) return [{ ...district, ...fresh, stale: false, fetched_at: fetchedAt }];
    const previous = previousByDistrict.get(district.name);
    return previous ? [{ ...district, ...previous, stale: true }] : [];
  });
  const freshDistricts = expectedDistricts
    .filter((district) => freshByDistrict.has(district.name))
    .map((district) => district.name);
  const staleDistricts = hotspots.filter((hotspot) => hotspot.stale).map((hotspot) => hotspot.name);
  const missingDistricts = expectedDistricts
    .filter((district) => !freshByDistrict.has(district.name) && !previousByDistrict.has(district.name))
    .map((district) => district.name);

  return {
    hotspots,
    coverage: {
      expected: expectedDistricts.length,
      fresh: freshDistricts.length,
      stale: staleDistricts.length,
      missing: missingDistricts.length,
      fresh_districts: freshDistricts,
      stale_districts: staleDistricts,
      missing_districts: missingDistricts,
    },
  };
}
