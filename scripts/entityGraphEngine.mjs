#!/usr/bin/env node
/**
 * Muğla Monitör v2 — Civic Knowledge Graph Engine (Layer 2)
 * ─────────────────────────────────────────────────────────────────────────────
 * Pure ESM, deterministic, evidence-only graph builder.
 *
 * • hydrateProtocolWatchlist(): okunabilir canlı `protocol_members` (Muğla
 *   Protokol) listesini 1.-hop kişiler/kurumlar olarak yükler; tablo boş,
 *   erişilemez veya beklenen kolonları vermiyorsa `mediaWatchlist.mjs`
 *   statik watchlist'ine güzergâhî düşer.
 * • extractEntitiesAndRelations(): PR #106/#107 sanitizasyonunu yeniden
 *   kullanır; `tabKey`, Spike Scanner, yabancı deprem (Kimbe/PNG, Alaska),
 *   Huawei/iPhone/Samsung ve "bodrum katı"/"dip nokta" anekdotları asla
 *   grafiğe girmez. 1.-hop varlığın yanında anılan 2.-hop varlıkları
 *   konservatif Türkçe proper-noun / kurum-şekli çıkarımıyla bulur ve
 *   kanıt URL'sine bağlı tek yönlü ekspler üretir.
 * • syncCivicEntityGraph(): tablolar henüz uygulanmamışsa/hatalıysa
 *   `fatal:false` uyarı döner; çağırıcı normal bülteni kesintisiz gönderebilir.
 *
 * Kanun: spekülasyon yok, kişilik profilleme yok, yüz tanıma yok, doğrulanmamış
 * iddia yok. Her ilişki en az bir `evidence_url` ve `observed_at` taşır.
 */

import { createHash } from "node:crypto";

import {
  cleanMediaText,
  extractDistricts,
  isForeignOrOutOfRangeQuake,
  isNonGeographicDeepLevelNoise,
  isQuakeText,
  isUnrelatedMemeOrTechNoise,
  normalizeMediaText,
} from "./mediaWatchlist.mjs";
import { sanitizeMediaItems } from "./mediaDigestEngine.mjs";
import { stripRepeatedTitleHalf } from "./mediaText.mjs";

// ───────────────────────────────────────────────────────────────────────────
// Sabitler / tipler
// ───────────────────────────────────────────────────────────────────────────

export const CIVIC_ENTITY_TYPES = Object.freeze([
  "person",
  "institution",
  "association",
  "company",
  "project",
  "platform",
]);

export const CIVIC_RELATION_TYPES = Object.freeze([
  "appointment",
  "meeting",
  "collaboration",
  "criticism",
  "lawsuit",
  "procurement",
  "statement",
  "mention",
]);

export const CIVIC_TONES = Object.freeze(["Bilgi", "Olumlu", "Eleştiri / Şikâyet"]);

export const CIVIC_SOURCE_ORIGINS = Object.freeze([
  "protocol_sync",
  "watchlist",
  "discovered",
]);

export const CIVIC_STATUSES = Object.freeze([
  "core",
  "pending_review",
  "tracked",
  "ignored",
]);

const UUID_NAMESPACE_ENTITY = "civic-entity-graph:v1:entity";
const UUID_NAMESPACE_RELATION = "civic-entity-graph:v1:relation";

const ORG_SUFFIX_PATTERN = [
  "Ltd\\.?\\s*Şti\\.?",
  "A\\.?Ş\\.?",
  "Belediye\\s+Başkanlığı",
  "Belediyesi",
  "Kaymakamlığı",
  "Valiliği",
  "Müdürlüğü",
  "Birliği",
  "Derneği",
  "Platformu",
  "Cemiyeti",
  "Mahkemesi",
  "Odası",
  "Universitesi",
  "Üniversitesi",
  "Limanı",
  "Isletmesi",
  "Vakfı",
  "Federasyonu",
  "Kongresi",
  "Enstitüsü",
  "Hastanesi",
  "Şirketi",
  "Fabrikası",
  "Tesisi",
  "Idaresi",
].join("|");

const ORG_INFLECTION = "(?:['’]?(?:nda|nde|dan|den|tan|ten|tar|ter|tin|tın|tün|nin|nun|na|ni|nı|nü))?";
const ORG_PATTERN = new RegExp(
  `(?<![A-Za-zÇĞİÖŞÜçğıöşü])([A-ZÇĞİÖŞÜ][a-zçğıöşü]{2,}(?:\\s+[A-ZÇĞİÖŞÜ][a-zçğıöşü]{2,}){0,6}\\s+(?:${ORG_SUFFIX_PATTERN})${ORG_INFLECTION})(?![A-Za-zÇĞİÖŞÜçğıöşü])`,
  "g"
);

const PERSON_TOKEN = "[A-ZÇĞİÖŞÜ][a-zçğıöşü]{2,}";
const PERSON_BOUNDARY = "(?<![A-Za-zÇĞİÖŞÜçğıöşü])";
const PERSON_END = "(?![A-Za-zÇĞİÖŞÜçğıöşü])";
const PERSON_PATTERN_2 = new RegExp(
  `${PERSON_BOUNDARY}(?:${PERSON_TOKEN}\\s+){1}${PERSON_TOKEN}${PERSON_END}`,
  "g"
);
const PERSON_PATTERN_3 = new RegExp(
  `${PERSON_BOUNDARY}(?:${PERSON_TOKEN}\\s+){2}${PERSON_TOKEN}${PERSON_END}`,
  "g"
);

const GENERIC_ROLE_TOKENS = new Set(
  (
    "vali valisi valim baskani baskan mudur muduru rektor memur belediye " +
    "belediyesi ilce kaymakam kaymakami universite universitesi odasi odas " +
    "birligi birlig dernegi dernek cemiyet cemiyeti isci sekreter yardimci " +
    "yardimcosi genel mudur mudururu kurum kurumu kurulus koordinat " +
    "komutani mudurugu il muduru ltd sti asti"
  )
    .split(/\s+/)
    .filter(Boolean)
);

const GEO_PLACE_TOKENS = new Set(
  (
    "mugla datca bodrum marmaris fethiye milas ortaca dalaman koycegez " +
    "seydikemer yatagan kavaklidere mentese rodos kos istankoy gokova " +
    "hisaronu astypalaia alaska kimbe papua guinea newzealand australya " +
    "amerika usa"
  )
    .split(/\s+/)
    .filter(Boolean)
);

const BRAND_TOKENS = /\b(?:huawei\s+pura|iphone|ipad|samsung|galaxy|redmi|xiaomi|pixel)\b/i;

/**
 * Haber kaynağı / ajans adları ve başlık kırpıntıları (ör. "Son Dakika",
 * "Hamle Gazetesi", "Personel Alacak", "Başvuru Tarihleri Belli",
 * "İlk Meclisi Toplanıyor", "Kente Değer Katacak") asla kişi düğümü sayılmaz.
 */
const MEDIA_OR_HEADLINE_NOISE_TOKENS = new Set(
  (
    "son dakika gazete gazetesi haber haberler haberi ajans ajansi medya bulten " +
    "gundem manset yayin canli tv radyo portal basin kaynak " +
    "personel alimi alim alacak basvuru tarihleri tarih belli oldu olacak " +
    "ilk meclis meclisi toplaniyor toplantisi kente deger katacak karar kararlar " +
    "masada milletvekili vekil baskanliginda aciklama duyuru ihale ilan " +
    "ekonomi spor magazin hava durumu trafik deprem yangin kaza uyari " +
    "ihlas anka anadolu demiroren hamle"
  )
    .split(/\s+/)
    .filter(Boolean)
);

const LEADING_MEDIA_PREFIX_REGEX =
  /^(?:(?:Son\s+Dakika|Dakika|İhlas\s+Haber\s+Ajansı|IHLAS\s+Haber\s+Ajansı|Anadolu\s+Ajansı|Demirören\s+Haber\s+Ajansı|Anka\s+Haber(?:\s+Ajansı)?|Muğla\s+Gazetesi|Hamle\s+Gazetesi|Bodrum\s+Gündem|Gazetesi|Haber\s+Merkezi|Haber)\s+)+/i;

const RELATION_CUE_REGEX =
  /(atandi|atadi|atama|atanacak|goreve|gorevi|dava|ihale|teklif|satin\s+alimi|alimi|toplanti|toplantiya|encumen|meclis|gorusme|acikladi|aciklama|ifade|bildirdi|duyurdu|elestiri|itinbali|shikayet|sikayet|yetersiz|ihmal|tepki|gecikme|skandal|is\s+birligi|mutabakat|anlasma|personel|daimi|kadro|ilan|ilama|on\s+gorusme|ispat|tahkik|yargi|hukuk|sorusturma)/i;

const POSITIVE_TONE_REGEX =
  /(basari|cozum|destekledi|destekliyor|imzalandi|onaylandi|geliesti|iyi|pozitif|basarili|basariyor)/i;

const COMPLAINT_TONE_REGEX =
  /(elestiri|itinbali|shikayet|sikayet|yetersiz|ihmal|tepki|gecikme|skandal|kusur|tazminat|dava|sorusturma|fazla\s+ucret|artis)/i;

// ───────────────────────────────────────────────────────────────────────────
// Yardımcılar
// ───────────────────────────────────────────────────────────────────────────

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function cleanText(value, fallback = "") {
  if (typeof value === "string") return cleanMediaText(value);
  if (value && typeof value === "object") {
    const nested =
      value.name ||
      value.isim ||
      value.canonical_name ||
      value.label ||
      value.title ||
      value.unvan;
    if (typeof nested === "string") return cleanMediaText(nested);
  }
  return fallback;
}

function trimTo(value, max) {
  const text = cleanText(value);
  return text.length > max ? `${text.slice(0, Math.max(0, max - 1))}…` : text;
}

export function slugifyTurkish(value) {
  const slug = normalizeMediaText(value)
    .split(/\s+/)
    .filter(Boolean)
    .join("-")
    .slice(0, 180);
  return slug || "entity";
}

function deterministicUuid(namespace, name) {
  const hash = createHash("sha1").update(`${namespace}:${name}`).digest();
  hash[6] = (hash[6] & 0x0f) | 0x50; // version 5
  hash[8] = (hash[8] & 0x3f) | 0x80; // variant 10xx
  const hex = hash.subarray(0, 16).toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function rankSource(origin) {
  if (origin === "protocol_sync") return 3;
  if (origin === "watchlist") return 2;
  return 1;
}

function rankStatus(status) {
  if (status === "core") return 4;
  if (status === "tracked") return 3;
  if (status === "pending_review") return 2;
  return 1;
}

function earliestIso(a, b) {
  const ta = Date.parse(a || "");
  const tb = Date.parse(b || "");
  if (!Number.isFinite(ta) && !Number.isFinite(tb)) return new Date().toISOString();
  if (!Number.isFinite(ta)) return b;
  if (!Number.isFinite(tb)) return a;
  return ta <= tb ? a : b;
}

function latestIso(a, b) {
  const ta = Date.parse(a || "");
  const tb = Date.parse(b || "");
  if (!Number.isFinite(ta) && !Number.isFinite(tb)) return new Date().toISOString();
  if (!Number.isFinite(ta)) return b;
  if (!Number.isFinite(tb)) return a;
  return ta >= tb ? a : b;
}

function makeEntity(input = {}) {
  const canonicalName = cleanText(input.canonical_name || input.name || "");
  if (!canonicalName) return null;
  const entityType = CIVIC_ENTITY_TYPES.includes(input.entity_type) ? input.entity_type : "person";
  const sourceOrigin = CIVIC_SOURCE_ORIGINS.includes(input.source_origin)
    ? input.source_origin
    : "watchlist";
  const status = CIVIC_STATUSES.includes(input.status) ? input.status : "pending_review";
  const slug = `${entityType}:${slugifyTurkish(canonicalName)}`;
  const observedAt =
    cleanText(input.first_seen_at) || cleanText(input.last_seen_at) || new Date().toISOString();
  const aliases = new Set(
    [canonicalName, ...(Array.isArray(input.aliases) ? input.aliases : [])]
      .map((alias) => cleanText(alias))
      .filter(Boolean)
  );
  const metadata = { ...(input.metadata && typeof input.metadata === "object" ? input.metadata : {}) };
  metadata.aliases = [...aliases];
  const rawCount = Number(input.distinct_source_count);
  const distinctSourceCount =
    Number.isFinite(rawCount) && rawCount > 0
      ? Math.trunc(rawCount)
      : sourceOrigin === "discovered"
        ? 0
        : 1;
  return {
    id: deterministicUuid(UUID_NAMESPACE_ENTITY, slug),
    canonical_name: canonicalName,
    slug,
    entity_type: entityType,
    title_role: cleanText(input.title_role) || null,
    source_origin: sourceOrigin,
    status,
    distinct_source_count: distinctSourceCount,
    first_seen_at: observedAt,
    last_seen_at: cleanText(input.last_seen_at) || observedAt,
    metadata,
    aliases: [...aliases],
    eligibleForAutoTrack: sourceOrigin === "discovered" ? distinctSourceCount >= 2 : true,
  };
}

function dedupeEntities(entities) {
  const map = new Map();
  for (const raw of asArray(entities)) {
    const entity = makeEntity(raw);
    if (!entity) continue;
    const existing = map.get(entity.slug);
    if (!existing) {
      map.set(entity.slug, entity);
      continue;
    }
    const merged = {
      ...existing,
      title_role: existing.title_role || entity.title_role,
      source_origin:
        rankSource(existing.source_origin) >= rankSource(entity.source_origin)
          ? existing.source_origin
          : entity.source_origin,
      status:
        rankStatus(existing.status) >= rankStatus(entity.status)
          ? existing.status
          : entity.status,
      distinct_source_count: Math.max(existing.distinct_source_count, entity.distinct_source_count),
      first_seen_at: earliestIso(existing.first_seen_at, entity.first_seen_at),
      last_seen_at: latestIso(existing.last_seen_at, entity.last_seen_at),
      aliases: [...new Set([...(existing.aliases || []), ...(entity.aliases || [])])],
      metadata: {
        ...existing.metadata,
        ...entity.metadata,
        aliases: [...new Set([...(existing.metadata?.aliases || []), ...(entity.metadata?.aliases || [])])],
      },
    };
    merged.id = existing.id;
    merged.slug = existing.slug;
    map.set(merged.slug, merged);
  }
  return [...map.values()];
}

function isCoreProtocolTitle(title = "") {
  const normalized = normalizeMediaText(title);
  return /\b(?:vali|rektor|basmsavc|buyuksehir\s+belediye\s+baskani|il\s+emniyet\s+muduru|il\s+jandarma\s+komutani|vali\s+yardimcisi)\b/.test(normalized);
}

function isCoreInstitutionName(name = "") {
  const normalized = normalizeMediaText(name);
  return /\b(?:buyuksehir\s+belediyesi|mugla\s+valiligi|universitesi|il\s+emniyet\s+mudurlugu|il\s+jandarma\s+komutanligi|afad\s+il\s+mudurlugu|cumhuriyet\s+basmsavciligi|mugla\s+barsos)\b/.test(normalized);
}

function isGenericInstitution(institution = {}) {
  const key = cleanText(institution.key).toLowerCase();
  if (key === "ilce_belediyeleri") return true;
  const label = normalizeMediaText(institution.label || institution.canonical_name || "");
  const aliases = asArray(institution.aliases).map((alias) => normalizeMediaText(alias));
  const genericAliasCount = aliases.filter((alias) =>
    /^(?:belediye|belediyeleri|ilce\s+belediyesi|il\s+belediyesi)$/.test(alias)
  ).length;
  return genericAliasCount > 0 && (aliases.length <= 2 || genericAliasCount === aliases.length);
}

function isCoreInstitution(institution = {}) {
  return isCoreInstitutionName(
    institution.label || institution.canonical_name || institution.name || ""
  );
}

/**
 * Statik/fallback watchlist'i graph entity'lerine dönüştürür.
 * Kabul ettiği şekiller: MEDIA_WATCHLIST nesnesi, entity dizisi veya
 * ham protocol_members satırları.
 */
export function normalizeWatchlist(watchlist) {
  if (!watchlist) return [];
  if (Array.isArray(watchlist)) {
    const looksLikeEntities = watchlist.some(
      (row) =>
        row &&
        typeof row === "object" &&
        Boolean(row.canonical_name || row.slug || row.entity_type || row.aliases)
    );
    if (looksLikeEntities) return dedupeEntities(watchlist);
    return buildProtocolEntities(watchlist);
  }
  if (typeof watchlist !== "object") return [];

  const out = [];
  if (Array.isArray(watchlist.entities)) out.push(...watchlist.entities);

  for (const institution of asArray(watchlist.institutions)) {
    if (!institution || typeof institution !== "object") continue;
    if (isGenericInstitution(institution)) continue;
    const label = cleanText(institution.label || institution.canonical_name || institution.name || "");
    if (!label) continue;
    out.push(
      makeEntity({
        canonical_name: label,
        entity_type: "institution",
        source_origin: "watchlist",
        status: isCoreInstitution(institution) ? "core" : "tracked",
        aliases: asArray(institution.aliases).length ? institution.aliases : [label],
        metadata: {
          watchlist_key: institution.key || null,
          kind: institution.kind || null,
        },
      })
    );
  }

  for (const official of asArray(watchlist.verifiedProtocolOfficials)) {
    if (!official || typeof official !== "object") continue;
    const name = cleanText(official.name || official.isim || "");
    if (!name) continue;
    const title = cleanText(official.title || official.unvan || official.title_role || "");
    out.push(
      makeEntity({
        canonical_name: name,
        entity_type: "person",
        title_role: title || null,
        source_origin: "watchlist",
        status: isCoreProtocolTitle(title) ? "core" : "tracked",
        metadata: {
          category: cleanText(official.category || official.kategori) || null,
          district: cleanText(official.district) || null,
        },
        aliases: [name],
      })
    );
  }

  return dedupeEntities(out);
}

/** unvan/district'ten kurum adını türet; tanınmazsa null. */
export function deriveInstitutionFromTitle(title = "", district = "") {
  const normalizedTitle = normalizeMediaText(title);
  const normalizedDistrict = normalizeMediaText(district);
  if (/buyuksehir\s+belediye\s+baskani/.test(normalizedTitle)) return "Muğla Büyükşehir Belediyesi";
  if (/^vali(?:\s|$)/.test(normalizedTitle) || /\bvali\b/.test(normalizedTitle)) return "Muğla Valiliği";
  if (/rektor/.test(normalizedTitle) && /universite|universitesi/.test(normalizedTitle)) {
    const match = cleanText(title).match(/^(.+?)\s+rekt[öu]r/i);
    if (match) return cleanText(match[1]);
  }
  if (/basmsavc/.test(normalizedTitle)) return "Muğla Cumhuriyet Başsavcılığı";
  if (/barsos\s+baskani/.test(normalizedTitle)) return "Muğla Barosu";
  if (/emniyet\s+muduru/.test(normalizedTitle)) return "Muğla İl Emniyet Müdürlüğü";
  if (/jandarma\s+komutani/.test(normalizedTitle)) return "Muğla İl Jandarma Komutanlığı";
  if (/afad\s+il\s+muduru/.test(normalizedTitle)) return "AFAD İl Müdürlüğü";
  if (/belediye\s+baskani/.test(normalizedTitle)) {
    if (normalizedDistrict && !/^(?:mugla|il\s+geneli)$/.test(normalizedDistrict)) {
      return `${cleanText(district)} Belediyesi`;
    }
    return "Muğla Büyükşehir Belediyesi";
  }
  if (/kaymakami/.test(normalizedTitle)) {
    if (normalizedDistrict && !/^(?:mugla|il\s+geneli)$/.test(normalizedDistrict)) {
      return `${cleanText(district)} Kaymakamlığı`;
    }
    return null;
  }
  return null;
}

/** Canlı protocol_members satırlarından 1.-hop kişiler + türetilmiş kurumlar. */
export function buildProtocolEntities(rows) {
  const entities = [];
  for (const row of asArray(rows)) {
    if (!row || typeof row !== "object") continue;
    const name = cleanText(row.isim ?? row.name ?? row.canonical_name ?? "");
    const title = cleanText(row.unvan ?? row.title ?? row.title_role ?? "");
    if (!name || !title) continue;
    const district = cleanText(row.district ?? row.ilce ?? "");
    const observedAt =
      cleanText(row.updated_at) || cleanText(row.first_seen_at) || new Date().toISOString();

    const person = makeEntity({
      canonical_name: name,
      entity_type: "person",
      title_role: title,
      source_origin: "protocol_sync",
      status: isCoreProtocolTitle(title) ? "core" : "tracked",
      first_seen_at: observedAt,
      last_seen_at: observedAt,
      metadata: {
        source_table: "protocol_members",
        protocol_id: row.id ? String(row.id) : null,
        kategori: cleanText(row.kategori) || null,
        district: district || null,
        role_title: title,
      },
      aliases: [name],
    });
    if (person) entities.push(person);

    const institutionName = deriveInstitutionFromTitle(title, district);
    if (!institutionName) continue;
    const institution = makeEntity({
      canonical_name: institutionName,
      entity_type: "institution",
      source_origin: "protocol_sync",
      status: isCoreInstitutionName(institutionName) ? "core" : "tracked",
      first_seen_at: observedAt,
      last_seen_at: observedAt,
      metadata: {
        source_table: "protocol_members",
        derived_from: name,
        role_title: title,
        district: district || null,
      },
      aliases: [institutionName],
    });
    if (institution) entities.push(institution);
  }
  return dedupeEntities(entities);
}

/**
 * Canlı `protocol_members` tablosunu okur. `supabase.select()` (agent REST
 * client) veya `supabase.from().select()` (PostgREST/promise builder) kabul edilir.
 * Boş/hata/erişilemezse fallback watchlist'e güzergâhî düşer.
 */
export async function hydrateProtocolWatchlist(supabase, fallbackWatchlist) {
  const fallback = normalizeWatchlist(fallbackWatchlist);
  if (!supabase || typeof supabase !== "object") {
    return {
      entities: fallback,
      source: "watchlist",
      fallbackUsed: true,
      rowCount: 0,
      error: new Error("Supabase client is unavailable"),
    };
  }

  try {
    const result = await readProtocolMembers(supabase);
    const rows = extractRows(result);
    if (!rows || rows.length === 0) {
      const reason =
        result && result.error
          ? String(result.error.message || result.error)
          : "protocol_members returned no rows";
      return {
        entities: fallback,
        source: "watchlist",
        fallbackUsed: true,
        rowCount: 0,
        error: new Error(reason),
      };
    }
    const entities = buildProtocolEntities(rows);
    if (entities.length === 0) {
      return {
        entities: fallback,
        source: "watchlist",
        fallbackUsed: true,
        rowCount: rows.length,
        error: new Error("protocol_members yielded no usable entities"),
      };
    }
    return {
      entities,
      source: "protocol_sync",
      fallbackUsed: false,
      rowCount: rows.length,
      error: null,
    };
  } catch (err) {
    return {
      entities: fallback,
      source: "watchlist",
      fallbackUsed: true,
      rowCount: 0,
      error: err,
    };
  }
}

async function readProtocolMembers(supabase) {
  const query = "select=id,isim,unvan,kategori,district,updated_at";
  if (typeof supabase.select === "function") return supabase.select("protocol_members", query);
  if (typeof supabase.from === "function") {
    const builder = supabase.from("protocol_members").select(query);
    return builder && typeof builder.then === "function" ? builder : Promise.resolve(builder);
  }
  if (typeof supabase.table === "function") {
    const builder = supabase.table("protocol_members").select(query);
    return builder && typeof builder.then === "function" ? builder : Promise.resolve(builder);
  }
  throw new Error("Unsupported Supabase client: expected select() or from().select()");
}

function extractRows(result) {
  if (!result) return null;
  if (Array.isArray(result.data)) return result.data;
  if (Array.isArray(result)) return result;
  if (result.data && typeof result.data === "object" && Array.isArray(result.data.data)) {
    return result.data.data;
  }
  return null;
}

// ───────────────────────────────────────────────────────────────────────────
// Metin / ad çıkarımı
// ───────────────────────────────────────────────────────────────────────────

function buildGraphText(item = {}) {
  return cleanMediaText(
    [
      item.title,
      item.headline,
      item.summary_title,
      item.summary,
      item.description,
      item.body,
      item.content,
      item.contentSnippet,
      item.text,
    ]
      .filter((part) => typeof part === "string" && part.trim())
      .map((part) => stripRepeatedTitleHalf(part))
      .join(" ")
  ).slice(0, 6000);
}

/** Grafiğe asla girmeyecek kayıtlar: tabKey/scanner/JSON snapshot + güncellemeden öteki filtreler. */
export function isGraphNoiseItem(raw = {}) {
  if (!raw || typeof raw !== "object") return true;
  if (raw.tabKey != null) return true;
  if (raw.raw_metadata && typeof raw.raw_metadata === "object") {
    if (raw.raw_metadata.tabKey != null || raw.raw_metadata.tab_key != null) return true;
  }
  const title = cleanText(
    raw.title || raw.headline || raw.summary_title || raw.content || raw.description || raw.body
  );
  const body = cleanText(
    raw.summary || raw.description || raw.body || raw.content || raw.contentSnippet || raw.text
  );
  const source = cleanText(raw.source || raw.sourceName || raw.author || raw.platform);
  const haystack = `${title}\n${body}\n${source}`;

  if (/^\s*[\[{]/.test(title) || /^\s*[\[{]/.test(body)) return true;
  if (/"tabKey"\s*:/i.test(haystack)) return true;
  if (/spike\s*scanner/i.test(haystack)) return true;
  if (isNonGeographicDeepLevelNoise(haystack)) return true;
  if (isUnrelatedMemeOrTechNoise(haystack)) return true;
  if (isQuakeText(haystack) && isForeignOrOutOfRangeQuake(haystack)) return true;
  return false;
}

function cleanOrganizationName(raw) {
  let value = cleanText(raw).replace(/[.,;:]+$/, "").trim();
  if (!value) return "";
  // Türetilmiş ekleme hallerini ("...Belediyesi'ne", "...Limanı'nda") temizle.
  value = value.replace(/['’]?(?:nda|nde|dan|den|tan|ten|tar|ter|tin|tın|tün|nin|nun|na|ni|nı|nü)$/i, "").trim();
  // Başta yapışan haber kaynağı / ajans öneklerini soy ("Anka Haber Menteşe Belediyesi" → "Menteşe Belediyesi").
  value = value.replace(LEADING_MEDIA_PREFIX_REGEX, "").trim();
  // Başta yer eden edilgen/özet kalıplarını at; isim kısmını koru.
  value = value.replace(/^(?:yeni|mevcut|son|canlı|bayi|ilir|ilir\s+)?\s+/i, "").trim();
  if (value.length < 4) return "";
  if (BRAND_TOKENS.test(value)) return "";
  return value;
}

function inferEntityType(raw) {
  const rawText = cleanText(raw);
  const normalized = normalizeMediaText(raw);
  if (!normalized) return null;
  if (/\bplatformu\b/i.test(normalized)) return "platform";
  // Şube/şirket kalıpları noktalı olduğu için normalized metin yerine
  // orijinal metinde aranır ("Ltd. Şti." → "ltd sti" olur).
  if (/(?:Ltd\.?|Şti\.?|A\.?Ş\.?|Şirketi|Fabrikası)/i.test(rawText)) return "company";
  if (
    /\b(?:birligi|dernegi|odasi|cemiyeti|federasyonu|kongresi|kooperatifi)\b/.test(normalized)
  ) {
    return "association";
  }
  if (/\b(?:limani|tesisi|hastanesi|isletmesi|kubbe)\b/.test(normalized)) return "project";
  if (
    /\b(?:belediyesi|mudurlugu|kaymakamligi|valiligi|mahkemesi|universitesi|enstitusu|idaresi)\b/.test(
      normalized
    )
  ) {
    return "institution";
  }
  return null;
}

function isPlausiblePersonName(raw) {
  const value = cleanText(raw);
  if (value.length < 5) return false;
  const tokens = value.split(/\s+/).filter(Boolean);
  if (tokens.length < 2 || tokens.length > 3) return false;
  for (const token of tokens) {
    const normalized = normalizeMediaText(token);
    if (!/^[a-zçğıöşü]{2,}$/i.test(normalized)) return false;
    if (GENERIC_ROLE_TOKENS.has(normalized)) return false;
    if (GEO_PLACE_TOKENS.has(normalized)) return false;
    if (MEDIA_OR_HEADLINE_NOISE_TOKENS.has(normalized)) return false;
  }
  // Bütün ad bir yer/ad kökü olmasın.
  if (extractDistricts(value).length > 0 && tokens.length === 2) return false;
  if (BRAND_TOKENS.test(value)) return false;
  return true;
}

function hasRelationCue(text) {
  return RELATION_CUE_REGEX.test(normalizeMediaText(text));
}

function indexOverlaps(orgRanges, index, length) {
  return orgRanges.some(([start, end]) => index >= start && index < end);
}

function extractOrganizations(text) {
  const matches = [];
  for (const match of text.matchAll(ORG_PATTERN)) {
    const index = match.index ?? 0;
    const raw = cleanOrganizationName(match[1]);
    if (!raw) continue;
    const entityType = inferEntityType(raw);
    if (!entityType) continue;
    matches.push({
      canonical_name: raw,
      entity_type: entityType,
      title_role: null,
      aliases: [raw],
      matched_by: "org_suffix",
      index,
      length: match[0].length,
    });
  }
  // Her eşleşmenin kapsamını (index/length) koru: aynı kurum metinde birden
  // fazla geçiyorsa kişi çıkarımı tüm görünümlerin örtüştüğü alanları yok saymalı.
  return matches;
}

function extractPersons(text, orgRanges = [], aliasIndex = null) {
  const candidates = [];
  const pushCandidate = (raw, index, length) => {
    const cleaned = cleanText(raw).replace(/^(?:Dr|Prof|Av|Kur)\.?\s+/i, "");
    if (!isPlausiblePersonName(cleaned)) return;
    candidates.push({
      canonical_name: cleaned,
      entity_type: "person",
      title_role: null,
      aliases: [cleaned],
      matched_by: "proper_noun",
      index,
      length,
    });
  };

  for (const match of text.matchAll(PERSON_PATTERN_2)) {
    pushCandidate(match[0], match.index ?? 0, match[0].length);
  }
  for (const match of text.matchAll(PERSON_PATTERN_3)) {
    pushCandidate(match[0], match.index ?? 0, match[0].length);
  }

  // Çakışan adları çöz: bilinen 1.-hop alias'ı önce, sonra en uzun ve
  // soldan eşleşmeyi koru. Böylece "Ahmet Aras Süleyman Soydemir" iki ayrı
  // kişi olarak çözülürken gerçek 3 tokenlı adlar ("Mehmet Ali Erdoğan")
  // bileşik olarak kalır.
  const ranked = candidates
    .map((candidate) => ({
      ...candidate,
      known: Boolean(aliasIndex?.get(normalizeMediaText(candidate.canonical_name))),
    }))
    .sort(
      (a, b) =>
        Number(b.known) - Number(a.known) ||
        b.canonical_name.split(/\s+/).length - a.canonical_name.split(/\s+/).length ||
        a.index - b.index
    );

  const chosen = [];
  for (const candidate of ranked) {
    const overlapsChosen = chosen.some(
      (existing) =>
        candidate.index < existing.index + existing.length &&
        existing.index < candidate.index + candidate.length
    );
    if (overlapsChosen) continue;
    if (indexOverlaps(orgRanges, candidate.index, candidate.length)) continue;
    chosen.push(candidate);
  }

  return dedupeCandidates(chosen);
}

function dedupeCandidates(candidates) {
  const map = new Map();
  for (const candidate of candidates) {
    const key = `${candidate.entity_type}:${slugifyTurkish(candidate.canonical_name)}`;
    const existing = map.get(key);
    if (!existing) {
      map.set(key, candidate);
      continue;
    }
    if (!existing.title_role && candidate.title_role) existing.title_role = candidate.title_role;
    if (!existing.aliases) existing.aliases = [];
    for (const alias of candidate.aliases || []) {
      if (!existing.aliases.includes(alias)) existing.aliases.push(alias);
    }
  }
  return [...map.values()];
}

function extractCandidates(text, aliasIndex = null) {
  const organizations = extractOrganizations(text);
  const orgRanges = organizations.map((candidate) => [
    candidate.index,
    candidate.index + candidate.length,
  ]);
  const uniqueOrganizations = dedupeCandidates(organizations);
  const persons = extractPersons(text, orgRanges, aliasIndex);
  const candidates = [...uniqueOrganizations, ...persons];

  const filtered = candidates.filter((candidate) => {
    if (BRAND_TOKENS.test(candidate.canonical_name)) return false;
    if (isNonGeographicDeepLevelNoise(candidate.canonical_name)) return false;
    if (isUnrelatedMemeOrTechNoise(candidate.canonical_name)) return false;
    if (isQuakeText(candidate.canonical_name) && isForeignOrOutOfRangeQuake(candidate.canonical_name)) {
      return false;
    }
    if (candidate.entity_type === "person" && !hasRelationCue(text)) return false;
    // Her kurum adı bir yer adıyla bile olsa (Datça Yat Limanı) geçerli; ancak
    // yalnızca bir yer adı olan kişisel adlar elenir.
    if (candidate.entity_type === "person" && extractDistricts(candidate.canonical_name).length > 0) {
      return false;
    }
    return true;
  });

  // 1.-hop'larla aynı/anlamlı adlar zaten entity index'te; burada sadece
  // adları döndür, eşleşme ensureEntity adına yapılır.
  return filtered.slice(0, 8);
}

function aliasRegex(alias) {
  const normalized = normalizeMediaText(alias);
  if (!normalized) return null;
  return new RegExp(`(^|\\s)${escapeRegExp(normalized)}(\\s|$)`, "i");
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildAliasIndex(entities) {
  const index = new Map();
  for (const entity of entities) {
    for (const alias of entity.aliases || [entity.canonical_name]) {
      const normalized = normalizeMediaText(alias);
      if (normalized) index.set(normalized, entity);
    }
  }
  return index;
}

function findEntitiesInText(text, aliasIndex) {
  const normalizedText = normalizeMediaText(text);
  const found = new Map();
  for (const [alias, entity] of aliasIndex.entries()) {
    if (!alias) continue;
    // Kaba ön filtre: regex'leri yalnızca gerçekten içeren metinlerde çalıştır.
    if (!normalizedText.includes(alias)) continue;
    const matcher = aliasRegex(alias);
    if (matcher && matcher.test(normalizedText)) found.set(entity.slug, entity);
  }
  return [...found.values()];
}

function ensureEntity(candidate, entityMap, aliasIndex, observedAt) {
  const key = `${candidate.entity_type}:${slugifyTurkish(candidate.canonical_name)}`;
  const existing = entityMap.get(key);
  if (existing) return existing;
  const aliasMatch = aliasIndex.get(normalizeMediaText(candidate.canonical_name));
  if (aliasMatch) return aliasMatch;

  const entity = makeEntity({
    canonical_name: candidate.canonical_name,
    entity_type: candidate.entity_type,
    title_role: candidate.title_role || null,
    source_origin: "discovered",
    status: "pending_review",
    first_seen_at: observedAt,
    last_seen_at: observedAt,
    metadata: {
      discovery: "co_mention",
      matched_by: candidate.matched_by || null,
    },
    aliases: candidate.aliases || [candidate.canonical_name],
  });
  if (!entity) return null;
  entityMap.set(entity.slug, entity);
  for (const alias of entity.aliases || []) {
    const normalized = normalizeMediaText(alias);
    if (normalized) aliasIndex.set(normalized, entity);
  }
  return entity;
}

export function classifyRelation(text) {
  const normalized = normalizeMediaText(text);
  if (/(dava|tahkik|ispat|yargi|hukuk|sorusturma|ceza)/i.test(normalized)) return "lawsuit";
  if (/(ihale|teklif|satin\s+alimi|ekip\s+calisma|ilp|kenn|alimi|personel\s+alimi|is\s+alimi)/i.test(normalized)) {
    return "procurement";
  }
  if (/(atandi|atadi|atama|atanacak|goreve|gorevi|secildi|arayisa\s+cagrildi)/i.test(normalized)) {
    return "appointment";
  }
  if (/(toplanti|toplantiya|encumen|meclis|gorusme)/i.test(normalized)) return "meeting";
  if (/(elestiri|itinbali|shikayet|sikayet|yetersiz|ihmal|tepki|gecikme|skandal)/i.test(normalized)) {
    return "criticism";
  }
  if (/(is\s+birligi|mutabakat|anlasma)/i.test(normalized)) return "collaboration";
  if (/(acikladi|aciklama|ifade|bildirdi|duyurdu|konustu)/i.test(normalized)) return "statement";
  return "mention";
}

export function detectTone(text, sentiment) {
  const normalized = normalizeMediaText(text);
  if (COMPLAINT_TONE_REGEX.test(normalized)) return "Eleştiri / Şikâyet";
  const sentimentValue = cleanText(sentiment).toLocaleLowerCase("tr-TR");
  if (sentimentValue === "negative") return "Eleştiri / Şikâyet";
  if (POSITIVE_TONE_REGEX.test(normalized)) return "Olumlu";
  return "Bilgi";
}

function detectRelationTopic(text) {
  const normalized = normalizeMediaText(text);
  if (/(dava|tahkik|ispat|yargi|hukuk|sorusturma|ceza)/i.test(normalized)) return "dava";
  if (/(ihale|teklif|satin\s+alimi|ekip\s+calisma|ilp|kenn)/i.test(normalized)) return "ihale";
  if (/(atandi|atadi|atama|atanacak|goreve|gorevi)/i.test(normalized)) return "atama";
  if (/(toplanti|toplantiya|encumen|meclis|gorusme)/i.test(normalized)) return "toplanti";
  if (/(personel|daimi|kadro|alimi|is\s+alimi)/i.test(normalized)) return "personel";
  if (/(yangin|deprem|sel|heyelan)/i.test(normalized)) return "acil";
  return null;
}

// ───────────────────────────────────────────────────────────────────────────
// Graph construction
// ───────────────────────────────────────────────────────────────────────────

export function extractEntitiesAndRelations(sanitizedItems, watchlist) {
  const rawItems = asArray(sanitizedItems);
  const clean = sanitizeMediaItems(rawItems).filter((raw) => !isGraphNoiseItem(raw));
  const baseEntities = normalizeWatchlist(watchlist);
  const entityMap = new Map();
  const aliasIndex = buildAliasIndex(baseEntities);
  for (const entity of baseEntities) entityMap.set(entity.slug, entity);

  const relations = [];
  const relationKeys = new Set();
  const evidenceUrlsByEntity = new Map();
  let dirtyDropped = rawItems.length - clean.length;
  let itemsWithRelations = 0;

  for (const raw of clean) {
    const text = buildGraphText(raw);
    if (!text) continue;
    const evidenceUrl = (() => {
      const candidate = raw.url || raw.source_url || raw.link || "";
      if (typeof candidate !== "string") return null;
      try {
        const parsed = new URL(candidate);
        if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
        return parsed.toString();
      } catch {
        return null;
      }
    })();
    if (!evidenceUrl) continue; // kanıt URL'si zorunlu

    const observedAt =
      cleanText(raw.published_at || raw.publishedAt || raw.collected_at || raw.analyzed_at) ||
      new Date().toISOString();
    const evidenceTitle = trimTo(
      raw.title || raw.headline || raw.summary_title || raw.summary || raw.content || text,
      400
    );
    const evidenceSource =
      cleanText(raw.source || raw.sourceName || raw.author || raw.platform) || "unknown";

    const baseMentions = findEntitiesInText(text, aliasIndex);
    if (baseMentions.length === 0) continue;

    const candidates = extractCandidates(text, aliasIndex);
    if (candidates.length === 0) continue;

    const relationType = classifyRelation(text);
    const tone = detectTone(text, raw.sentiment);
    const topic = detectRelationTopic(text);
    itemsWithRelations += 1;

    let pairCount = 0;
    for (const base of baseMentions.slice(0, 4)) {
      for (const candidate of candidates.slice(0, 8)) {
        if (pairCount >= 12) break;
        if (!candidate) continue;
        // Aynı varlığın kendisiyle self-edge üretme.
        const selfSlug = `${candidate.entity_type}:${slugifyTurkish(candidate.canonical_name)}`;
        if (selfSlug === base.slug) continue;

        const target = ensureEntity(
          candidate,
          entityMap,
          aliasIndex,
          observedAt
        );
        if (!target) continue;
        const relationKey = `${base.id}|${target.id}|${relationType}|${evidenceUrl}`;
        if (relationKeys.has(relationKey)) continue;
        relationKeys.add(relationKey);
        if (!evidenceUrlsByEntity.has(target.slug)) evidenceUrlsByEntity.set(target.slug, new Set());
        evidenceUrlsByEntity.get(target.slug).add(evidenceUrl);

        relations.push({
          id: deterministicUuid(
            UUID_NAMESPACE_RELATION,
            `${base.id}|${target.id}|${relationType}|${evidenceUrl}`
          ),
          source_entity_id: base.id,
          target_entity_id: target.id,
          relation_type: relationType,
          tone,
          topic,
          evidence_title: evidenceTitle,
          evidence_url: evidenceUrl,
          evidence_source: evidenceSource,
          observed_at: observedAt,
        });
        pairCount += 1;
      }
      if (pairCount >= 12) break;
    }
  }

  const entities = [...entityMap.values()].map((entity) => {
    const urls = evidenceUrlsByEntity.get(entity.slug);
    const distinct = urls ? urls.size : entity.distinct_source_count;
    const isDiscovered = entity.source_origin === "discovered";
    const eligible = isDiscovered ? distinct >= 2 : true;
    return {
      ...entity,
      distinct_source_count: isDiscovered ? distinct : entity.distinct_source_count,
      eligibleForAutoTrack: eligible,
      metadata: {
        ...entity.metadata,
        eligibleForAutoTrack: eligible,
        ...(isDiscovered ? { distinct_source_count: distinct } : {}),
      },
    };
  });

  const discoveredEntities = entities.filter((entity) => entity.source_origin === "discovered");
  return {
    entities,
    discoveredEntities,
    relations,
    stats: {
      inputItems: rawItems.length,
      sanitizedItems: clean.length,
      dirtyDropped,
      itemsWithRelations,
      entities: entities.length,
      discoveredEntities: discoveredEntities.length,
      relations: relations.length,
      eligibleForAutoTrack: entities.filter((entity) => entity.eligibleForAutoTrack).length,
    },
  };
}

/** Geliştirici/QA için kısa alias: ham kalemlerden grafiği kurar. */
export function buildCivicEntityGraph(items, watchlist) {
  return extractEntitiesAndRelations(items, watchlist);
}

// ───────────────────────────────────────────────────────────────────────────
// Supabase senkronizasyonu (non-fatal)
// ───────────────────────────────────────────────────────────────────────────

function assertNoSupabaseError(result, table) {
  if (result && typeof result === "object" && result.error) {
    const error = new Error(
      String(result.error.message || result.error.details || result.error)
    );
    error.status = result.error.status;
    error.table = table;
    throw error;
  }
}

function toEntityRow(entity) {
  return {
    id: entity.id,
    canonical_name: entity.canonical_name,
    slug: entity.slug,
    entity_type: entity.entity_type,
    title_role: entity.title_role,
    source_origin: entity.source_origin,
    status: entity.status,
    distinct_source_count: entity.distinct_source_count,
    first_seen_at: entity.first_seen_at,
    last_seen_at: entity.last_seen_at,
    metadata: {
      ...(entity.metadata && typeof entity.metadata === "object" ? entity.metadata : {}),
      aliases: entity.aliases || [],
      eligible_for_auto_track: entity.eligibleForAutoTrack,
    },
  };
}

function toRelationRow(relation) {
  return {
    id: relation.id,
    source_entity_id: relation.source_entity_id,
    target_entity_id: relation.target_entity_id,
    relation_type: relation.relation_type,
    tone: relation.tone,
    topic: relation.topic,
    evidence_title: relation.evidence_title,
    evidence_url: relation.evidence_url,
    evidence_source: relation.evidence_source,
    observed_at: relation.observed_at,
  };
}

/**
 * Entity'leri önce, relation'ları sonra upsert eder.
 * Tablo henüz yoksa/erişilemezse `fatal:false` ve açıklayıcı warning döner;
 * çağırıcı bunu loglayıp normal PR #107 bültenine devam edebilir.
 */
export async function syncCivicEntityGraph(supabase, graph, options = {}) {
  const entities = asArray(graph?.entities);
  const relations = asArray(graph?.relations);
  if (options?.dryRun) {
    return {
      ok: true,
      fatal: false,
      skipped: true,
      dryRun: true,
      entityCount: entities.length,
      relationCount: relations.length,
      warning: "Dry-run: civic graph yazımı atlandı.",
    };
  }
  if (!supabase || typeof supabase !== "object") {
    return {
      ok: false,
      fatal: false,
      skipped: true,
      entityCount: entities.length,
      relationCount: relations.length,
      warning: "Supabase client unavailable; civic graph sync skipped.",
    };
  }
  if (entities.length === 0 && relations.length === 0) {
    return {
      ok: true,
      skipped: true,
      entityCount: 0,
      relationCount: 0,
      warning: null,
    };
  }

  try {
    if (entities.length > 0) {
      const result = await supabase.upsert("civic_entities", entities.map(toEntityRow), {
        onConflict: "slug",
      });
      assertNoSupabaseError(result, "civic_entities");
    }
    if (relations.length > 0) {
      const result = await supabase.upsert(
        "civic_entity_relations",
        relations.map(toRelationRow),
        {
          onConflict:
            "source_entity_id,target_entity_id,relation_type,evidence_url",
        }
      );
      assertNoSupabaseError(result, "civic_entity_relations");
    }
    return {
      ok: true,
      fatal: false,
      skipped: false,
      entityCount: entities.length,
      relationCount: relations.length,
      warning: null,
    };
  } catch (err) {
    const message = err?.message || String(err);
    const missingTable = /does not exist|undefined_table|42P01|could not find|schema .* cache/i.test(
      message
    );
    return {
      ok: false,
      fatal: false,
      skipped: false,
      missingTable,
      entityCount: entities.length,
      relationCount: relations.length,
      warning: missingTable
        ? `Civic entity graph tabloları henüz mevcut değil (${message}); normal bülten devam ediyor.`
        : `Civic entity graph senkronizasyonu başarısız (${message}); normal bülten devam ediyor.`,
    };
  }
}

/**
 * Pipeline için tek nokta: hydration → extraction → sync.
 * Hiçbir koşulda throw etmez; tablolar yoksa normal bülten devam eder.
 */
export async function runCivicEntityGraphSync(
  supabase,
  items,
  watchlist,
  options = {}
) {
  try {
    const hydrated = await hydrateProtocolWatchlist(supabase, watchlist);
    const graph = extractEntitiesAndRelations(items, hydrated.entities);
    const sync = await syncCivicEntityGraph(supabase, graph, options);
    const dryRunSkipped = Boolean(options.dryRun && sync.skipped);
    return {
      ok: sync.ok,
      fatal: false,
      source: hydrated.source,
      fallbackUsed: hydrated.fallbackUsed,
      hydrationError: hydrated.error
        ? String(hydrated.error.message || hydrated.error)
        : null,
      entityCount: graph.entities.length,
      discoveredEntityCount: graph.discoveredEntities.length,
      relationCount: graph.relations.length,
      eligibleForAutoTrack: graph.stats.eligibleForAutoTrack,
      sync,
      warning:
        dryRunSkipped
          ? hydrated.fallbackUsed
            ? "Protokol tablosu boş/eriilemez; statik watchlist fallback kullanıldı."
            : null
          : sync.warning ||
            (hydrated.fallbackUsed
              ? "Protokol tablosu boş/eriilemez; statik watchlist fallback kullanıldı."
              : null),
      graph,
    };
  } catch (err) {
    return {
      ok: false,
      fatal: false,
      source: "watchlist",
      fallbackUsed: true,
      hydrationError: null,
      entityCount: 0,
      discoveredEntityCount: 0,
      relationCount: 0,
      eligibleForAutoTrack: 0,
      sync: null,
      warning: `Civic entity graph adımı takıldı; normal bülten devam ediyor: ${err?.message || String(err)}`,
      graph: null,
    };
  }
}