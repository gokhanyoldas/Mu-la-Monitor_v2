/**
 * Muğla Monitör v2 — Otonom Ajan: Yapılandırma, Sabitler ve Ortam Yardımcıları
 *
 * Bu modül, run-autonomous-agent.mjs'deki sabitleri, ortam değişkeni çözümleyicilerini
 * ve pure yardımcı işlevleri içerir. Diğer agent modüllerine (collect, dedupe, format,
 * dispatch, main) ortak referans noktasıdır.
 */

import { createHash } from "node:crypto";
import pLimit from "p-limit";

// ──────────────────────────────────────────────────────────────────────────────
// Eşzamansız iş sınırlayıcısı (free-tier API koruması)
// ──────────────────────────────────────────────────────────────────────────────

export const pLimitDefault = pLimit(3); // Genel RSS/ilçe/alert toplu işlemleri
export const pLimitStrict = pLimit(2);  // Gemini/SMS çağrıları (daha sıkı hız sınırı)

// ──────────────────────────────────────────────────────────────────────────────
// Agent sabitleri
// ──────────────────────────────────────────────────────────────────────────────

export const AGENT_MODEL = "gemini-3.5-flash-lite";
export const AGENT_SOURCE = "autonomous-intel-agent";
export const MONTHLY_FREE_GROUNDING_QUOTA = 1500;

// Gemini free-tier HTTP 429 model fallback chain.
// Ücretsiz kota (RESOURCE_EXHAUSTED) tükendiğinde bu listedeki sıradaki modele geçilir.
// `GEMINI_MODEL_FALLBACK_CHAIN` ortam değişkeni ile virgülle ayrılmış özel liste
// tanımlanabilir (örn. "gemini-3.5-flash-lite,gemini-3.1-flash-lite,gemini-3.8-flash").
export const GEMINI_MODEL_FALLBACK_CHAIN = [
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-3.8-flash",
  "gemini-4-hydrogen",
];

// Günün Özeti'nin kullandığı görünür uyarı sınırı: bültenin `Güncel Uyarılar (6)` bölümüyle
// birebir hizalıdır; özet asla daha fazla uyarı sayıp listeden fazla gösteremez.
export const SUMMARY_VISIBLE_ALERT_LIMIT = 6;

// İlçeye çözülemeyen (il düzeyi) uyarıların kapsam yedeği: bölgesel grupların dışındaki genel
// Muğla uyarıları da özetten dışlanmaz.
export const DEFAULT_PROVINCE_FALLBACK_NAME = "Muğla";

// monitor_data `varchar(20)` sütunları için kısa sabit kaynak kodu (<= 20 karakter)
export const MONITOR_DATA_SOURCE = "otonom-ajan";
export const DEFAULT_PROVINCIAL_DISTRICT_NAME = "Menteşe";
export const MUTTAS_TRANSIT_CACHE_TYPE = "muttas_transit_overrides";

// Sessiz model arızasını önleme: yanlış GEMINI_MODEL (ör. uydurma "gemini-4-hydrogen")
// 400/404 üretir ve grounding boş döner. Bu yardımcılar model kaynaklı hataları açıkça raporlar.
export const MODEL_ERROR_STATUS = new Set([400, 404, 429]);

// Geçerli kategori, duygu ve ciddiyet değerleri
export const VALID_CATEGORIES = new Set([
  "altyapi",
  "ulasim",
  "cevre",
  "turizm",
  "ekonomi",
  "guvenlik",
  "saglik",
  "belediye",
  "genel",
]);
export const VALID_SENTIMENTS = new Set(["positive", "negative", "neutral"]);
export const VALID_SEVERITIES = new Set(["low", "medium", "high", "critical"]);

// ──────────────────────────────────────────────────────────────────────────────
// Baraj kapasiteleri (8 gerçek Muğla barajı — Wikipedia doğrulamalı)
// ──────────────────────────────────────────────────────────────────────────────

export const MUGLA_DAM_CAPACITIES = [
  { id: "mumcular", name: "Mumcular Barajı", capacity_hm3: 18.6, district: "Bodrum", aliases: ["mumcular"] },
  { id: "geyik", name: "Geyik Barajı", capacity_hm3: 40.8, district: "Milas", aliases: ["geyik"] },
  { id: "akgedik", name: "Akgedik Barajı", capacity_hm3: 26.3, district: "Milas", aliases: ["akgedik"] },
  { id: "marmaris", name: "Marmaris (Atatürk) Barajı", capacity_hm3: 30.0, district: "Marmaris", aliases: ["marmaris baraj", "atatürk baraj"] },
  { id: "akkopru", name: "Akköprü Barajı ve HES", capacity_hm3: 384.5, district: "Dalaman", aliases: ["akköprü"] },
  { id: "bayir", name: "Bayır Barajı", capacity_hm3: 7.1, district: "Menteşe", aliases: ["bayır"] },
  { id: "esen1", name: "Eşen 1 Barajı ve HES", capacity_hm3: 22.9, district: "Seydikemer", aliases: ["eşen 1", "eşen-1"] },
  { id: "esen2", name: "Eşen 2 Barajı ve HES", capacity_hm3: 6.4, district: "Seydikemer", aliases: ["eşen 2", "eşen-2"] },
];

// ──────────────────────────────────────────────────────────────────────────────
// İlçe grupları (6 saatlik 4 tur, günde 4 çağrı = ayda 120 çağrı)
// ──────────────────────────────────────────────────────────────────────────────

export const DISTRICT_GROUPS = [
  {
    id: "A",
    name: "Kuzey ve Batı Yarımada",
    utcHourSlot: 0,
    districts: ["Bodrum", "Milas", "Yatağan", "Kavaklıdere"],
  },
  {
    id: "B",
    name: "Güneybatı Körfez",
    utcHourSlot: 6,
    districts: ["Marmaris", "Datça", "Ula"],
  },
  {
    id: "C",
    name: "Doğu Muğla ve Turizm Koridoru",
    utcHourSlot: 12,
    districts: ["Fethiye", "Seydikemer", "Dalaman"],
  },
  {
    id: "D",
    name: "Merkez ve İç Bölge",
    utcHourSlot: 18,
    districts: ["Menteşe", "Ortaca", "Köyceğiz"],
  },
];

export const DISTRICT_COORDS = {
  Bodrum: { lat: 37.0344, lon: 27.4305 },
  Milas: { lat: 37.3164, lon: 27.7839 },
  Yatağan: { lat: 37.3396, lon: 28.1369 },
  Kavaklıdere: { lat: 37.4453, lon: 28.3664 },
  Marmaris: { lat: 36.855, lon: 28.2742 },
  Datça: { lat: 36.726, lon: 27.6869 },
  Ula: { lat: 37.1031, lon: 28.4167 },
  Fethiye: { lat: 36.6213, lon: 29.1164 },
  Seydikemer: { lat: 36.649, lon: 29.366 },
  Dalaman: { lat: 36.7667, lon: 28.8028 },
  Menteşe: { lat: 37.2153, lon: 28.3636 },
  Ortaca: { lat: 36.8392, lon: 28.7647 },
  Köyceğiz: { lat: 36.9692, lon: 28.69 },
};

// ──────────────────────────────────────────────────────────────────────────────
// Sektörel konu sorguları ve grup atamaları
// ──────────────────────────────────────────────────────────────────────────────

export function getDynamicQueryYears(now = new Date()) {
  const currentYear = now.getFullYear();
  return { currentYear, nextYear: currentYear + 1 };
}

export function buildSectorTopicQueries(now = new Date()) {
  const { currentYear, nextYear } = getDynamicQueryYears(now);
  return {
    environment_dams: `"Mumcular Barajı" OR "Geyik Barajı" OR "Akgedik Barajı" OR "Atatürk Barajı" Muğla doluluk oranı ${currentYear}`,
    transport_infra:
      '"Muğla" OR "Bodrum" OR "Marmaris" yol çalışması OR isale hattı patladı OR trafik',
    energy_outages:
      '"ADM Elektrik" Muğla planlı kesinti OR arıza OR elektrik kesintisi',
    security_quakes:
      '("AFAD" OR "Kandilli") Muğla deprem OR ("Muğla" OR "Bodrum" OR "Marmaris" OR "Fethiye" asayiş OR "trafik kazası" OR "Sahil Güvenlik" OR yangın)',
    tourism_occupancy: `"Muğla" OR "Bodrum" OR "Marmaris" OR "Fethiye" otel doluluk oranı OR turist sayısı OR Dalaman Havalimanı yolcu ${currentYear}`,
    economy_budget: `"Muğla Büyükşehir Belediyesi" OR "MUSKİ" OR "Bodrum Belediyesi" OR "Marmaris Belediyesi" bütçe milyar TL OR ihale ${currentYear} OR ${nextYear}`,
    protocol_activity: `("Muğla Valisi" OR "Seddar Yavuz" OR "Muğla Büyükşehir Belediye Başkanı" OR "Ahmet Aras" OR "Muğla Kaymakam" OR "Muğla Başsavcı") ziyaret OR açıklama OR atama OR kararname ${currentYear} OR ${nextYear} son 24 saat`,
  };
}

export const SECTOR_TOPIC_QUERIES = buildSectorTopicQueries();

// 6 saatlik 4 turda (günde 4 çağrı = ayda 120 çağrı = %8 kota) 7 sektörün tamamını kapsayan rotasyon
export const GROUP_TOPIC_ASSIGNMENTS = {
  A: ["environment_dams", "transport_infra"],
  B: ["energy_outages", "tourism_occupancy"],
  C: ["security_quakes", "economy_budget"],
  D: ["protocol_activity", "environment_dams"],
};

export function selectTopicsForGroup(groupOrId) {
  const id =
    typeof groupOrId === "string"
      ? groupOrId.trim().toUpperCase()
      : String(groupOrId?.id || "A").trim().toUpperCase();
  return GROUP_TOPIC_ASSIGNMENTS[id] || GROUP_TOPIC_ASSIGNMENTS.A;
}

/**
 * 6 saatlik zaman dilimine veya manuel grup koduna (A/B/C/D) göre taranacak ilçe grubunu seçer.
 */
export function selectRegionalGroup(dateOrGroup = new Date()) {
  if (typeof dateOrGroup === "string" && dateOrGroup.trim()) {
    const normalized = dateOrGroup.trim().toUpperCase();
    const matched = DISTRICT_GROUPS.find((g) => g.id === normalized);
    if (matched) return matched;
  }

  const date = dateOrGroup instanceof Date ? dateOrGroup : new Date(dateOrGroup);
  const utcHour = Number.isNaN(date.getTime()) ? 0 : date.getUTCHours();
  const slotIndex = Math.floor(utcHour / 6) % DISTRICT_GROUPS.length;
  return DISTRICT_GROUPS[slotIndex];
}

/**
 * Aylık ücretsiz Search Grounding kotasının yüzde kaçının kullanıldığını hesaplar.
 * Hedef: %15'in altında kalmak (4 çağrı/gün * 30 gün = 120 / 1500 = %8.0).
 */
export function calculateMonthlyQuotaUsage(
  runsPerDay = 4,
  daysPerMonth = 30,
  monthlyFreeQuota = MONTHLY_FREE_GROUNDING_QUOTA
) {
  const monthlyCalls = runsPerDay * daysPerMonth;
  const percentUsed = Number(((monthlyCalls / monthlyFreeQuota) * 100).toFixed(2));
  return {
    runsPerDay,
    monthlyCalls,
    monthlyFreeQuota,
    percentUsed,
    withinBudget: percentUsed <= 15,
  };
}

// ──────────────────────────────────────────────────────────────────────────────
// Doğrulanmış seed verileri (Supabase tablosuna yazılmayan iç referanslar)
// ──────────────────────────────────────────────────────────────────────────────

export const VERIFIED_DISTRICTS_SEED = Object.freeze([
  { id: 1, slug: "mentese", name: "Menteşe", lat: 37.2153, lng: 28.3636 },
  { id: 2, slug: "bodrum", name: "Bodrum", lat: 37.0344, lng: 27.4305 },
  { id: 3, slug: "fethiye", name: "Fethiye", lat: 36.6222, lng: 29.1156 },
  { id: 4, slug: "marmaris", name: "Marmaris", lat: 36.855, lng: 28.2742 },
  { id: 5, slug: "milas", name: "Milas", lat: 37.3164, lng: 27.7839 },
  { id: 6, slug: "dalaman", name: "Dalaman", lat: 36.7658, lng: 28.8028 },
  { id: 7, slug: "ortaca", name: "Ortaca", lat: 36.8392, lng: 28.7647 },
  { id: 8, slug: "koycegiz", name: "Köyceğiz", lat: 36.9689, lng: 28.6939 },
  { id: 9, slug: "datca", name: "Datça", lat: 36.7378, lng: 27.6844 },
  { id: 10, slug: "ula", name: "Ula", lat: 37.1056, lng: 28.4167 },
  { id: 11, slug: "yatagan", name: "Yatağan", lat: 37.3397, lng: 28.1369 },
  { id: 12, slug: "seydikemer", name: "Seydikemer", lat: 36.6458, lng: 29.3611 },
  { id: 13, slug: "kavaklidere", name: "Kavaklıdere", lat: 37.4447, lng: 28.3661 },
]);

export const VERIFIED_DISTRICT_POPULATIONS = Object.freeze({
  mentese: 121831,
  bodrum: 198335,
  fethiye: 177569,
  marmaris: 96589,
  milas: 149691,
  dalaman: 49044,
  ortaca: 54714,
  koycegiz: 40468,
  datca: 25649,
  ula: 27051,
  yatagan: 45172,
  seydikemer: 65912,
  kavaklidere: 10711,
});

export const VERIFIED_PROTOCOL_MEMBERS_SEED = Object.freeze([
  {
    isim: "Seddar YAVUZ",
    unvan: "Muğla Valisi",
    kategori: "Mülki İdare",
    telefon: "0252 214 10 01",
    faks: "0252 214 12 44",
    district: "Menteşe",
  },
  {
    isim: "Ahmet ARAS",
    unvan: "Muğla Büyükşehir Belediye Başkanı",
    kategori: "Yerel Yönetim",
    telefon: "0252 444 48 01",
    faks: "0252 214 14 25",
    district: "Menteşe",
  },
  {
    isim: "Oğuzhan DÖNMEZ",
    unvan: "Muğla Cumhuriyet Başsavcısı",
    kategori: "Yargı",
    telefon: "0252 214 10 38",
    faks: "0252 214 10 39",
    district: "Menteşe",
  },
  {
    isim: "Prof. Dr. Turhan KAÇAR",
    unvan: "Muğla Sıtkı Koçman Üniversitesi Rektörü",
    kategori: "Akademi",
    telefon: "0252 211 10 00",
    faks: "0252 223 92 80",
    district: "Menteşe",
  },
  {
    isim: "Ali CANBOLAT",
    unvan: "Muğla İl Emniyet Müdürü",
    kategori: "Güvenlik",
    telefon: "0252 214 14 20",
    faks: "0252 214 14 24",
    district: "Menteşe",
  },
  {
    isim: "Tuğgeneral Emrullah BÜYÜK",
    unvan: "Muğla İl Jandarma Komutanı",
    kategori: "Güvenlik",
    telefon: "0252 214 12 00",
    faks: "0252 214 12 05",
    district: "Menteşe",
  },
  {
    isim: "Mustafa ÇİT",
    unvan: "Bodrum Kaymakamı",
    kategori: "Mülki İdare",
    telefon: "0252 316 10 01",
    faks: "",
    district: "Bodrum",
  },
  {
    isim: "Tamer MANDALİNCİ",
    unvan: "Bodrum Belediye Başkanı",
    kategori: "Yerel Yönetim",
    telefon: "0252 316 10 09",
    faks: "",
    district: "Bodrum",
  },
  {
    isim: "İsmail AKTAŞ",
    unvan: "Fethiye Kaymakamı",
    kategori: "Mülki İdare",
    telefon: "0252 614 10 01",
    faks: "",
    district: "Fethiye",
  },
  {
    isim: "Alim KARACA",
    unvan: "Fethiye Belediye Başkanı",
    kategori: "Yerel Yönetim",
    telefon: "0252 614 10 20",
    faks: "",
    district: "Fethiye",
  },
  {
    isim: "Nurullah KAYA",
    unvan: "Marmaris Kaymakamı",
    kategori: "Mülki İdare",
    telefon: "0252 412 10 01",
    faks: "",
    district: "Marmaris",
  },
  {
    isim: "Acar ÜNLÜ",
    unvan: "Marmaris Belediye Başkanı",
    kategori: "Yerel Yönetim",
    telefon: "0252 412 10 05",
    faks: "",
    district: "Marmaris",
  },
  {
    isim: "Mehmet ERİŞ",
    unvan: "Menteşe Kaymakamı",
    kategori: "Mülki İdare",
    telefon: "0252 214 10 15",
    faks: "",
    district: "Menteşe",
  },
  {
    isim: "Gonca KÖKSAL",
    unvan: "Menteşe Belediye Başkanı",
    kategori: "Yerel Yönetim",
    telefon: "0252 214 48 80",
    faks: "",
    district: "Menteşe",
  },
  {
    isim: "Mustafa Ünver BÖKE",
    unvan: "Milas Kaymakamı",
    kategori: "Mülki İdare",
    telefon: "0252 512 10 01",
    faks: "",
    district: "Milas",
  },
  {
    isim: "Fevzi TOPUZ",
    unvan: "Milas Belediye Başkanı",
    kategori: "Yerel Yönetim",
    telefon: "0252 512 10 14",
    faks: "",
    district: "Milas",
  },
  {
    isim: "Mesut YAKUTA",
    unvan: "Dalaman Kaymakamı",
    kategori: "Mülki İdare",
    telefon: "0252 692 10 01",
    faks: "",
    district: "Dalaman",
  },
  {
    isim: "Sezer DURMUŞ",
    unvan: "Dalaman Belediye Başkanı",
    kategori: "Yerel Yönetim",
    telefon: "0252 692 20 20",
    faks: "",
    district: "Dalaman",
  },
]);

export const OFFICIAL_MUGLA_DAMS_SEED = Object.freeze([
  { id: "geyik", name: "Geyik Barajı", district: "Milas", purpose: "İçme suyu + Sanayi" },
  { id: "mumcular", name: "Mumcular Barajı", district: "Bodrum", purpose: "İçme suyu + Sulama" },
  { id: "akgedik", name: "Akgedik Barajı", district: "Milas", purpose: "Sulama + Taşkın kontrol" },
  { id: "akkopru", name: "Dalaman Akköprü Barajı", district: "Köyceğiz / Dalaman", purpose: "Enerji + Sulama" },
  { id: "bayir", name: "Bayır Barajı", district: "Yatağan / Menteşe", purpose: "Sulama" },
  { id: "marmaris", name: "Marmaris (Atatürk) Barajı", district: "Marmaris", purpose: "İçme suyu" },
  { id: "derince", name: "Derince Barajı", district: "Menteşe", purpose: "Sulama" },
  { id: "seki", name: "Seki Barajı", district: "Seydikemer", purpose: "Sulama" },
]);

export const MONITOR_TAB_KEYS = Object.freeze([
  "genel",
  "diyagram",
  "ekonomi",
  "cevre",
  "turizm",
  "ulasim",
  "sosyal",
  "guvenlik",
  "enerji",
  "protokol",
  "ilceler",
]);

// ──────────────────────────────────────────────────────────────────────────────
// Ortam değişkeni temizleme ve çözümleme yardımcıları
// ──────────────────────────────────────────────────────────────────────────────

const INVISIBLE_ENV_CHARS_RE = /[\r\n\t\u200B-\u200D\uFEFF]+/g;
const EDGE_QUOTES_AND_SPACE_RE =
  /^[\s\u00A0"'`\u201C\u201D\u2018\u2019\\]+|[\s\u00A0"'`\u201C\u201D\u2018\u2019\\]+$/g;
const EDGE_ENCODED_TOKENS_RE = /^(?:%20|%22|%27)+|(?:%20|%22|%27|%2F)+$/gi;

/**
 * Ortam değişkeni anahtarından dış boşluk, satır sonu, tırnak ve yanlışlıkla
 * yapıştırılan KEY= önekini temizler.
 */
export function sanitizeEnvSecret(rawValue) {
  if (!rawValue || typeof rawValue !== "string") return "";
  let cleaned = rawValue.replace(INVISIBLE_ENV_CHARS_RE, "").replace(/\u00A0/g, " ").trim();
  let prev = "";
  while (cleaned !== prev) {
    prev = cleaned;
    cleaned = cleaned
      .replace(EDGE_ENCODED_TOKENS_RE, "")
      .replace(EDGE_QUOTES_AND_SPACE_RE, "")
      .replace(
        /^(?:VITE_)?(?:SUPABASE_(?:SERVICE_ROLE|ANON|PUBLISHABLE)_KEY|GEMINI_API_KEY)\s*=\s*/i,
        ""
      )
      .trim();
  }
  return cleaned;
}

/**
 * SUPABASE_URL değerini temizler: baş/son boşluk ve tırnakları, sondaki `/`
 * işaretini ve varsa `/rest/v1`, `/auth/v1` vb. alt yolları otomatik kaldırır;
 * yalnızca temiz `https://<proje-id>.supabase.co` kök adresini döndürür.
 */
export function normalizeSupabaseUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return "";
  let cleaned = rawUrl.replace(INVISIBLE_ENV_CHARS_RE, "").replace(/\u00A0/g, " ").trim();
  let prev = "";
  while (cleaned !== prev) {
    prev = cleaned;
    cleaned = cleaned
      .replace(EDGE_ENCODED_TOKENS_RE, "")
      .replace(EDGE_QUOTES_AND_SPACE_RE, "")
      .replace(/^(?:VITE_)?SUPABASE_URL\s*=\s*/i, "")
      .trim();
  }
  cleaned = cleaned.replace(/\/+$/, "").trim();
  if (!cleaned) return "";

  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(cleaned)) {
    if (
      /^[a-z0-9-]+\.supabase\.co(?:\/.*)?$/i.test(cleaned) ||
      /^(?:www\.|app\.)?supabase\.com\/(?:dashboard\/)?project\/[a-z0-9-]+/i.test(cleaned)
    ) {
      cleaned = `https://${cleaned}`;
    } else {
      return "";
    }
  }

  let parsed;
  try {
    parsed = new URL(cleaned);
  } catch {
    return "";
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return "";
  const host = parsed.hostname.toLowerCase();
  if (!host || (!host.includes(".") && host !== "localhost")) return "";

  if (host === "supabase.com" || host === "www.supabase.com" || host === "app.supabase.com") {
    const dashboardMatch = parsed.pathname.match(
      /^\/(?:dashboard\/)?project\/([a-z0-9][a-z0-9-]{2,62})(?:\/|$)/i
    );
    if (dashboardMatch?.[1]) {
      return `https://${dashboardMatch[1].toLowerCase()}.supabase.co`;
    }
    return "";
  }

  if (host.endsWith(".supabase.co")) {
    const portSuffix = parsed.port ? `:${parsed.port}` : "";
    return `https://${host}${portSuffix}`;
  }

  return parsed.origin.replace(/\/+$/, "");
}

/**
 * Çalıştırma ortamındaki Gemini ve Supabase değişkenlerini otomatik uyumlu biçimde çözer.
 * SUPABASE_SERVICE_ROLE_KEY yoksa SUPABASE_ANON_KEY (veya VITE_ yedekleri) ile devam eder.
 */
export function resolveAgentEnv(env = process.env, options = {}) {
  const geminiApiKey = sanitizeEnvSecret(options.geminiApiKey ?? env?.GEMINI_API_KEY ?? "");
  const geminiModel =
    sanitizeEnvSecret(options.model ?? env?.GEMINI_MODEL ?? "") || AGENT_MODEL;
  const supabaseUrl = normalizeSupabaseUrl(
    options.supabaseUrl ?? env?.SUPABASE_URL ?? env?.VITE_SUPABASE_URL ?? ""
  );

  const serviceKey = sanitizeEnvSecret(
    options.supabaseServiceRoleKey ?? env?.SUPABASE_SERVICE_ROLE_KEY ?? ""
  );
  const explicitKey = sanitizeEnvSecret(options.supabaseKey ?? "");
  const anonKey = sanitizeEnvSecret(
    options.supabaseAnonKey ??
      env?.SUPABASE_ANON_KEY ??
      env?.VITE_SUPABASE_ANON_KEY ??
      env?.SUPABASE_PUBLISHABLE_KEY ??
      env?.VITE_SUPABASE_PUBLISHABLE_KEY ??
      ""
  );

  const supabaseKey = explicitKey || serviceKey || anonKey;
  const supabaseKeyType = explicitKey
    ? "explicit"
    : serviceKey
    ? "service_role"
    : anonKey
    ? "anon"
    : "missing";

  const systemUserId =
    sanitizeEnvSecret(options.systemUserId ?? env?.AGENT_SYSTEM_USER_ID ?? "") || null;

  return {
    geminiApiKey,
    geminiModel,
    supabaseUrl,
    supabaseKey,
    supabaseKeyType,
    systemUserId,
  };
}

// ──────────────────────────────────────────────────────────────────────────────
// Gemini hata işleme yardımcıları
// ──────────────────────────────────────────────────────────────────────────────

export function readGeminiErrorStatus(err) {
  if (!err) return 0;
  if (typeof err === "object") {
    const direct = Number(err.status ?? err.statusCode ?? err.code);
    if (Number.isFinite(direct) && direct > 0) return direct;
    const nested = err.error;
    if (nested && typeof nested === "object") {
      const nestedStatus = Number(nested.code ?? nested.status);
      if (Number.isFinite(nestedStatus) && nestedStatus > 0) return nestedStatus;
    }
  }
  const msg = err instanceof Error ? err.message : String(err);
  const match = msg.match(/\b(400|404|429)\b/);
  return match ? Number(match[1]) : 0;
}

export function reportGeminiModelFailure(context, model, status, message) {
  const normalized = Number(status) || 0;
  if (!MODEL_ERROR_STATUS.has(normalized)) return;
  const detail = String(message || "").replace(/\s+/g, " ").slice(0, 300);
  if (normalized === 429) {
    console.warn(`[${context}] Gemini 429 (kota/hız limiti) — model="${model}": ${detail}`);
    return;
  }
  console.error(
    `[${context}] Gemini model hatası HTTP ${normalized} — model="${model}" geçersiz/tanınmayan olabilir ` +
      `(beklenen "${AGENT_MODEL}"): ${detail}`
  );
}

// ──────────────────────────────────────────────────────────────────────────────
// Pure yardımcı işlevler
// ──────────────────────────────────────────────────────────────────────────────

/**
 * Model yanıtından JSON nesnesini güvenli şekilde ayıklar.
 */
export function extractJsonFromModelText(rawText) {
  if (!rawText || typeof rawText !== "string") return null;
  const trimmed = rawText.trim();

  // Kod bloğu içindeyse çıkar
  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fencedMatch ? fencedMatch[1].trim() : trimmed;

  try {
    return JSON.parse(candidate);
  } catch {
    const firstBrace = candidate.indexOf("{");
    const lastBrace = candidate.lastIndexOf("}");
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      try {
        return JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

/**
 * Kaynak adresinin gerçekten geçerli, herkese açık bir http(s) URL'si olduğunu doğrular.
 * Yerel adresleri (localhost/127.0.0.1) ve geçersiz metinleri reddeder.
 */
export function isValidExternalSourceUrl(uri) {
  if (typeof uri !== "string") return false;
  const trimmed = uri.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    if (host === "localhost" || host === "127.0.0.1" || host === "::1") return false;
    return true;
  } catch {
    return false;
  }
}

/**
 * SHA-256 tabanlı deterministik UUID (v4-ish) üretir.
 */
export function deterministicUuid(namespace, key) {
  const hash = createHash("sha256")
    .update(`${String(namespace)}::${String(key).trim().toLowerCase()}`)
    .digest("hex");
  const variant = ((parseInt(hash.slice(16, 18), 16) & 0x3f) | 0x80)
    .toString(16)
    .padStart(2, "0");
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-5${hash.slice(13, 16)}-${variant}${hash.slice(18, 20)}-${hash.slice(20, 32)}`;
}

/**
 * `monitor_data` `varchar(20)` sütunları için değeri 20 karaktere kısaltır.
 */
export function clampVarchar20(value, fallback = "") {
  const cleaned = String(value ?? "").trim() || String(fallback ?? "").trim();
  return cleaned.slice(0, 20);
}

/**
 * Metni Muğla ilçesi eşleştirmesi için normalize eder (Türkçe karakterler,
 * noktalama ve boşluklar kaldırılır).
 */
export function normalizeTextForMatch(raw) {
  return String(raw || "")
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

/**
 * `monitor_data_district_name_fkey` yabancı anahtarı gereği `district_name` değerini
 * yalnızca canlı `districts.name` listesinde bulunan gerçek bir ilçe adıyla birebir eşleştirir.
 * İl geneli / merkez verileri ("Muğla", "Muğla Geneli" veya eşleşmeyen değerler)
 * ASLA "Muğla" olarak yazılmaz; doğrudan il merkezi "Menteşe" ile eşlenir.
 */
export function resolveValidDistrictName(
  candidate,
  validDistrictNames = VERIFIED_DISTRICTS_SEED.map((d) => d.name)
) {
  const byNorm = new Map();
  let firstValid = null;

  for (const rawName of Array.isArray(validDistrictNames) ? validDistrictNames : []) {
    const clean = String(rawName ?? "").trim();
    if (!clean) continue;
    const norm = normalizeTextForMatch(clean);
    if (!norm || norm === "mugla" || norm === "mugla geneli") continue;
    if (!byNorm.has(norm)) {
      byNorm.set(norm, clean);
      if (!firstValid) firstValid = clean;
    }
  }

  // Canlı liste boşsa 13 doğrulanmış Muğla ilçesine düş
  if (byNorm.size === 0) {
    for (const d of VERIFIED_DISTRICTS_SEED) {
      byNorm.set(normalizeTextForMatch(d.name), d.name);
      if (!firstValid) firstValid = d.name;
    }
  }

  const canonicalCenter =
    byNorm.get("mentese") || firstValid || DEFAULT_PROVINCIAL_DISTRICT_NAME;

  const candidateNorm = normalizeTextForMatch(candidate);
  if (candidateNorm && candidateNorm !== "mugla" && candidateNorm !== "mugla geneli") {
    const exact = byNorm.get(candidateNorm);
    if (exact) return clampVarchar20(exact, canonicalCenter);
  }

  return clampVarchar20(canonicalCenter, DEFAULT_PROVINCIAL_DISTRICT_NAME);
}

/**
 * Kaynak adresinin geçerli http(s) URL'sini döndürür, geçersizse null.
 */
export function sanitizeHttpUrl(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}
