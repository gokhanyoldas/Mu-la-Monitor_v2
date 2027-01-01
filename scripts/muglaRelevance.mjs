/**
 * scripts/muglaRelevance.mjs
 *
 * Node.js ESM port of src/lib/muglaRelevance.ts: Muğla-only relevance filter +
 * content deduplication for `social_posts` ingestion. Self-contained (no TS /
 * vite dependencies) so it can be required by the autonomous ingestion scripts
 * under plain `node`. Mirrors the geographic allowlist in
 * scripts/mediaWatchlist.mjs.
 */

const MUGLA_DISTRICTS = Object.freeze([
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

const MUGLA_DISTRICT_ALIASES = Object.freeze({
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

const MUGLA_AIRPORTS = Object.freeze([
  "Milas-Bodrum (BJV)",
  "Milas Bodrum BJV",
  "BJV",
  "Milas-Bodrum Havalimanı",
  "Milas Bodrum Havalimanı",
  "Dalaman (DLM)",
  "Dalaman DLM",
  "Dalaman Havalimanı",
]);

const MUGLA_INSTITUTIONS = Object.freeze([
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

const NON_MUGLA_CITIES = Object.freeze([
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

function normalizeMuğlaText(raw) {
  if (typeof raw !== "string") return "";
  return String(raw)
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

const DISTRICT_RE_BY_ALIAS = new Map(
  Object.entries(MUGLA_DISTRICT_ALIASES).map(([alias, district]) => [normalizeMuğlaText(alias), district])
);

const AIRPORT_KEYS = MUGLA_AIRPORTS.map((a) => normalizeMuğlaText(a));
const INSTITUTION_KEYS = MUGLA_INSTITUTIONS.map((i) => normalizeMuğlaText(i));
const NON_MUGLA_KEYS = NON_MUGLA_CITIES.map((c) => normalizeMuğlaText(c));

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function stableStringHash(value) {
  let hash = 0;
  for (let i = 0; i < value.length; i++) {
    const char = value.charCodeAt(i);
    hash = (hash << 5) - hash + char;
    hash |= 0;
  }
  return Math.abs(hash).toString(36);
}

export function extractMuğlaDistricts(text) {
  const normalized = normalizeMuğlaText(text);
  const found = new Set();
  for (const [aliasNorm, district] of DISTRICT_RE_BY_ALIAS) {
    if (!aliasNorm) continue;
    if (new RegExp(`(^|\\s)${escapeRegExp(aliasNorm)}(\\s|$)`, "i").test(normalized)) {
      found.add(district);
    }
  }
  if (/\bmugla\b/.test(normalized) && found.size === 0) found.add("Muğla (il geneli)");
  return [...found];
}

export function hasMuğlaAirport(text) {
  const normalized = normalizeMuğlaText(text);
  return AIRPORT_KEYS.some((key) => key && normalized.includes(key));
}

export function hasMuğlaInstitution(text) {
  const normalized = normalizeMuğlaText(text);
  return INSTITUTION_KEYS.some((key) => key && normalized.includes(key));
}

export function hasNonMuğlaCity(text) {
  const normalized = normalizeMuğlaText(text);
  return NON_MUGLA_KEYS.some((key) => key && normalized.includes(key));
}

export function isMuğlaRelevant(text) {
  const normalized = normalizeMuğlaText(text);
  if (!normalized) return false;
  if (extractMuğlaDistricts(text).length > 0) return true;
  if (hasMuğlaAirport(text)) return true;
  if (hasMuğlaInstitution(text)) return true;
  if (/\bmugla\b/.test(normalized)) return true;
  return false;
}

export function contentDedupKey({ title = "", content = "", platform = "" } = {}) {
  const norm = normalizeMuğlaText(`${platform || ""} || ${title} || ${content}`);
  return stableStringHash(norm);
}

export function dedupePostsByContentHash(posts, seenKeys = new Set()) {
  const accepted = [];
  const dropped = [];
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

export function assessMuğlaRelevance(text) {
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

export { MUGLA_DISTRICTS, MUGLA_AIRPORTS, MUGLA_INSTITUTIONS, NON_MUGLA_CITIES, normalizeMuğlaText };
