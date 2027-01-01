/**
 * scripts/metricFreshnessEngine.mjs
 *
 * Muğla Monitör v2 — Site-wide Metric Freshness Audit & Tiered Auto-Approval
 * Engine ($0/month, self-updating).
 *
 * Bu modül, otonom ajan tarafından toplanan, Muğla-iyi filtrelenmiş makaleleri
 * tarar; resmi kurum (DHMİ, DSİ/MUSKİ, Kültür-Turizm, TÜİK, ADM Elektrik) kaynaklı
 * sayısal güncellemeleri çıkarıp `metric_update_proposals` tablosuna kuyruklar ve
 * 4 katlı otomatik onay kapısından geçenleri `auto_approved` olarak işaretler.
 *
 * Tüm işlemler deterministik, non-fatal ve sıfır üçüncü taraf maliyetlidir.
 * Supabase yazımı isteğe bağlıdır (createSupabaseRestClient enjekte edilir);
 * pure fonksiyonlar vitest altında test edilebilir.
 */

import {
  isMuğlaRelevant,
  contentDedupKey,
  dedupePostsByContentHash,
  extractMuğlaDistricts,
  hasMuğlaAirport,
  hasMuğlaInstitution,
  assessMuğlaRelevance,
  MUGLA_AIRPORTS,
  MUGLA_INSTITUTIONS,
} from "./muglaRelevance.mjs";

import {
  deterministicUuid,
  isValidExternalSourceUrl,
  normalizeTextForMatch,
} from "./agent-config.mjs";

import { createSupabaseRestClient } from "./agent-collect.mjs";

// ──────────────────────────────────────────────────────────────────────────────
// Sabitler
// ──────────────────────────────────────────────────────────────────────────────

const ENGINE_SOURCE = "metric-freshness-engine";
const DUP_TOLERANCE_PCT = 0.5; // aynı değer için kabul edilen % sapma

// MetricRegistry (src/data/metricRegistry.ts) ile aynı `id` değerleri. Script
// .mjs olduğu için TypeScript modülünü doğrudan içe aktaramaz; ID'ler senkron
// tutulmalıdır (registry değiştiğinde buradaki MAP güncellenir).
const METRIC_ID = {
  BJV_PASSENGERS: "turizm-bjv-yolcu",
  DLM_PASSENGERS: "turizm-dlm-yolcu",
  ANNUAL_TOURISTS: "turizm-yillik-turist",
  HOTEL_OCCUPANCY: "turizm-otel-doluluk",
  DAM_AVG: "cevre-baraj-ortalama",
  UNEMPLOYMENT: "ekonomi-issizlik-orani",
  POPULATION: "sosyal-nufus",
  DAILY_CONSUMPTION: "enerji-gunluk-tuketim",
  ACTIVE_OUTAGE: "enerji-aktif-kesinti",
};

// Kurum anahtar kelime tespiti (normalize edilmiş metin üzerinden eşleşir).
const OFFICIAL_INSTITUTION_KEYS = [
  { key: "dhmī", aliases: ["dhmı", "devlet havameydanlari isletmesi", "devlet hava meydanları işletmesi"] },
  { key: "dsi", aliases: ["dsi", "devlet su isleri", "devlet su işleri"] },
  { key: "muski", aliases: ["muski", "muskı", "mugla su ve kanalizasyon idaresi"] },
  { key: "adm", aliases: ["adm", "anadolu elektrik dagitim", "anadolu elektrik dağıtım"] },
  { key: "tuik", aliases: ["tuik", "turkiye istatistik kurumu", "türkiye istatistik kurumu"] },
  { key: "kultur_turizm", aliases: ["kultur turizm", "kültür turizm", "kultur-turizm", "kültür-turizm"] },
];

function detectInstitution(text) {
  const norm = normalizeTextForMatch(text);
  for (const { key, aliases } of OFFICIAL_INSTITUTION_KEYS) {
    if (aliases.some((a) => norm.includes(normalizeTextForMatch(a)))) return key;
  }
  return null;
}

const OFFICIAL_INSTITUTION_SET = new Set(
  OFFICIAL_INSTITUTION_KEYS.flatMap(({ aliases }) => aliases.map((a) => normalizeTextForMatch(a)))
);

// ──────────────────────────────────────────────────────────────────────────────
// Türkçe sayı ayrıştırma ("4.433.135" = 4.433.135, "46.216" = 46.216)
// ──────────────────────────────────────────────────────────────────────────────

const TURKISH_NUMBER_RE = /\d{1,3}(?:\.\d{3})+(?:,\d+)?|\d+(?:,\d+)?/g;

function parseTurkishNumber(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  // Binlik ayracı "."'ı kaldır, ondalık ","'ı "."'a çevir.
  const normalized = trimmed.replace(/\./g, "").replace(/,/g, ".");
  const value = Number(normalized);
  if (!Number.isFinite(value)) return null;
  return value;
}

function extractNumbersNear(text, anchor, maxWindow = 120) {
  const norm = text.toLocaleLowerCase("tr-TR");
  const results = [];
  let idx = 0;
  while ((idx = norm.indexOf(anchor.toLocaleLowerCase("tr-TR"), idx)) !== -1) {
    const start = Math.max(0, idx - maxWindow);
    const end = Math.min(text.length, idx + anchor.length + maxWindow);
    const window = text.slice(start, end);
    const matches = window.match(TURKISH_NUMBER_RE) || [];
    for (const m of matches) {
      const v = parseTurkishNumber(m);
      if (v !== null && v > 0) results.push({ value: v, raw: m, at: idx });
    }
    idx += anchor.length;
  }
  return results;
}

/** Milas-Bodrum (BJV) / Dalaman (DLM) yolcu sayısını çıkarır ve havalanıya bağlar. */
function extractAirportPassengers(text) {
  const norm = normalizeTextForMatch(text);
  const results = [];

  const bjv = /milas.?bodrum|bjv/.test(norm);
  const dlm = /dalaman|dlm/.test(norm);

  if (bjv || dlm) {
    const nums = extractNumbersNear(text, "yolcu");
    for (const n of nums) {
      const target = bjv && !dlm ? METRIC_ID.BJV_PASSENGERS : dlm && !bjv ? METRIC_ID.DLM_PASSENGERS : null;
      if (target) {
        results.push({
          metricId: target,
          proposedValue: String(n.value),
          period: "2024",
          sourceHint: "DHMİ",
          evidence: `havalanı yolcu sayısı (${n.raw})`,
          airportCode: bjv && !dlm ? "BJV" : "DLM",
        });
      }
    }
  }
  return results;
}

/** Genel yıllık turist sayısı (havalana özgü değilse). */
function extractAnnualTourists(text) {
  const norm = normalizeTextForMatch(text);
  const annualPatterns = ["yıllık ?turist", "yıllık ziyaretçi", "turist sayısı", "yıllık turista"];
  if (!annualPatterns.some((p) => norm.includes(normalizeTextForMatch(p)))) return [];
  if (/milas.?bodrum|bjv|dalaman|dlm/.test(norm)) return []; // havalana özgü ise yukarıdaki opsiyona bırak

  const nums = extractNumbersNear(text, "turist");
  return nums.map((n) => ({
    metricId: METRIC_ID.ANNUAL_TOURISTS,
    proposedValue: String(Math.round(n.value)),
    period: "2024",
    sourceHint: "Kültür-Turizm",
    evidence: `yıllık turist sayısı (${n.raw})`,
  }));
}

/** Otel doluluk oranı ("%otel doluluk", "doluluk oranı %68"). */
function extractHotelOccupancy(text) {
  const norm = normalizeTextForMatch(text);
  if (!/otel|doluluk|konaklama/.test(norm)) return [];
  const nums = [];
  const pctRe = /(\d{1,3}(?:,\d+)?)\s*%/g;
  let m;
  while ((m = pctRe.exec(text)) !== null) {
    const v = parseTurkishNumber(m[1]);
    if (v !== null && v >= 0 && v <= 100) nums.push(v);
  }
  return nums.map((v) => ({
    metricId: METRIC_ID.HOTEL_OCCUPANCY,
    proposedValue: String(v),
    period: "2024",
    sourceHint: "Kültür-Turizm / TÜRSAB",
    evidence: `otel doluluk oranı (%${v})`,
  }));
}

/** Baraj doluluk (DSİ/MUSKİ). */
function extractDamOccupancy(text) {
  const norm = normalizeTextForMatch(text);
  if (!/baraj|doluluk|su|mumcular|geyik|akgedik|marmaris|akköprü|bayir|eşen/.test(norm)) return [];
  const nums = [];
  const pctRe = /(\d{1,3}(?:,\d+)?)\s*%/g;
  let m;
  while ((m = pctRe.exec(text)) !== null) {
    const v = parseTurkishNumber(m[1]);
    if (v !== null && v >= 0 && v <= 100) nums.push(v);
  }
  // Tek bir ortalama baraj metriği üret (ortalama alınır).
  if (nums.length === 0) return [];
  const avg = Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 10) / 10;
  return [
    {
      metricId: METRIC_ID.DAM_AVG,
      proposedValue: String(avg),
      period: "2024",
      sourceHint: "DSİ / MUSKİ",
      evidence: `baraj doluluk ortalaması (%${avg}, ${nums.length} okuma)`,
    },
  ];
}

/** İşsizlik oranı (TÜİK). */
function extractUnemployment(text) {
  const norm = normalizeTextForMatch(text);
  if (!/işsizlik|issizlik|işsiz oran/.test(norm)) return [];
  const nums = [];
  const pctRe = /(\d{1,2}(?:[.,]\d+)?)\s*%/g;
  let m;
  while ((m = pctRe.exec(text)) !== null) {
    const v = parseTurkishNumber(m[1]);
    if (v !== null && v >= 0 && v <= 60) nums.push(v);
  }
  return nums.map((v) => ({
    metricId: METRIC_ID.UNEMPLOYMENT,
    proposedValue: String(v),
    period: "2024",
    sourceHint: "TÜİK",
    evidence: `işsizlik oranı (%${v})`,
  }));
}

// ──────────────────────────────────────────────────────────────────────────────
// Aday üretimi: bir makaleden metric_update_proposals adayları üretir
// ──────────────────────────────────────────────────────────────────────────────

export function extractCandidatesFromArticle(article, now = new Date()) {
  const title = String(article?.title || article?.headline || "");
  const content = String(article?.content || article?.summary || article?.description || "");
  const sourceName = String(article?.source_name || article?.source || "");
  const sourceUrl = String(article?.source_url || article?.url || "");
  const text = `${title} ${content}`;

  if (!isMuğlaRelevant(text)) return [];
  const institution = detectInstitution(text) || (sourceName ? detectInstitution(sourceName) : null);
  if (!institution) return [];
  if (!isValidExternalSourceUrl(sourceUrl)) return [];

  const detectedAt = now.toISOString();
  const publishedDate = article?.published_date || article?.published_at || null;
  const period = publishedDate ? String(publishedDate).slice(0, 7) : String(now.getFullYear());

  const candidates = [];
  const push = (candidate) => {
    candidates.push({
      ...candidate,
      metricId: candidate.metricId,
      tabKey: tabKeyForMetric(candidate.metricId),
      proposedValue: candidate.proposedValue,
      previousValue: null,
      unit: unitForMetric(candidate.metricId),
      period,
      sourceName: sourceName || candidate.sourceHint || "Resmi Kaynak",
      sourceUrl,
      evidenceExcerpt: candidate.evidence,
      distinctSourceCount: 1,
      detectedAt,
    });
  };

  for (const c of extractAirportPassengers(text)) push(c);
  for (const c of extractAnnualTourists(text)) push(c);
  for (const c of extractHotelOccupancy(text)) push(c);
  for (const c of extractDamOccupancy(text)) push(c);
  for (const c of extractUnemployment(text)) push(c);

  return candidates;
}

function tabKeyForMetric(metricId) {
  const prefix = metricId.split("-")[0];
  const map = { turizm: "turizm", cevre: "cevre", ekonomi: "ekonomi", sosyal: "sosyal", enerji: "enerji" };
  return map[prefix] || "genel";
}

function unitForMetric(metricId) {
  const map = {
    [METRIC_ID.BJV_PASSENGERS]: "kişi",
    [METRIC_ID.DLM_PASSENGERS]: "kişi",
    [METRIC_ID.ANNUAL_TOURISTS]: "kişi",
    [METRIC_ID.HOTEL_OCCUPANCY]: "%",
    [METRIC_ID.DAM_AVG]: "%",
    [METRIC_ID.UNEMPLOYMENT]: "%",
    [METRIC_ID.POPULATION]: "kişi",
    [METRIC_ID.DAILY_CONSUMPTION]: "GWh",
    [METRIC_ID.ACTIVE_OUTAGE]: "adet",
  };
  return map[metricId] || "";
}

// ──────────────────────────────────────────────────────────────────────────────
// 4 katlı otomatik onay kapısı
// ──────────────────────────────────────────────────────────────────────────────

/**
 * Bir adayı otomatik onaylama eğiliminde değerlendirir.
 * Döner: { autoApproved: boolean, reason: string, gates: {...} }
 *
 * Katlar:
 *  1. Explicit official institution match (DHMİ, TÜİK, DSİ, MUSKİ, ADM, Kültür-Turizm)
 *  2. distinct_source_count >= 2 aynı metrik, birim, periyot, değer (%0.5 tolerans)
 *  3. Sanity/anomaly guard (pozitif, sonsuz değil, gerçekçi delta önceki değere göre;
 *     Turist/Yıl'e havaalanı-only sayı yazılmaz)
 *  4. Monotonic freshness (periyot >= aktif kayıt periyodu; eski haber yeni veriyi geri almaz)
 */
export function evaluateAutoApprovalGate({
  candidate,
  distinctSourceCount = 1,
  priorValue = null,
  priorPeriod = null,
  sourceValues = [], // [{ value, sourceName }] aynı metrik için farklı kaynaklardan
}) {
  const gates = { g1: false, g2: false, g3: false, g4: false };
  let reason = "";

  // Kat 1: resmi kurum eşleşmesi — detectInstitution zaten normalize edilmiş
  // karşılaştırma yapar; null dönerse eşleşme yoktur.
  const inst = detectInstitution(`${candidate.sourceName} ${candidate.evidenceExcerpt || ""} ${candidate.proposedValue}`)
    || detectInstitution(candidate.sourceName);
  gates.g1 = Boolean(inst);
  if (!gates.g1) {
    return { autoApproved: false, reason: "Kat 1: resmi kurum eşleşmedi", gates };
  }

  // Kat 2: en az 2 bağımsız kaynak aynı değeri onaylamalı (%0.5 tolerans)
  const allValues = [Number(candidate.proposedValue), ...sourceValues.map((s) => Number(s.value))].filter(
    (v) => Number.isFinite(v)
  );
  const consistentCount = allValues.filter((v) => Math.abs(v - allValues[0]) <= allValues[0] * (DUP_TOLERANCE_PCT / 100))
    .length;
  gates.g2 = distinctSourceCount >= 2 && consistentCount >= 2;
  if (!gates.g2) {
    return {
      autoApproved: false,
      reason: `Kat 2: yeterli kaynak yok (kaynak=${distinctSourceCount}, tutarlı=${consistentCount})`,
      gates,
    };
  }

  // Kat 3: akıl sağlığı / anomali koruması
  const proposed = Number(candidate.proposedValue);
  gates.g3 = Number.isFinite(proposed) && proposed > 0;
  // Turist/Yıl'ye havaalanına özgü sayı yazılmasını engelle (alias koruması).
  if (candidate.metricId === METRIC_ID.ANNUAL_TOURISTS && candidate.airportCode) {
    gates.g3 = false;
  }
  // Gerçekçi delta: önceki değer varsa %50'den fazla salt artış/azalış anomali sayılır.
  if (priorValue !== null && Number.isFinite(Number(priorValue)) && Number(priorValue) > 0) {
    const deltaPct = Math.abs((proposed - Number(priorValue)) / Number(priorValue)) * 100;
    if (deltaPct > 50) gates.g3 = false;
  }
  if (!gates.g3) {
    return { autoApproved: false, reason: "Kat 3: anomali/sanity koruması geçilemedi", gates };
  }

  // Kat 4: monotonic freshness (eski periyot yeni veriyi ezemez)
  gates.g4 = true;
  if (priorPeriod) {
    const cur = periodSortKey(candidate.period);
    const prev = periodSortKey(priorPeriod);
    if (Number.isFinite(cur) && Number.isFinite(prev) && cur < prev) {
      gates.g4 = false;
    }
  }
  if (!gates.g4) {
    return { autoApproved: false, reason: "Kat 4: monotonic freshness ihlali (eski periyot)", gates };
  }

  const allPass = Object.values(gates).every((v) => v);
  return {
    autoApproved: allPass,
    reason: allPass
      ? "Tüm 4 katlı otomatik onay kapısından geçti"
      : "Bazı katlar geçilemedi",
    gates,
  };
}

function periodSortKey(period) {
  if (!period) return NaN;
  const m = String(period).match(/^(\d{4})(?:[/\-](\d{1,2}))?$/);
  if (m) return Number(m[1]) * 100 + (Number(m[2] || 1));
  const ms = Date.parse(period);
  return Number.isFinite(ms) ? new Date(ms).getFullYear() * 100 + new Date(ms).getMonth() + 1 : NaN;
}

// ──────────────────────────────────────────────────────────────────────────────
// Kuyrukta birikmiş adayları tekilleştirip Supabase'e yazma
// ──────────────────────────────────────────────────────────────────────────────

/**
 * Adayları `metric_id + period + proposed_value` anahtarıyla tekilleştirir ve
 * (isteğe bağlı) Supabase'e yazar. Döner: { staged, skipped, summaries }.
 */
export async function stageCandidates(candidates, { supabaseClient, dryRun = false } = {}) {
  const seen = new Map();
  const staged = [];
  const skipped = [];

  for (const c of candidates) {
    const key = `${c.metricId}|${c.period}|${c.proposedValue}`;
    if (seen.has(key)) {
      skipped.push({ ...c, reason: "duplicate_candidate" });
      continue;
    }
    seen.set(key, c);
    staged.push(c);
  }

  if (!dryRun && supabaseClient) {
    const rows = staged.map((c) => ({
      id: deterministicUuid("metric_proposal", `${c.metricId}::${c.period}::${c.proposedValue}::${c.detectedAt}`),
      metric_id: c.metricId,
      tab_key: c.tabKey,
      proposed_value: c.proposedValue,
      previous_value: c.previousValue ?? null,
      unit: c.unit ?? null,
      period: c.period,
      source_name: c.sourceName,
      source_url: c.sourceUrl ?? null,
      evidence_excerpt: c.evidenceExcerpt ?? null,
      distinct_source_count: c.distinctSourceCount ?? 1,
      status: c.status ?? "pending",
      auto_approval_reason: c.autoApprovalReason ?? null,
      detected_at: c.detectedAt,
    }));
    if (rows.length > 0) {
      const { error } = await supabaseClient.insert("metric_update_proposals", rows, {
        ignoreDuplicates: true,
      });
      if (error) {
        // Non-fatal: yazım hatası motoru durdurmaz, sadece raporlar.
        console.warn(`[metricFreshnessEngine] Supabase insert uyarısı: ${error.message}`);
      }
    }
  }

  return { staged, skipped, totalCandidates: candidates.length };
}

// ──────────────────────────────────────────────────────────────────────────────
// Tazelik özeti (per tab)
// ──────────────────────────────────────────────────────────────────────────────

/**
 * Her sekme için compact freshness özeti üretir:
 * { tabKey, fresh, stale, pendingProposals, autoApprovedCount }
 */
export function computeFreshnessSummary(metrics, proposals = [], now = new Date()) {
  const byTab = new Map();
  for (const m of metrics) {
    byTab.set(m.tabKey, { fresh: 0, stale: 0, pendingProposals: 0, autoApprovedCount: 0, total: 0 });
  }

  for (const m of metrics) {
    const bucket = byTab.get(m.tabKey);
    if (!bucket) continue;
    bucket.total += 1;
    const latest = m.latestMeasuredAt ?? null;
    if (latest && Date.now() - Date.parse(latest) <= m.staleAfterDays * 86400000) bucket.fresh += 1;
    else bucket.stale += 1;
  }

  for (const p of proposals) {
    const bucket = byTab.get(p.tabKey);
    if (!bucket) continue;
    if (p.status === "pending") bucket.pendingProposals += 1;
    if (p.status === "auto_approved") bucket.autoApprovedCount += 1;
  }

  return [...byTab.entries()].map(([tabKey, bucket]) => ({ tabKey, ...bucket }));
}

// ──────────────────────────────────────────────────────────────────────────────
// Ana orkestrasyon: makaleler -> adaylar -> kuyruk -> özet
// ──────────────────────────────────────────────────────────────────────────────

export async function runMetricFreshnessEngine(articles = [], options = {}) {
  const now = options.now instanceof Date ? options.now : new Date();
  const dryRun = Boolean(options.dryRun);
  const supabaseClient = options.supabaseClient || null;

  // 1. Makalelerden adayları çıkar
  let allCandidates = [];
  for (const article of articles) {
    const cands = extractCandidatesFromArticle(article, now);
    allCandidates.push(...cands);
  }

  // 2. İçerik düzeyinde tekilleştirme (daha önce aynı başlık+içerik işlenmişse atla)
  const { accepted, dropped } = dedupePostsByContentHash(allCandidates.map((c) => ({
    title: c.evidenceExcerpt || "",
    content: c.sourceName || "",
    platform: c.metricId,
  })));

  const uniqueCandidates = accepted.map((_, i) => allCandidates[i]).filter(Boolean);

  // 3. Otomatik onay kapısı değerlendirmesi (basit kaynak takibi ile)
  const sourceByMetric = new Map();
  for (const c of uniqueCandidates) {
    if (!sourceByMetric.has(c.metricId)) sourceByMetric.set(c.metricId, []);
    sourceByMetric.get(c.metricId).push({ value: c.proposedValue, sourceName: c.sourceName });
  }

  const evaluated = [];
  for (const c of uniqueCandidates) {
    const sources = sourceByMetric.get(c.metricId) || [];
    const distinctSourceCount = new Set(sources.map((s) => s.sourceName)).size;
    const gate = evaluateAutoApprovalGate({
      candidate: c,
      distinctSourceCount,
      sourceValues: sources.filter((s) => s.sourceName !== c.sourceName),
    });
    evaluated.push({
      ...c,
      status: gate.autoApproved ? "auto_approved" : "pending",
      autoApprovalReason: gate.reason,
      gates: gate.gates,
    });
  }

  // 4. Supabase'e kuyrat
  const { staged, skipped, totalCandidates } = await stageCandidates(evaluated, {
    supabaseClient,
    dryRun,
  });

  // 5. Tazelik özeti (metrik registry ile birleştirilecek; burada şablon döner)
  const summary = {
    engine: ENGINE_SOURCE,
    ranAt: now.toISOString(),
    dryRun,
    articlesScanned: articles.length,
    candidatesExtracted: allCandidates.length,
    uniqueCandidates: uniqueCandidates.length,
    staged,
    skipped,
    droppedDuplicates: dropped.length,
    autoApprovedCount: evaluated.filter((e) => e.status === "auto_approved").length,
    pendingCount: evaluated.filter((e) => e.status === "pending").length,
    evaluations: evaluated,
  };

  return summary;
}

export { ENGINE_SOURCE, METRIC_ID, DUP_TOLERANCE_PCT, OFFICIAL_INSTITUTION_SET };
export { parseTurkishNumber, extractNumbersNear, detectInstitution };
