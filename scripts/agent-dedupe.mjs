/**
 * Muğla Monitör v2 — Otonom Ajan: Tekilleştirme ve Filtreleme (Dedupe / Filter)
 *
 * Bu modül, Gemini Grounding çıktısını standart yapıya dönüştürür (normalizeAgentFindings),
 * Supabase insert/upsert kayıtları hazırlar (buildSupabasePayloads, buildBridgeTablePayloads)
 * ve sosyal gönderilerden sinyaller çıkarır (extractSignalsFromSocialPosts).
 */

import {
  DISTRICT_COORDS,
  VALID_CATEGORIES,
  VALID_SENTIMENTS,
  VALID_SEVERITIES,
  MUGLA_DAM_CAPACITIES,
  OFFICIAL_MUGLA_DAMS_SEED,
  VERIFIED_PROTOCOL_MEMBERS_SEED,
  VERIFIED_DISTRICTS_SEED,
  VERIFIED_DISTRICT_POPULATIONS,
  MONITOR_DATA_SOURCE,
  DEFAULT_PROVINCIAL_DISTRICT_NAME,
  DEFAULT_PROVINCE_FALLBACK_NAME,
  SUMMARY_VISIBLE_ALERT_LIMIT,
  clampVarchar20,
  resolveValidDistrictName,
  normalizeTextForMatch,
  deterministicUuid,
  sanitizeHttpUrl,
  AGENT_SOURCE,
  isValidExternalSourceUrl,
} from "./agent-config.mjs";

import {
  getFreshnessCutoffIso,
  extractStructuredAlerts,
  sortRowsByRecency,
  filterRowsByFreshness,
  ALERT_RECENCY_FIELDS,
  truncateAtBoundary,
  extractAlertDistrict,
} from "../api/_lib/telegramDigestFormatter.mjs";

import {
  isMuğlaRelevant,
  contentDedupKey,
} from "./muglaRelevance.mjs";

// ──────────────────────────────────────────────────────────────────────────────
// Pure yardımcı işlevler
// ──────────────────────────────────────────────────────────────────────────────

/**
 * Metni asla kelime ortasından kesmeden sınırda kısaltır (bülten hijyeni).
 * Ham `.slice(0, N)` yerine kullanılır; böylece "...itibariyle Bod" gibi yarım
 * kelimeler e-posta/Telegram çıktısına sızmaz.
 */
function clipPlain(raw, maxLength) {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  return truncateAtBoundary(trimmed, maxLength, { preferSentence: false });
}

/**
 * `parseIsoDate` — geçerli bir ISO tarih dizesini döndürür, geçersizse şu anki zamanı döndürür.
 */
function parseIsoDate(raw) {
  return typeof raw === "string" && !Number.isNaN(new Date(raw).getTime())
    ? new Date(raw).toISOString()
    : new Date().toISOString();
}

/**
 * `resolveUrl` — geçerli bir kaynak URL'si döndürür, yoksa fallback URL'yi döndürür.
 */
function resolveUrl(rawUrl, idx = 0, fallbackUrls) {
  if (isValidExternalSourceUrl(rawUrl)) return rawUrl.trim();
  const fallback = Array.isArray(fallbackUrls) ? fallbackUrls[idx] || fallbackUrls[0] : null;
  return fallback || null;
}

// ──────────────────────────────────────────────────────────────────────────────
// Gemini Grounding çıktısını normalize eder (dedupe + doğrulama)
// ──────────────────────────────────────────────────────────────────────────────

/**
 * Gemini Grounding çıktısını doğrular ve standart yapıya dönüştürür.
 * Canlı modda (allowDryRun !== true) doğrulanmış dış kaynak URL'si veya
 * Google Search Grounding kaynağı olmayan hiçbir gönderi, uyarı veya kelime üretilmez.
 */
export function normalizeAgentFindings(rawJson, group, groundingChunks = [], options = {}) {
  const allowUnverified = Boolean(options?.allowDryRun);
  const nowDate = options?.now instanceof Date ? options.now : new Date();
  // Vatandaş bültenine giren her haber/uyarı için 48 saatlik tazelik eşiği.
  const publicationCutoffMs = Date.parse(getFreshnessCutoffIso(nowDate));

  /**
   * Haberin GERÇEK yayın zamanını (`pubDate` / `isoDate` / `published_at` / `published_date`)
   * katı biçimde çözer. `created_at` (ingest anı) ASLA bu kararın yerine geçmez.
   */
  const parsePublicationDate = (item) => {
    const candidates = [
      item?.pubDate,
      item?.published_at,
      item?.published_date,
      item?.isoDate,
      item?.publishedAt,
      item?.date,
    ];
    for (const cand of candidates) {
      if (typeof cand !== "string" || !cand.trim()) continue;
      const ms = Date.parse(cand.trim());
      if (Number.isFinite(ms)) return { iso: new Date(ms).toISOString(), ms };
    }
    return null;
  };
  const isStalePublication = (publication) =>
    publication !== null && publication.ms < publicationCutoffMs;

  const fallbackUrls = groundingChunks
    .map((chunk) => chunk?.web?.uri)
    .filter((uri) => isValidExternalSourceUrl(uri))
    .map((uri) => uri.trim());

  const allowedDistricts = new Set(Object.keys(DISTRICT_COORDS));
  const normalizeDistrict = (raw) => {
    if (typeof raw !== "string") return null;
    const trimmed = raw.trim();
    if (allowedDistricts.has(trimmed)) return trimmed;
    const lower = trimmed.toLocaleLowerCase("tr-TR");
    if (lower === "muğla merkez" || lower === "mugla merkez" || lower === "mentese") return "Menteşe";
    if (lower === "kavaklidere") return "Kavaklıdere";
    return null;
  };
  const defaultDistrict = group?.districts?.[0] || "Menteşe";

  const rawPosts = Array.isArray(rawJson?.posts) ? rawJson.posts : [];
  const posts = rawPosts
    .map((item, idx) => {
      const title = typeof item?.title === "string" ? item.title.trim() : "";
      const summary = typeof item?.summary === "string" ? item.summary.trim() : "";
      const content = [title, summary].filter(Boolean).join(" — ").slice(0, 1200);
      if (!content || content.length < 12) return null;

      // Kök neden düzeltmesi: yalnızca haberin GERÇEK yayın tarihi (pubDate/isoDate/
      // published_at/published_date) 48 saatten eskiyse kaydı özet üretmeden ÖNCE at.
      // `created_at`/ingest anı asla tazelik gerekçesi sayılmaz.
      const publication = parsePublicationDate(item);
      if (isStalePublication(publication)) return null;

      const district = normalizeDistrict(item?.district) || defaultDistrict;
      const category = VALID_CATEGORIES.has(item?.category) ? item.category : "genel";
      const sentiment = VALID_SENTIMENTS.has(item?.sentiment) ? item.sentiment : "neutral";
      const severity = VALID_SEVERITIES.has(item?.severity) ? item.severity : "medium";
      const url = isValidExternalSourceUrl(item?.source_url)
        ? item.source_url.trim()
        : fallbackUrls[idx] || fallbackUrls[0] || null;

      // Doğrulanmış kaynak URL'si yoksa canlı modda kaydı tamamen reddet
      if (!allowUnverified && !url) return null;

      const sourceName =
        typeof item?.source_name === "string" && item.source_name.trim()
          ? item.source_name.trim().slice(0, 120)
          : "Muğla Yerel Basın (Grounding)";
      const keywords = Array.isArray(item?.keywords)
        ? item.keywords
            .map((k) => (typeof k === "string" ? k.trim() : ""))
            .filter((k) => k.length >= 2 && k.length <= 60)
            .slice(0, 8)
        : [];

      return {
        title: title || content.slice(0, 120),
        content,
        district,
        category,
        sentiment,
        severity,
        url,
        sourceName,
        keywords,
        // Supabase'e yazılacak gerçek yayın tarihi (`nowIso` ile ezilmez).
        publishedAt: publication ? publication.iso : null,
      };
    })
    .filter(Boolean)
    .slice(0, 12);

  const rawAlerts = Array.isArray(rawJson?.alerts) ? rawJson.alerts : [];
  const alerts = rawAlerts
    .map((item) => {
      const title = clipPlain(item?.title, 200);
      const body = clipPlain(item?.body, 800);
      if (!title) return null;

      // Olayın gerçek yayın/olay tarihi 48 saatten eskiyse uyarıyı hiçbir aşamada üretme.
      const publication = parsePublicationDate(item);
      if (isStalePublication(publication)) return null;

      const sourceUrl = isValidExternalSourceUrl(item?.source_url)
        ? item.source_url.trim()
        : fallbackUrls[0] || null;

      // Teyitli dış kaynak veya grounding URL'si olmadan asla uyarı üretme
      if (!allowUnverified && !sourceUrl) return null;

      const district = allowedDistricts.has(item?.district) ? item.district : defaultDistrict;
      const severity = VALID_SEVERITIES.has(item?.severity) ? item.severity : "high";
      const type =
        typeof item?.type === "string" && item.type.trim()
          ? item.type.trim().slice(0, 50)
          : "field_intel";

      return {
        title,
        body,
        district,
        severity,
        type,
        sourceUrl,
        publishedAt: publication ? publication.iso : null,
      };
    })
    .filter(Boolean)
    .slice(0, 5);

  const rawDamUpdates = Array.isArray(rawJson?.dam_updates) ? rawJson.dam_updates : [];
  const damUpdates = rawDamUpdates
    .map((item) => {
      const rawName = typeof item?.dam_name === "string" ? item.dam_name.toLocaleLowerCase("tr-TR") : "";
      const matchedDam = MUGLA_DAM_CAPACITIES.find((d) =>
        d.aliases.some((alias) => rawName.includes(alias))
      );
      const rate = Number(item?.occupancy_rate);
      const sourceUrl = isValidExternalSourceUrl(item?.source_url)
        ? item.source_url.trim()
        : fallbackUrls[0] || null;
      if (!matchedDam || !Number.isFinite(rate) || rate < 0 || rate > 100) return null;
      if (!allowUnverified && !sourceUrl) return null;
      const measuredAt =
        typeof item?.published_date === "string" && !Number.isNaN(new Date(item.published_date).getTime())
          ? new Date(item.published_date).toISOString()
          : new Date().toISOString();
      return {
        damId: matchedDam.id,
        damName: matchedDam.name,
        district: matchedDam.district,
        capacityHm3: matchedDam.capacity_hm3,
        occupancyRate: Math.round(rate * 10) / 10,
        sourceName:
          typeof item?.source_name === "string" && item.source_name.trim()
            ? item.source_name.trim().slice(0, 80)
            : "Yerel Basın/DSİ",
        sourceUrl,
        measuredAt,
        confidence: item?.confidence === "medium" ? "medium" : "high",
      };
    })
    .filter(Boolean)
    .slice(0, 8);

  function cleanEntityText(value: unknown, maxLength: number): string {
  return String(value ?? "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

/** Aynı haberin tekrar gelmesi (farklı fetched_at/URL parametresi) tekrar yazılmaz. */
function dedupeEntities<T extends { title?: string; sourceUrl?: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of items) {
    const title = cleanEntityText(item.title, 180);
    const url = cleanEntityText(item.sourceUrl, 500);
    const key = contentDedupKey({ title, content: url, platform: "entity" });
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

const parseIsoDateLocal = (raw) =>
    typeof raw === "string" && !Number.isNaN(new Date(raw).getTime())
      ? new Date(raw).toISOString()
      : new Date().toISOString();

  const transportIncidents = dedupeEntities(
      (Array.isArray(rawJson?.transport_incidents) ? rawJson.transport_incidents : [])
        .map((item, idx) => {
          const title = cleanEntityText(item?.title, 180);
          const sourceUrl = resolveUrl(item?.source_url, idx, fallbackUrls);
          if (!title || (!allowUnverified && !sourceUrl)) return null;
          return {
            id: `agent-tr-${idx}-${Date.now()}`,
            title,
            district: normalizeDistrict(item?.district) || defaultDistrict,
            category: ["yol_calismasi", "isale_hatti", "trafik"].includes(item?.category)
              ? item.category
              : "yol_calismasi",
            status: ["devam", "tamamlandı", "uyarı"].includes(item?.status) ? item.status : "devam",
            sourceName:
              typeof item?.source_name === "string" && item.source_name.trim()
                ? item.source_name.trim().slice(0, 80)
                : "Yerel Basın",
            sourceUrl: sourceUrl || "",
            publishedAt: parseIsoDateLocal(item?.published_date),
            confidence: item?.confidence === "medium" ? "medium" : "high",
          };
        })
        .filter(Boolean),
    ).slice(0, 6);

  const energyOutages = dedupeEntities(
    (Array.isArray(rawJson?.energy_outages) ? rawJson.energy_outages : [])
      .map((item, idx) => {
        const summary = cleanEntityText(item?.summary, 200);
        const sourceUrl = resolveUrl(item?.source_url, idx, fallbackUrls);
        if (!summary || (!allowUnverified && !sourceUrl)) return null;
        return {
          id: `agent-en-${idx}-${Date.now()}`,
          district: normalizeDistrict(item?.district) || defaultDistrict,
          neighborhoods:
            typeof item?.neighborhoods === "string" ? item.neighborhoods.trim().slice(0, 120) : "",
          type: item?.type === "ariza" ? "ariza" : "planli",
          status: ["aktif", "planli", "giderildi"].includes(item?.status) ? item.status : "planli",
          summary,
          sourceName:
            typeof item?.source_name === "string" && item.source_name.trim()
              ? item.source_name.trim().slice(0, 80)
              : "ADM Elektrik",
          sourceUrl: sourceUrl || "",
          publishedAt: parseIsoDateLocal(item?.published_date),
          confidence: item?.confidence === "medium" ? "medium" : "high",
        };
      })
      .filter(Boolean),
  ).slice(0, 6);

  const securityEvents = dedupeEntities(
    (Array.isArray(rawJson?.security_events) ? rawJson.security_events : [])
      .map((item, idx) => {
        const title = cleanEntityText(item?.title, 180);
        const sourceUrl = resolveUrl(item?.source_url, idx, fallbackUrls);
        if (!title || (!allowUnverified && !sourceUrl)) return null;
        const mag = item?.magnitude !== undefined && item?.magnitude !== null ? Number(item.magnitude) : null;
        const depth = item?.depth_km !== undefined && item?.depth_km !== null ? Number(item.depth_km) : null;
        return {
          id: `agent-sec-${idx}-${Date.now()}`,
          category: ["deprem", "asayis", "deniz_guvenligi", "trafik_kazasi", "yangin"].includes(
            item?.category
          )
            ? item.category
            : "asayis",
          title,
          district: normalizeDistrict(item?.district) || defaultDistrict,
          magnitude: mag !== null && Number.isFinite(mag) && mag > 0 && mag < 10 ? Math.round(mag * 10) / 10 : null,
          depthKm: depth !== null && Number.isFinite(depth) && depth >= 0 ? Math.round(depth * 10) / 10 : null,
          severity: ["kritik", "yuksek", "normal"].includes(item?.severity) ? item.severity : "normal",
          sourceName:
            typeof item?.source_name === "string" && item.source_name.trim()
              ? item.source_name.trim().slice(0, 80)
              : "AFAD / Yerel Basın",
          sourceUrl: sourceUrl || "",
          publishedAt: parseIsoDateLocal(item?.published_date),
          confidence: item?.confidence === "medium" ? "medium" : "high",
        };
      })
      .filter(Boolean),
  ).slice(0, 8);

  const rawTourism = rawJson?.tourism_metrics;
  let tourismMetrics = null;
  if (rawTourism && typeof rawTourism === "object") {
    const tUrl = resolveUrl(rawTourism.source_url, 0, fallbackUrls);
    const occNum =
      rawTourism.hotel_occupancy_pct !== null && rawTourism.hotel_occupancy_pct !== undefined
        ? Number(rawTourism.hotel_occupancy_pct)
        : NaN;
    const annualTourists =
      typeof rawTourism.annual_tourists === "string" && rawTourism.annual_tourists.trim()
        ? rawTourism.annual_tourists.trim().slice(0, 40)
        : null;
    const airportPassengers =
      typeof rawTourism.airport_passengers === "string" && rawTourism.airport_passengers.trim()
        ? rawTourism.airport_passengers.trim().slice(0, 40)
        : null;
    const districtRates = (Array.isArray(rawTourism.district_rates) ? rawTourism.district_rates : [])
      .map((r, idx) => {
        const rate = Number(r?.occupancy_pct);
        const rUrl = resolveUrl(r?.source_url || tUrl, idx, fallbackUrls);
        if (!r?.district || !Number.isFinite(rate) || rate < 0 || rate > 100) return null;
        if (!allowUnverified && !rUrl) return null;
        return {
          district: String(r.district).trim(),
          occupancyPct: Math.round(rate * 10) / 10,
          sourceName: String(r.source_name || rawTourism.source_name || "TÜRSAB / Yerel Basın").trim(),
          sourceUrl: rUrl || "",
          measuredAt: parseIsoDateLocal(r.published_date || rawTourism.published_date),
        };
      })
      .filter(Boolean)
      .slice(0, 4);
    const headlines = (Array.isArray(rawTourism.headlines) ? rawTourism.headlines : [])
      .map((h, idx) => {
        const hUrl = resolveUrl(h?.source_url || tUrl, idx, fallbackUrls);
        if (!h?.title || (!allowUnverified && !hUrl)) return null;
        return {
          title: String(h.title).trim().slice(0, 160),
          district: normalizeDistrict(h.district) || defaultDistrict,
          sourceName: String(h.source_name || rawTourism.source_name || "Yerel Basın").trim(),
          sourceUrl: hUrl || "",
          publishedAt: parseIsoDateLocal(h.published_date || rawTourism.published_date),
        };
      })
      .filter(Boolean)
      .slice(0, 4);

    if (
      (allowUnverified || tUrl || districtRates.length > 0 || headlines.length > 0) &&
      (Number.isFinite(occNum) ||
        annualTourists !== null ||
        airportPassengers !== null ||
        districtRates.length > 0 ||
        headlines.length > 0)
    ) {
      tourismMetrics = {
        hotelOccupancyPct:
          (allowUnverified || tUrl) && Number.isFinite(occNum) && occNum >= 0 && occNum <= 100
            ? Math.round(occNum * 10) / 10
            : null,
        annualTourists: allowUnverified || tUrl ? annualTourists : null,
        airportPassengers: allowUnverified || tUrl ? airportPassengers : null,
        districtRates,
        headlines,
        sourceName: String(rawTourism.source_name || "TÜRSAB / Yerel Basın").trim(),
        sourceUrl: tUrl || undefined,
        measuredAt: parseIsoDateLocal(rawTourism.published_date),
      };
    }
  }

  const rawEco = rawJson?.economy_updates;
  let economyUpdates = null;
  if (rawEco && typeof rawEco === "object") {
    const eUrl = resolveUrl(rawEco.source_url, 0, fallbackUrls);
    const unemp =
      rawEco.unemployment_rate !== null && rawEco.unemployment_rate !== undefined
        ? Number(rawEco.unemployment_rate)
        : NaN;
    const rawBudgets = Array.isArray(rawEco.municipal_budgets) ? rawEco.municipal_budgets : [];
    const municipalBudgets = rawBudgets
      .map((b, idx) => {
        const institution = typeof b?.institution === "string" ? b.institution.trim().slice(0, 80) : "";
        const amountBn = Number(b?.amount_billion_try ?? b?.amountBillionTry);
        const bUrl = resolveUrl(b?.source_url || eUrl, idx, fallbackUrls);
        if (!institution || !Number.isFinite(amountBn) || amountBn <= 0 || amountBn > 500) return null;
        if (!allowUnverified && !bUrl) return null;
        const yrRaw = b?.year !== null && b?.year !== undefined ? Number(b.year) : NaN;
        const yoyRaw =
          b?.yoy_change_pct !== null && b?.yoy_change_pct !== undefined
            ? Number(b.yoy_change_pct)
            : b?.yoyChangePct !== null && b?.yoyChangePct !== undefined
            ? Number(b.yoyChangePct)
            : NaN;
        const invRaw =
          b?.investment_billion_try !== null && b?.investment_billion_try !== undefined
            ? Number(b.investment_billion_try)
            : b?.investmentBillionTry !== null && b?.investmentBillionTry !== undefined
            ? Number(b.investmentBillionTry)
            : NaN;
        const maxAllowedYear = new Date().getFullYear() + 5;
        return {
          institution,
          amountBillionTry: Math.round(amountBn * 100) / 100,
          year: Number.isFinite(yrRaw) && yrRaw >= 2020 && yrRaw <= maxAllowedYear ? Math.round(yrRaw) : null,
          yoyChangePct:
            Number.isFinite(yoyRaw) && yoyRaw > -100 && yoyRaw < 500
              ? Math.round(yoyRaw * 100) / 100
              : null,
          investmentBillionTry:
            Number.isFinite(invRaw) && invRaw > 0 && invRaw <= amountBn
              ? Math.round(invRaw * 100) / 100
              : null,
          sourceName: String(b?.source_name || rawEco.source_name || "Muğla Büyükşehir / Yerel Basın").trim(),
          sourceUrl: bUrl || "",
          publishedAt: parseIsoDateLocal(b?.published_date || rawEco.published_date),
        };
      })
      .filter(Boolean)
      .slice(0, 12);

    const rawCombined =
      rawEco.combined_total_billion_try !== null && rawEco.combined_total_billion_try !== undefined
        ? Number(rawEco.combined_total_billion_try)
        : NaN;
    const combinedTotalBillionTry =
      (allowUnverified || eUrl || municipalBudgets.length > 0) &&
      Number.isFinite(rawCombined) &&
      rawCombined > 0 &&
      rawCombined < 500
        ? Math.round(rawCombined * 100) / 100
        : null;
    const maxBudgetYear = new Date().getFullYear() + 5;
    const rawBudgetYear =
      rawEco.budget_year !== null && rawEco.budget_year !== undefined ? Number(rawEco.budget_year) : NaN;
    const budgetYear =
      Number.isFinite(rawBudgetYear) && rawBudgetYear >= 2020 && rawBudgetYear <= maxBudgetYear
        ? Math.round(rawBudgetYear)
        : null;
    const rawBudgetYoy =
      rawEco.budget_yoy_change_pct !== null && rawEco.budget_yoy_change_pct !== undefined
        ? Number(rawEco.budget_yoy_change_pct)
        : NaN;
    const budgetYoyChangePct =
      Number.isFinite(rawBudgetYoy) && rawBudgetYoy > -100 && rawBudgetYoy < 500
        ? Math.round(rawBudgetYoy * 100) / 100
        : null;

    const items = (Array.isArray(rawEco.items) ? rawEco.items : [])
      .map((it, idx) => {
        const itUrl = resolveUrl(it?.source_url || eUrl, idx, fallbackUrls);
        if (!it?.title || (!allowUnverified && !itUrl)) return null;
        return {
          id: `agent-eco-${idx}-${Date.now()}`,
          institution: String(it.institution || "Muğla Büyükşehir Belediyesi").trim().slice(0, 80),
          category: ["butce", "ihale", "yatirim", "isgucu"].includes(it.category)
            ? it.category
            : "yatirim",
          title: clipPlain(String(it.title), 180),
          amountLabel:
            typeof it.amount_label === "string" && it.amount_label.trim()
              ? it.amount_label.trim().slice(0, 40)
              : undefined,
          sourceName: String(it.source_name || rawEco.source_name || "Yerel Basın").trim(),
          sourceUrl: itUrl || "",
          publishedAt: parseIsoDateLocal(it.published_date || rawEco.published_date),
        };
      })
      .filter(Boolean)
      .slice(0, 6);
    if (
      (allowUnverified || eUrl || municipalBudgets.length > 0 || items.length > 0) &&
      (Number.isFinite(unemp) ||
        items.length > 0 ||
        municipalBudgets.length > 0 ||
        combinedTotalBillionTry !== null)
    ) {
      economyUpdates = {
        budgetYear,
        combinedTotalBillionTry,
        budgetYoyChangePct,
        municipalBudgets,
        unemploymentRate:
          (allowUnverified || eUrl) && Number.isFinite(unemp) && unemp > 0 && unemp < 60
            ? Math.round(unemp * 10) / 10
            : null,
        unemploymentPeriod:
          typeof rawEco.unemployment_period === "string" && rawEco.unemployment_period.trim()
            ? rawEco.unemployment_period.trim().slice(0, 40)
            : null,
        unemploymentSource:
          typeof rawEco.unemployment_source === "string" && rawEco.unemployment_source.trim()
            ? rawEco.unemployment_source.trim().slice(0, 60)
            : null,
        items,
        sourceName: String(rawEco.source_name || "Muğla Büyükşehir / TÜİK").trim(),
        sourceUrl: eUrl || undefined,
        measuredAt: parseIsoDateLocal(rawEco.published_date),
      };
    }
  }

  const protocolActivities = (
    Array.isArray(rawJson?.protocol_activities) ? rawJson.protocol_activities : []
  )
    .map((item, idx) => {
      const summary = typeof item?.summary === "string" ? item.summary.trim().slice(0, 200) : "";
      const sourceUrl = resolveUrl(item?.source_url, idx, fallbackUrls);
      if ((!item?.actor_name && !item?.actor_title) || !summary || (!allowUnverified && !sourceUrl)) {
        return null;
      }
      return {
        id: `agent-proto-${idx}-${Date.now()}`,
        actorName: String(item.actor_name || "").trim().slice(0, 80),
        actorTitle: String(item.actor_title || "").trim().slice(0, 100),
        category: ["ziyaret", "aciklama", "gorev_degisikligi"].includes(item?.category)
          ? item.category
          : "aciklama",
        summary,
        sourceName: String(item.source_name || "Muğla Valiliği / Yerel Basın").trim().slice(0, 80),
        sourceUrl: sourceUrl || "",
        publishedAt: parseIsoDateLocal(item?.published_date),
      };
    })
    .filter(Boolean)
    .slice(0, 6);

  const hasVerifiedBacking =
    allowUnverified ||
    posts.length > 0 ||
    fallbackUrls.length > 0 ||
    damUpdates.length > 0 ||
    transportIncidents.length > 0 ||
    energyOutages.length > 0 ||
    securityEvents.length > 0 ||
    Boolean(tourismMetrics) ||
    Boolean(economyUpdates) ||
    protocolActivities.length > 0;
  const rawKeywords =
    hasVerifiedBacking && Array.isArray(rawJson?.new_keywords) ? rawJson.new_keywords : [];
  const keywordMap = new Map();

  for (const entry of rawKeywords) {
    const keyword =
      typeof entry === "string"
        ? entry.trim()
        : typeof entry?.keyword === "string"
        ? entry.keyword.trim()
        : "";
    if (keyword.length < 2 || keyword.length > 60) continue;

    const dedupeKey = keyword.toLocaleLowerCase("tr-TR");
    if (keywordMap.has(dedupeKey)) continue;

    const category =
      typeof entry === "object" && VALID_CATEGORIES.has(entry?.category)
        ? entry.category
        : "genel";
    const region =
      typeof entry === "object" && allowedDistricts.has(entry?.district)
        ? entry.district
        : defaultDistrict;

    keywordMap.set(dedupeKey, { keyword, category, region });
  }

  // Gönderilerdeki etiketlerden de eksik olanları sözlüğe ekle
  for (const post of posts) {
    for (const kw of post.keywords) {
      const dedupeKey = kw.toLocaleLowerCase("tr-TR");
      if (!keywordMap.has(dedupeKey) && keywordMap.size < 16) {
        keywordMap.set(dedupeKey, {
          keyword: kw,
          category: post.category,
          region: post.district,
        });
      }
    }
  }

  return {
    posts,
    keywords: Array.from(keywordMap.values()).slice(0, 16),
    alerts,
    damUpdates,
    transportIncidents,
    energyOutages,
    securityEvents,
    tourismMetrics,
    economyUpdates,
    protocolActivities,
    groundingUrls: Array.from(new Set(fallbackUrls)).slice(0, 10),
  };
}

// ──────────────────────────────────────────────────────────────────────────────
// Supabase insert/upsert payload'ları
// ──────────────────────────────────────────────────────────────────────────────

/**
 * Supabase `social_keywords`, `social_posts` ve `alert_events` tablolarına yazılacak
 * tekilleştirilmiş (deduplicated) insert kayıtlarını hazırlar.
 */
export function buildSupabasePayloads({
  findings,
  group,
  existingKeywords = [],
  existingUrls = [],
  systemUserId = null,
  now = new Date(),
  allowDryRun = false,
}) {
  const nowIso = now.toISOString();
  const validGroundingUrls = (findings.groundingUrls || []).filter((u) =>
    isValidExternalSourceUrl(u)
  );
  const existingKwSet = new Set(
    existingKeywords
      .filter((k) => typeof k === "string")
      .map((k) => k.trim().toLocaleLowerCase("tr-TR"))
  );
  const existingUrlSet = new Set(
    existingUrls.filter((u) => typeof u === "string").map((u) => u.trim())
  );

  const postRows = [];
  // Muğla-only relevance filter: reddet Muğla ile ilişkisi olmayan gönderileri
  // (Sabiha Gökçen, Batman Belediyesi, İstanbul vb.) ve içeriğiyle tekrarlanan
  // başlıkları. Bu adım social_posts insert'inden ÖNCE gerçekleşir.
  const seenDedupKeys = new Set();
  const muglaPosts = (findings.posts || []).filter((post) => {
    if (!isMuğlaRelevant(`${post?.title ?? ""} ${post?.content ?? ""}`)) return false;
    const key = contentDedupKey({
      title: post.title,
      content: post.content,
      platform: "web_grounding",
    });
    if (seenDedupKeys.has(key)) return false;
    seenDedupKeys.add(key);
    return true;
  });
  const droppedCount = (findings.posts || []).length - muglaPosts.length;
  if (droppedCount > 0) {
    console.log(
      `[agent-dedupe] Muğla filtresi/dedup: ${muglaPosts.length} uygun, ${droppedCount} Muğla-dışı/tekrarlı başlık atlandı`
    );
  }
  for (const post of muglaPosts) {
    if (!allowDryRun && !isValidExternalSourceUrl(post.url)) continue;
    if (post.url && existingUrlSet.has(post.url)) continue;
    if (post.url) existingUrlSet.add(post.url);

    const coords = DISTRICT_COORDS[post.district] || DISTRICT_COORDS.Menteşe;
    const sentimentScore =
      post.sentiment === "positive" ? 0.65 : post.sentiment === "negative" ? -0.65 : 0.0;

    postRows.push({
      platform: "web_grounding",
      author: post.sourceName,
      content: post.content,
      url: post.url,
      region: post.district,
      sentiment: post.sentiment,
      sentiment_confidence: 0.82,
      sentiment_method: "gemini_autonomous_agent",
      keywords_matched: post.keywords,
      raw_metadata: {
        district: post.district,
        category: post.category,
        sentiment_score: sentimentScore,
        lat: coords.lat,
        lon: coords.lon,
        source_name: post.sourceName,
      },
      published_at: post.publishedAt || nowIso,
      collected_at: nowIso,
      analyzed_at: nowIso,
    });
  }

  const hasVerifiedTopicFindings =
    (findings.damUpdates?.length || 0) > 0 ||
    (findings.transportIncidents?.length || 0) > 0 ||
    (findings.energyOutages?.length || 0) > 0 ||
    (findings.securityEvents?.length || 0) > 0 ||
    (findings.protocolActivities?.length || 0) > 0 ||
    Boolean(findings.tourismMetrics) ||
    Boolean(findings.economyUpdates);
  const canEmitKeywords =
    allowDryRun ||
    postRows.length > 0 ||
    validGroundingUrls.length > 0 ||
    hasVerifiedTopicFindings;
  const keywordRows = [];
  if (canEmitKeywords) {
    for (const item of findings.keywords || []) {
      const key = item.keyword.trim().toLocaleLowerCase("tr-TR");
      if (!key || existingKwSet.has(key)) continue;
      existingKwSet.add(key);

      const row = {
        keyword: item.keyword.trim(),
        category: item.category || "genel",
        region: item.region || group?.districts?.[0] || "Muğla",
        platform: "all",
        is_active: true,
        created_by: AGENT_SOURCE,
      };
      if (systemUserId) {
        row.user_id = systemUserId;
      }
      keywordRows.push(row);
    }
  }

  const alertRows = [];
  for (const alert of findings.alerts || []) {
    if (alert.severity !== "high" && alert.severity !== "critical") continue;
    const verifiedAlertUrl = isValidExternalSourceUrl(alert.sourceUrl)
      ? alert.sourceUrl.trim()
      : validGroundingUrls[0] || null;

    if (!allowDryRun && !verifiedAlertUrl) continue;

    const coords = DISTRICT_COORDS[alert.district] || DISTRICT_COORDS.Menteşe;

    alertRows.push({
      type: alert.type || "field_intel",
      severity: alert.severity,
      title: alert.title,
      body: alert.body || null,
      source: AGENT_SOURCE,
      lat: coords.lat,
      lon: coords.lon,
      metadata: {
        district: alert.district,
        regional_group: group?.id || "A",
        source_url: verifiedAlertUrl,
        verified: Boolean(verifiedAlertUrl),
        grounding_urls: validGroundingUrls,
        collected_at: nowIso,
        // Gerçek olay/yayın tarihi: bülten tazelik filtresi `created_at` yerine bunu kullanır.
        ...(alert.publishedAt ? { published_at: alert.publishedAt } : {}),
      },
      created_at: nowIso,
    });
  }

  // Kritik veya yüksek öncelikli DOĞRULANMIŞ gönderi olup ayrıca alert üretilmemişse 1 özet uyarı ekle
  if (alertRows.length === 0) {
    const urgentPost = (findings.posts || []).find(
      (p) =>
        (p.severity === "critical" || p.severity === "high") &&
        (allowDryRun || isValidExternalSourceUrl(p.url))
    );
    if (urgentPost) {
      const coords = DISTRICT_COORDS[urgentPost.district] || DISTRICT_COORDS.Menteşe;
      alertRows.push({
        type: urgentPost.category || "field_intel",
        severity: urgentPost.severity,
        title: `[${urgentPost.district}] ${urgentPost.title.slice(0, 160)}`,
        body: urgentPost.content.slice(0, 600),
        source: AGENT_SOURCE,
        lat: coords.lat,
        lon: coords.lon,
        metadata: {
          district: urgentPost.district,
          regional_group: group?.id || "A",
          url: urgentPost.url,
          verified: isValidExternalSourceUrl(urgentPost.url),
          collected_at: nowIso,
          ...(urgentPost.publishedAt ? { published_at: urgentPost.publishedAt } : {}),
        },
        created_at: nowIso,
      });
    }
  }

  // 7. Topic-Grounding live_data_cache snapshot'ları (tarayıcılar Realtime ile alır, 0 ek Gemini kotası)
  const cacheRows = [];
  const groundingSources = validGroundingUrls.map((uri) => ({ uri, title: uri }));

  if (findings.damUpdates && findings.damUpdates.length > 0) {
    const updateById = new Map(findings.damUpdates.map((d) => [d.damId, d]));
    const mergedDams = MUGLA_DAM_CAPACITIES.map((base) => {
      const obs = updateById.get(base.id);
      return {
        name: base.name,
        district: base.district,
        capacity_hm3: base.capacity_hm3,
        occupancy_rate: obs ? obs.occupancyRate : null,
        source_name: obs?.sourceName ?? null,
        source_url: obs?.sourceUrl ?? null,
        measured_at: obs?.measuredAt ?? null,
        estimated: !obs,
      };
    });
    const verifiedRates = mergedDams.filter((d) => d.occupancy_rate !== null);
    const avgOcc =
      verifiedRates.length > 0
        ? Math.round(
            verifiedRates.reduce((acc, d) => acc + Number(d.occupancy_rate), 0) /
              verifiedRates.length
          )
        : null;
    const latestDamObs = findings.damUpdates[0];
    cacheRows.push({
      data_type: "dams",
      data: {
        dams: mergedDams,
        avg_occupancy: avgOcc,
        source: latestDamObs.sourceName,
        updated_at: latestDamObs.measuredAt,
      },
      fetched_at: nowIso,
    });
    cacheRows.push({
      data_type: "topic_grounding:environment_dams",
      data: {
        topic: "environment_dams",
        fetchedAt: nowIso,
        damUpdates: findings.damUpdates,
        groundingSources,
      },
      fetched_at: nowIso,
    });
  }

  if (findings.transportIncidents && findings.transportIncidents.length > 0) {
    cacheRows.push({
      data_type: "topic_grounding:transport_infra",
      data: {
        topic: "transport_infra",
        fetchedAt: nowIso,
        transportIncidents: findings.transportIncidents,
        groundingSources,
      },
      fetched_at: nowIso,
    });
  }

  if (findings.energyOutages && findings.energyOutages.length > 0) {
    cacheRows.push({
      data_type: "topic_grounding:energy_outages",
      data: {
        topic: "energy_outages",
        fetchedAt: nowIso,
        energyOutages: findings.energyOutages,
        groundingSources,
      },
      fetched_at: nowIso,
    });
  }

  if (findings.securityEvents && findings.securityEvents.length > 0) {
    cacheRows.push({
      data_type: "topic_grounding:security_quakes",
      data: {
        topic: "security_quakes",
        fetchedAt: nowIso,
        securityEvents: findings.securityEvents,
        groundingSources,
      },
      fetched_at: nowIso,
    });
  }

  if (findings.tourismMetrics) {
    cacheRows.push({
      data_type: "topic_grounding:tourism_occupancy",
      data: {
        topic: "tourism_occupancy",
        fetchedAt: nowIso,
        tourismMetrics: findings.tourismMetrics,
        groundingSources,
      },
      fetched_at: nowIso,
    });
  }

  if (findings.economyUpdates) {
    cacheRows.push({
      data_type: "topic_grounding:economy_budget",
      data: {
        topic: "economy_budget",
        fetchedAt: nowIso,
        economyUpdates: findings.economyUpdates,
        groundingSources,
      },
      fetched_at: nowIso,
    });
  }

  if (findings.protocolActivities && findings.protocolActivities.length > 0) {
    cacheRows.push({
      data_type: "topic_grounding:protocol_activity",
      data: {
        topic: "protocol_activity",
        fetchedAt: nowIso,
        protocolActivities: findings.protocolActivities,
        groundingSources,
      },
      fetched_at: nowIso,
    });
  }

  return { keywordRows, postRows, alertRows, cacheRows };
}

// ──────────────────────────────────────────────────────────────────────────────
// Sosyal gönderi sinyalleri
// ──────────────────────────────────────────────────────────────────────────────

/**
 * Supabase `social_posts` tablosundaki mevcut doğrulanmış gönderilerden
 * 13 ilçe yoğunluğu, kategori dağılımı, acil uyarı sinyalleri ve protokol değişikliklerini çıkarır.
 */
export function extractSignalsFromSocialPosts(recentSocialPosts = [], now = new Date()) {
  const posts = Array.isArray(recentSocialPosts) ? recentSocialPosts : [];
  const socialCutoffMs = Date.parse(getFreshnessCutoffIso(now));
  const districtCounts = {};
  const categoryCounts = {
    ekonomi: 0,
    cevre: 0,
    turizm: 0,
    ulasim: 0,
    sosyal: 0,
    guvenlik: 0,
    enerji: 0,
    protokol: 0,
  };
  let positiveCount = 0;
  let negativeCount = 0;
  let neutralCount = 0;
  let freshPostCount = 0;

  const urgentAlertCandidates = [];
  const securityHighlights = [];
  const energyHighlights = [];
  const tourismHighlights = [];
  const economyHighlights = [];

  for (const d of VERIFIED_DISTRICTS_SEED) {
    districtCounts[d.slug] = { id: d.id, slug: d.slug, name: d.name, total: 0, negative: 0, positive: 0 };
  }

  for (const post of posts) {
    const content = String(post?.content || "").trim();
    if (!content) continue;

    // Tazelik: haberin GERÇEK yayın tarihi (`published_at`) 48 saatten eskiyse bu gönderi
    // ne ilçe/kategori sayımına, ne basın köprüsüne, ne de acil uyarıya girer.
    // `collected_at` yalnızca yayın tarihi yoksa yedek olarak kullanılır.
    const pubRaw = post?.published_at || post?.collected_at;
    let publishedAt = now.toISOString();
    if (typeof pubRaw === "string" && pubRaw.trim()) {
      const pubMs = Date.parse(pubRaw.trim());
      if (Number.isFinite(pubMs)) {
        if (pubMs < socialCutoffMs) continue;
        publishedAt = new Date(pubMs).toISOString();
      }
    }
    freshPostCount += 1;

    const norm = normalizeTextForMatch(content);
    const sentiment = String(post?.sentiment || "neutral").toLowerCase();
    if (sentiment === "positive") positiveCount += 1;
    else if (sentiment === "negative") negativeCount += 1;
    else neutralCount += 1;

    // İlçe eşleştirme (gerçek `social_posts.region` + `raw_metadata` + `keywords_matched` + `content`)
    const metaObj =
      post?.raw_metadata && typeof post.raw_metadata === "object" ? post.raw_metadata : {};
    const kwText = Array.isArray(post?.keywords_matched) ? post.keywords_matched.join(" ") : "";
    const rawRegion = normalizeTextForMatch(
      post?.region || metaObj.district || post?.district || ""
    );
    let matchedDistrict = VERIFIED_DISTRICTS_SEED.find(
      (d) => rawRegion === d.slug || rawRegion.includes(normalizeTextForMatch(d.name))
    );
    if (!matchedDistrict) {
      const combinedText = `${norm} ${normalizeTextForMatch(kwText)}`;
      matchedDistrict = VERIFIED_DISTRICTS_SEED.find((d) =>
        combinedText.includes(normalizeTextForMatch(d.name))
      );
    }
    if (matchedDistrict) {
      districtCounts[matchedDistrict.slug].total += 1;
      if (sentiment === "negative") districtCounts[matchedDistrict.slug].negative += 1;
      if (sentiment === "positive") districtCounts[matchedDistrict.slug].positive += 1;
    }

    // Kategori sınıflandırması (`raw_metadata.category`, `keywords_matched` ve `content`)
    const cat = normalizeTextForMatch(
      metaObj.category || post?.category || kwText
    );
    const postDistrictName =
      matchedDistrict?.name || post?.region || metaObj.district || "Muğla";
    const postUrl = sanitizeHttpUrl(post?.url);

    if (cat.includes("ekonom") || /butce|ihale|belediye.*milyar|yatirim/.test(norm)) {
      categoryCounts.ekonomi += 1;
      if (economyHighlights.length < 5) {
        economyHighlights.push({
          title: content.slice(0, 140),
          district: postDistrictName,
          sourceName: post?.author || post?.platform || "Sosyal / Basın",
          sourceUrl: postUrl,
          publishedAt,
        });
      }
    }
    if (cat.includes("cevre") || /baraj|muski|su kesinti|yangin|orman|hava kalite/.test(norm)) {
      categoryCounts.cevre += 1;
    }
    if (cat.includes("turizm") || /turist|otel|doluluk|dalaman havalimani|milas bodrum/.test(norm)) {
      categoryCounts.turizm += 1;
      if (tourismHighlights.length < 5) {
        tourismHighlights.push({
          title: content.slice(0, 140),
          district: postDistrictName,
          sourceName: post?.author || post?.platform || "Sosyal / Basın",
          sourceUrl: postUrl,
          publishedAt,
        });
      }
    }
    if (cat.includes("ulasim") || /trafik|kaza|karayol|muttas|feribot|yol calisma/.test(norm)) {
      categoryCounts.ulasim += 1;
    }
    if (cat.includes("guvenlik") || /deprem|afad|kandilli|jandarma|emniyet|asayis|operasyon/.test(norm)) {
      categoryCounts.guvenlik += 1;
      if (securityHighlights.length < 6) {
        securityHighlights.push({
          title: content.slice(0, 140),
          district: postDistrictName,
          sourceName: post?.author || post?.platform || "Sosyal / Basın",
          sourceUrl: postUrl,
          publishedAt,
        });
      }
    }
    if (cat.includes("enerji") || /adm elektrik|aydem|elektrik kesinti|trafo|dogalgaz/.test(norm)) {
      categoryCounts.enerji += 1;
      if (energyHighlights.length < 6) {
        energyHighlights.push({
          title: content.slice(0, 140),
          district: postDistrictName,
          sourceName: post?.author || post?.platform || "ADM / Yerel Basın",
          sourceUrl: postUrl,
          publishedAt,
        });
      }
    }
    if (cat.includes("protokol") || /vali|kaymakam|kararname|atama|belediye baskani/.test(norm)) {
      categoryCounts.protokol += 1;
    }
    categoryCounts.sosyal += 1;

    // Acil kesinti / deprem / yangın uyarı sinyalleri (exact alert_events 9 sütun)
    const isUrgentQuake = /deprem|afad|kandilli/.test(norm) && /\b[3-7][.,][0-9]\b/.test(content);
    const isUrgentOutage =
      /(adm elektrik|aydem|muski).*(kesinti|ariza)|planli elektrik kesintisi|ana isale hatti/.test(
        norm
      );
    const isUrgentFireOrStorm = /(orman yangini|yangin cikti|sel baskini|firtina uyari|yol kapandi)/.test(
      norm
    );

    if ((isUrgentQuake || isUrgentOutage || isUrgentFireOrStorm) && urgentAlertCandidates.length < 6) {
      const alertType = isUrgentQuake
        ? "deprem"
        : isUrgentOutage
          ? "kesinti"
          : "acil_durum";
      const severity = isUrgentQuake || isUrgentFireOrStorm ? "high" : "medium";
      urgentAlertCandidates.push({
        type: alertType,
        severity,
        title: `[${postDistrictName}] ${clipPlain(content, 110)}`,
        body: clipPlain(content, 280),
        source: AGENT_SOURCE,
        lat: matchedDistrict?.lat ?? 37.2153,
        lon: matchedDistrict?.lng ?? 28.3636,
        metadata: {
          district: postDistrictName,
          source_url: postUrl,
          origin: "social_posts_bridge",
          published_at: publishedAt,
        },
        created_at: now.toISOString(),
      });
    }
  }

  return {
    totalPostsAnalyzed: freshPostCount,
    positiveCount,
    negativeCount,
    neutralCount,
    districtCounts,
    categoryCounts,
    urgentAlertCandidates,
    securityHighlights,
    energyHighlights,
    tourismHighlights,
    economyHighlights,
  };
}

// ──────────────────────────────────────────────────────────────────────────────
// 7-Tablolu Supabase Yazım Köprüsü (monitor_data, districts, protocol_members,
// protocol_changes, alert_events, ai_summaries, live_data_cache)
// ──────────────────────────────────────────────────────────────────────────────

/**
 * 7 çekirdek Supabase tablosunun (`monitor_data`, `districts`, `protocol_members`,
 * `protocol_changes`, `alert_events`, `ai_summaries`, `live_data_cache`) tamamı için
 * canlı şemayla birebir uyumlu upsert/insert payload'larını üretir.
 */
export function buildBridgeTablePayloads({
  findings,
  group,
  recentSocialPosts = [],
  existingAlertTitles = [],
  existingAlertRows = [],
  validatedAlertRows = [],
  existingProtocolChangesCount = 0,
  existingDistrictRows = [],
  now = new Date(),
}) {
  const isoNow = now.toISOString();
  const dateOnly = isoNow.slice(0, 10);
  const currentYear = now.getFullYear();
  const nextYear = currentYear + 1;
  const signals = extractSignalsFromSocialPosts(recentSocialPosts, now);

  // 1. districts — `districts.id` INTEGER tipindedir; ASLA metin id ("mentese" vb.) gönderilmez.
  // Mevcut `id, name` kayıtları eşleşirse kendi sayısal id'siyle güncellenir;
  // yoksa `id` alanı gönderilmeden yalnızca `name, lat, lng` eklenir (sequence yoksa 1..13 sayısal id yedeği hazır tutulur).
  const existingDistrictIdByName = new Map();
  const usedNumericIds = new Set();
  for (const row of Array.isArray(existingDistrictRows) ? existingDistrictRows : []) {
    const parsedId = Number(row?.id);
    if (Number.isInteger(parsedId) && parsedId > 0) {
      usedNumericIds.add(parsedId);
      const normName = normalizeTextForMatch(row?.name);
      if (normName) {
        existingDistrictIdByName.set(normName, parsedId);
      }
    }
  }

  let nextFallbackId = 1;
  const takeUnusedNumericId = (preferredId) => {
    if (Number.isInteger(preferredId) && preferredId > 0 && !usedNumericIds.has(preferredId)) {
      usedNumericIds.add(preferredId);
      return preferredId;
    }
    while (usedNumericIds.has(nextFallbackId)) {
      nextFallbackId += 1;
    }
    usedNumericIds.add(nextFallbackId);
    return nextFallbackId;
  };

  const districtsUpdateRows = [];
  const districtsInsertRows = [];
  const districtsInsertWithNumericIdFallback = [];

  for (const d of VERIFIED_DISTRICTS_SEED) {
    const matchedNumericId = existingDistrictIdByName.get(normalizeTextForMatch(d.name));
    if (typeof matchedNumericId === "number" && Number.isInteger(matchedNumericId)) {
      districtsUpdateRows.push({
        id: matchedNumericId,
        name: d.name,
        lat: d.lat,
        lng: d.lng,
      });
    } else {
      districtsInsertRows.push({
        name: d.name,
        lat: d.lat,
        lng: d.lng,
      });
      districtsInsertWithNumericIdFallback.push({
        id: takeUnusedNumericId(d.id),
        name: d.name,
        lat: d.lat,
        lng: d.lng,
      });
    }
  }

  const districtsRows = [...districtsUpdateRows, ...districtsInsertRows];

  // 2. protocol_members & protocol_changes
  const activeProtocolMap = new Map(
    VERIFIED_PROTOCOL_MEMBERS_SEED.map((m) => [
      normalizeTextForMatch(m.unvan),
      {
        id: deterministicUuid("protocol_member", m.unvan),
        isim: m.isim,
        unvan: m.unvan,
        kategori: m.kategori,
        telefon: m.telefon,
        faks: m.faks,
        district: m.district,
        updated_at: isoNow,
      },
    ])
  );

  const protocolChangeRows = [];

  // Başlangıç tohum kaydı: protocol_changes boşsa doğrulanmış Muğla Valisi Seddar YAVUZ atamasını kaydet
  if (existingProtocolChangesCount === 0) {
    protocolChangeRows.push({
      id: deterministicUuid("protocol_change", "mugla-valisi-seddar-yavuz-2026-398"),
      change_type: "updated",
      unvan: "Muğla Valisi",
      isim_old: "İdris AKBIYIK",
      isim_new: "Seddar YAVUZ",
      detail:
        "25 Kasım 2026 tarihli 2026/398 sayılı Cumhurbaşkanlığı Atama Kararnamesi ile Muğla Valiliğine Seddar YAVUZ atanmıştır (Resmi Gazete).",
      scraped_at: isoNow,
    });
  }

  // Gemini grounding üzerinden yeni bir görev değişikliği yakalandıysa protocol_members + protocol_changes'e işle
  const protoActivities = Array.isArray(findings?.protocolActivities)
    ? findings.protocolActivities
    : [];
  for (const act of protoActivities) {
    if (act?.category === "gorev_degisikligi" && act.actorName && act.actorTitle) {
      const normTitle = normalizeTextForMatch(act.actorTitle);
      const existingMember =
        activeProtocolMap.get(normTitle) ||
        (normTitle === "vali" ? activeProtocolMap.get(normalizeTextForMatch("Muğla Valisi")) : null);
      const oldName = existingMember ? existingMember.isim : null;
      const canonicalTitle = existingMember ? existingMember.unvan : act.actorTitle;
      const memberId = deterministicUuid("protocol_member", canonicalTitle);

      activeProtocolMap.set(normalizeTextForMatch(canonicalTitle), {
        id: memberId,
        isim: act.actorName,
        unvan: canonicalTitle,
        kategori: existingMember?.kategori || "Mülki İdare / Protokol",
        telefon: existingMember?.telefon || "",
        faks: existingMember?.faks || "",
        district: existingMember?.district || "Menteşe",
        updated_at: isoNow,
      });

      protocolChangeRows.push({
        id: deterministicUuid(
          "protocol_change",
          `${canonicalTitle}::${act.actorName}::${dateOnly}`
        ),
        change_type: oldName ? "updated" : "added",
        unvan: canonicalTitle,
        isim_old: oldName && oldName !== act.actorName ? oldName : null,
        isim_new: act.actorName,
        detail: `${act.summary} (${act.sourceName || "Resmi Kaynak"})`.slice(0, 400),
        scraped_at: act.publishedAt || isoNow,
      });
    }
  }

  const protocolMemberRows = Array.from(activeProtocolMap.values());

  // 3. alert_events (sosyal gönderilerden türetilen acil uyarılar; mevcut başlıklarla tekilleştirilir)
  const seenAlertTitles = new Set(
    (Array.isArray(existingAlertTitles) ? existingAlertTitles : []).map((t) =>
      normalizeTextForMatch(t).slice(0, 80)
    )
  );
  const derivedAlertRows = [];
  for (const cand of signals.urgentAlertCandidates) {
    const key = normalizeTextForMatch(cand.title).slice(0, 80);
    if (!key || seenAlertTitles.has(key)) continue;
    seenAlertTitles.add(key);
    derivedAlertRows.push(cand);
  }

  // 4. live_data_cache temel sektörel önbellekleri (8 baraj, turizm, güvenlik, enerji, ekonomi, protokol)
  const damUpdatesById = new Map();
  for (const du of findings?.damUpdates || []) {
    damUpdatesById.set(normalizeTextForMatch(du.damName), du);
  }
  const mergedDamsList = OFFICIAL_MUGLA_DAMS_SEED.map((dam) => {
    const matched =
      damUpdatesById.get(normalizeTextForMatch(dam.name)) ||
      Array.from(damUpdatesById.entries()).find(([k]) => k.includes(dam.id))?.[1];
    return {
      id: dam.id,
      name: dam.name,
      district: dam.district,
      purpose: dam.purpose,
      occupancyRate: matched?.occupancyRate ?? null,
      sourceName: matched?.sourceName || "DSİ / MUSKİ / Wikipedia doğrulamalı envanter",
      sourceUrl: matched?.sourceUrl || null,
      measuredAt: matched?.measuredAt || null,
      verified: Boolean(matched && matched.occupancyRate !== null),
    };
  });
  const verifiedDamRates = mergedDamsList
    .map((d) => d.occupancyRate)
    .filter((v) => typeof v === "number" && Number.isFinite(v));
  const avgDamOccupancy =
    verifiedDamRates.length > 0
      ? Math.round((verifiedDamRates.reduce((a, b) => a + b, 0) / verifiedDamRates.length) * 10) / 10
      : null;

  const expiresIn12h = new Date(now.getTime() + 12 * 3600_000).toISOString();
  const ecoBudgetTotal = findings?.economyUpdates?.combinedTotalBillionTry ?? 44.8;
  const ecoBudgetYear = findings?.economyUpdates?.budgetYear ?? currentYear;
  const activeGovernor =
    protocolMemberRows.find((m) => normalizeTextForMatch(m.unvan) === "mugla valisi")?.isim ||
    "Seddar YAVUZ";

  const baselineCacheRows = [
    {
      data_type: "dams",
      data: {
        dams: mergedDamsList,
        damCount: mergedDamsList.length,
        avgOccupancy: avgDamOccupancy,
        verifiedCount: verifiedDamRates.length,
        updatedAt: isoNow,
      },
      fetched_at: isoNow,
      expires_at: expiresIn12h,
      source: AGENT_SOURCE,
      error: null,
    },
    {
      data_type: "tourism",
      data: {
        hotelOccupancyPct: findings?.tourismMetrics?.hotelOccupancyPct ?? null,
        annualTourists: findings?.tourismMetrics?.annualTourists ?? null,
        airportPassengers: findings?.tourismMetrics?.airportPassengers ?? null,
        districtRates: findings?.tourismMetrics?.districtRates ?? [],
        headlines:
          findings?.tourismMetrics?.headlines?.length > 0
            ? findings.tourismMetrics.headlines
            : signals.tourismHighlights,
        yearRange: `${currentYear}-${nextYear}`,
        updatedAt: isoNow,
      },
      fetched_at: isoNow,
      expires_at: expiresIn12h,
      source: AGENT_SOURCE,
      error: null,
    },
    {
      data_type: "security",
      data: {
        events:
          findings?.securityEvents?.length > 0
            ? findings.securityEvents
            : signals.securityHighlights,
        activeAlertCount: derivedAlertRows.length + (findings?.alerts?.length ?? 0),
        monitoredDistricts: VERIFIED_DISTRICTS_SEED.length,
        updatedAt: isoNow,
      },
      fetched_at: isoNow,
      expires_at: expiresIn12h,
      source: AGENT_SOURCE,
      error: null,
    },
    {
      data_type: "energy",
      data: {
        outages:
          findings?.energyOutages?.length > 0
            ? findings.energyOutages
            : signals.energyHighlights,
        activeOutageCount:
          findings?.energyOutages?.length || signals.energyHighlights.length,
        provider: "ADM Elektrik Dağıtım",
        updatedAt: isoNow,
      },
      fetched_at: isoNow,
      expires_at: expiresIn12h,
      source: AGENT_SOURCE,
      error: null,
    },
    {
      data_type: "economy",
      data: {
        budgetYear: ecoBudgetYear,
        combinedTotalBillionTry: ecoBudgetTotal,
        budgetYoyChangePct: findings?.economyUpdates?.budgetYoyChangePct ?? 30.35,
        municipalBudgets:
          findings?.economyUpdates?.municipalBudgets?.length > 0
            ? findings.economyUpdates.municipalBudgets
            : [
                { institution: "Muğla Büyükşehir Belediyesi", amountBillionTry: 24.3, year: currentYear },
                { institution: "MUSKİ Genel Müdürlüğü", amountBillionTry: 20.5, year: currentYear },
                { institution: "MUTTAŞ", amountBillionTry: 1.12, year: currentYear },
              ],
        highlights:
          findings?.economyUpdates?.items?.length > 0
            ? findings.economyUpdates.items
            : signals.economyHighlights,
        updatedAt: isoNow,
      },
      fetched_at: isoNow,
      expires_at: expiresIn12h,
      source: AGENT_SOURCE,
      error: null,
    },
    {
      data_type: "protocol",
      data: {
        governor: activeGovernor,
        memberCount: protocolMemberRows.length,
        recentChangesCount: protocolChangeRows.length,
        activities: protoActivities,
        updatedAt: isoNow,
      },
      fetched_at: isoNow,
      expires_at: expiresIn12h,
      source: AGENT_SOURCE,
      error: null,
    },
  ];

  // 5. monitor_data — YALNIZCA canlı sütunlar: (source, district_name, content, sentiment, category, created_at)
  const totalPopulation = Object.values(VERIFIED_DISTRICT_POPULATIONS).reduce(
    (sum, pop) => sum + pop,
    0
  );
  const topActiveDistricts = Object.values(signals.districtCounts)
    .sort((a, b) => b.total - a.total)
    .slice(0, 5);
  const overallSentiment =
    signals.negativeCount > signals.positiveCount
      ? "negative"
      : signals.positiveCount > signals.negativeCount
        ? "positive"
        : "neutral";

  // monitor_data_district_name_fkey uyumu: yalnızca districts tablosundaki gerçek ilçe adları kullanılır
  const validDistrictNamesForMonitor = [
    ...(Array.isArray(existingDistrictRows)
      ? existingDistrictRows.map((r) => String(r?.name || "").trim()).filter(Boolean)
      : []),
    ...VERIFIED_DISTRICTS_SEED.map((d) => d.name),
  ];

  const makeMonitorRow = ({
    tabKey,
    title,
    districtName = DEFAULT_PROVINCIAL_DISTRICT_NAME,
    sentiment = "neutral",
    summary,
    metrics,
  }) => ({
    // varchar(20) sütunları: en fazla 20 karakter kısa sabit kodlar + geçerli districts.name FK eşleşmesi
    source: clampVarchar20(MONITOR_DATA_SOURCE, "otonom-ajan"),
    district_name: resolveValidDistrictName(districtName, validDistrictNamesForMonitor),
    category: clampVarchar20(tabKey, "genel"),
    sentiment: clampVarchar20(sentiment, "neutral"),
    // Uzun metin ve yapılandırılmış JSON yalnızca `text` tipindeki `content` sütununa yazılır
    content: JSON.stringify({
      tabKey,
      title,
      summary,
      metrics,
      updatedAt: isoNow,
    }),
    created_at: isoNow,
  });

  const monitorDataRows = [
    makeMonitorRow({
      tabKey: "genel",
      title: "Genel Bakış",
      sentiment: overallSentiment,
      metrics: {
        totalPopulation,
        districtCount: VERIFIED_DISTRICTS_SEED.length,
        socialPostsAnalyzed: signals.totalPostsAnalyzed,
        activeGovernor,
        combinedBudgetBillionTry: ecoBudgetTotal,
        avgDamOccupancyPct: avgDamOccupancy,
        hotelOccupancyPct: findings?.tourismMetrics?.hotelOccupancyPct ?? null,
        activeAlertCount: derivedAlertRows.length + (findings?.alerts?.length ?? 0),
        scanGroup: group.id,
        scanYear: currentYear,
      },
      summary: `Muğla geneli izleniyor: ${VERIFIED_DISTRICTS_SEED.length} ilçe, ${totalPopulation.toLocaleString("tr-TR")} nüfus.`,
    }),
    makeMonitorRow({
      tabKey: "diyagram",
      title: "Şehir Ağı Diyagramı",
      metrics: {
        districtNodes: VERIFIED_DISTRICTS_SEED.length,
        protocolNodes: protocolMemberRows.length,
        damNodes: OFFICIAL_MUGLA_DAMS_SEED.length,
        topActiveDistricts,
      },
      summary: `Muğla şehir ağı: ${VERIFIED_DISTRICTS_SEED.length} ilçe, protokol ve baraj kayıtları izleniyor.`,
    }),
    makeMonitorRow({
      tabKey: "ekonomi",
      title: "Ekonomi & Bütçe",
      sentiment: "positive",
      metrics: {
        budgetYear: ecoBudgetYear,
        combinedTotalBillionTry: ecoBudgetTotal,
        budgetYoyChangePct: findings?.economyUpdates?.budgetYoyChangePct ?? 30.35,
        municipalBudgetsCount: findings?.economyUpdates?.municipalBudgets?.length || 3,
        socialMentions: signals.categoryCounts.ekonomi,
        // Statik bütçe satırı yerine yalnızca bu turda doğrulanan yeni gelişmelerin gösterilmesi için:
        economyUpdates: findings?.economyUpdates ?? null,
      },
      summary: `Yerel yönetim bütçesi ${ecoBudgetTotal} Milyar ₺ (${ecoBudgetYear}).`,
    }),
    makeMonitorRow({
      tabKey: "cevre",
      title: "Çevre & Barajlar",
      metrics: {
        damCount: OFFICIAL_MUGLA_DAMS_SEED.length,
        verifiedDamCount: verifiedDamRates.length,
        avgOccupancyPct: avgDamOccupancy,
        socialMentions: signals.categoryCounts.cevre,
      },
      summary: `${avgDamOccupancy !== null ? `Baraj doluluğu ortalama %${avgDamOccupancy}; ` : ""}${verifiedDamRates.length} barajda güncel ölçüm doğrulandı.`,
    }),
    makeMonitorRow({
      tabKey: "turizm",
      title: "Turizm & Konaklama",
      metrics: {
        hotelOccupancyPct: findings?.tourismMetrics?.hotelOccupancyPct ?? null,
        annualTourists: findings?.tourismMetrics?.annualTourists ?? null,
        airportPassengers: findings?.tourismMetrics?.airportPassengers ?? null,
        headlinesCount:
          findings?.tourismMetrics?.headlines?.length || signals.tourismHighlights.length,
        socialMentions: signals.categoryCounts.turizm,
      },
      summary: `Turizm ve konaklama verileri (${currentYear}/${nextYear}) güncellendi.`,
    }),
    makeMonitorRow({
      tabKey: "ulasim",
      title: "Ulaşım & Altyapı",
      metrics: {
        monitoredDistricts: VERIFIED_DISTRICTS_SEED.length,
        activeIncidentsCount: findings?.transportIncidents?.length ?? 0,
        socialMentions: signals.categoryCounts.ulasim,
      },
      summary: `13 ilçede trafik ve altyapı akışı izleniyor${(findings?.transportIncidents?.length ?? 0) > 0 ? `; ${findings?.transportIncidents?.length} aktif yol/altyapı bildirimi` : ""}.`,
    }),
    makeMonitorRow({
      tabKey: "sosyal",
      title: "Sosyal İstihbarat",
      sentiment: overallSentiment,
      metrics: {
        postsAnalyzed: signals.totalPostsAnalyzed,
        positiveCount: signals.positiveCount,
        negativeCount: signals.negativeCount,
        neutralCount: signals.neutralCount,
        topActiveDistricts,
      },
      summary: `Muğla geneli sosyal akış ve yerel basın düzenli olarak izleniyor.`,
    }),
    makeMonitorRow({
      tabKey: "guvenlik",
      title: "Güvenlik & Asayiş",
      sentiment:
        derivedAlertRows.length + (findings?.alerts?.length ?? 0) > 0 ? "negative" : "neutral",
      metrics: {
        eventsCount: findings?.securityEvents?.length || signals.securityHighlights.length,
        urgentAlertsCount: derivedAlertRows.length + (findings?.alerts?.length ?? 0),
        socialMentions: signals.categoryCounts.guvenlik,
      },
      summary: `Güvenlik, asayiş ve deprem akışı izleniyor${derivedAlertRows.length + (findings?.alerts?.length ?? 0) > 0 ? `; ${derivedAlertRows.length + (findings?.alerts?.length ?? 0)} güncel acil uyarı` : ""}.`,
    }),
    makeMonitorRow({
      tabKey: "enerji",
      title: "Enerji & Kesintiler",
      sentiment:
        (findings?.energyOutages?.length || signals.energyHighlights.length) > 0
          ? "negative"
          : "neutral",
      metrics: {
        activeOutagesCount: findings?.energyOutages?.length || signals.energyHighlights.length,
        provider: "ADM Elektrik",
        socialMentions: signals.categoryCounts.enerji,
      },
      summary: `${(findings?.energyOutages?.length || signals.energyHighlights.length) > 0 ? `ADM Elektrik: ${findings?.energyOutages?.length || signals.energyHighlights.length} aktif kesinti bildirimi` : "ADM Elektrik kesinti bildirimi bulunmuyor"}.`,
    }),
    makeMonitorRow({
      tabKey: "protokol",
      title: "Muğla Protokol",
      metrics: {
        governor: activeGovernor,
        memberCount: protocolMemberRows.length,
        changesRecorded: protocolChangeRows.length,
        activitiesCount: protoActivities.length,
      },
      summary: `Muğla Valisi ${activeGovernor}; protokol ve atama değişiklikleri izleniyor.`,
    }),
    makeMonitorRow({
      tabKey: "ilceler",
      title: "İlçeler (13 İlçe)",
      districtName: group.districts?.[0] || DEFAULT_PROVINCIAL_DISTRICT_NAME,
      metrics: {
        districtCount: VERIFIED_DISTRICTS_SEED.length,
        totalPopulation,
        activeGroup: group.id,
        activeGroupDistricts: group.districts,
        districtCounts: signals.districtCounts,
      },
      summary: `13 ilçe izleniyor; bu turda ${group.districts.join(", ")} önceliklendirildi.`,
    }),
  ];

  // 6. ai_summaries (günlük şehir özeti — onConflict: "type,date")
  // Editoryal kural: duygu ortalaması, sıçrama çarpanı, "N başlık incelendi" gibi
  // ham telemetri/sayım satırları YASAK; yalnızca doğrulanmış, vatandaşa dönük bilgi yazılır.
  const topDistrictNames =
    topActiveDistricts.length > 0 && topActiveDistricts[0].total > 0
      ? topActiveDistricts
          .filter((d) => d.total > 0)
          .slice(0, 3)
          .map((d) => d.name)
          .join(", ")
      : group.districts.join(", ");

  // Günün Özeti, bültenin `Güncel Uyarılar` bölümüyle AYNI DOĞRULANMIŞ uyarı kümesini kullanır.
  // Ham `findings.alerts` KULLANILMAZ; yalnızca kalıcılığa giden doğrulanmış payload satırları
  // (`validatedAlertRows`) + sosyal gönderilerden türetilen uyarılar + mevcut DB kayıtları
  // dikkate alınır. Böylece reddedilen orta-şiddetli ya da doğrulanmamış bulgular `Günün
  // Özeti`ne asla sızmaz. Yayın zaman damgaları (`metadata.published_at`) korunur.
  const groupDistrictSet = new Set((group?.districts ?? []).map((d) => normalizeTextForMatch(d)));
  const provinceLevelKey = normalizeTextForMatch(DEFAULT_PROVINCE_FALLBACK_NAME);
  const isAlertInGroupScope = (alert) => {
    const districtKey = normalizeTextForMatch(extractAlertDistrict(alert));
    return groupDistrictSet.has(districtKey) || districtKey === provinceLevelKey;
  };

  const effectiveAlertRows = [
    ...(Array.isArray(existingAlertRows) ? existingAlertRows : []),
    ...derivedAlertRows,
    ...(Array.isArray(validatedAlertRows) ? validatedAlertRows : []),
  ].filter(isAlertInGroupScope);

  // Teslimatta kullanılan kümeyle birebir aynı: 48 saat tazelik + en yeni → en eski sıralama,
  // ardından sınır. Yeni kabul edilen uyarılar eski depo satırları tarafından dışarı itilmez.
  const visibleAlertItems = extractStructuredAlerts(
    sortRowsByRecency(
      filterRowsByFreshness(effectiveAlertRows, ALERT_RECENCY_FIELDS, now),
      ALERT_RECENCY_FIELDS
    ),
    SUMMARY_VISIBLE_ALERT_LIMIT
  );
  // Bültenin `Güncel Uyarılar (6)` sınırıyla hizalı gerçek görünür uyarı toplamı.
  const visibleAlertTotal = visibleAlertItems.length;

  const activeIncidentTotal = findings?.transportIncidents?.length ?? 0;
  const activeOutageTotal = findings?.energyOutages?.length || signals.energyHighlights.length;

  const sentenceCase = (value) => {
    const text = String(value ?? "").trim();
    if (!text) return "";
    return text.charAt(0).toLocaleUpperCase("tr-TR") + text.slice(1);
  };
  const clampSummarySentence = (value, max = 130) =>
    truncateAtBoundary(String(value ?? ""), max, { preferSentence: false });

  // Meteorolojik/fırtına, trafik sıçraması ve ADM kesintisi gibi gerçek taze başlıklar
  // gazeteci üslubuyla tek cümleye sıkıştırılır (genel "izleniyor" kalıbı yerine).
  const alertClauses = visibleAlertItems
    .slice(0, 3)
    .map((item) => item.headline)
    .filter(Boolean)
    .map((headline) => sentenceCase(clampSummarySentence(headline, 120)));

  const transportHeadline = (findings?.transportIncidents ?? []).find((r) => r?.title)?.title || "";
  const energyHeadline =
    (findings?.energyOutages ?? []).find((r) => r?.summary)?.summary || "";

  // Statik "Yerel yönetim bütçesi 44.8 Milyar ₺ (2026)" satırı her gün tekrarlandığı için YASAK.
  // Yalnızca bu turda doğrulanan gerçekten yeni bir ekonomi gelişmesi (bütçe/ihale/yatırım) varsa onu yaz.
  const freshEconomyItem = (findings?.economyUpdates?.items ?? []).find(
    (item) => item && typeof item.title === "string" && item.title.trim()
  );

  const alertSummaryLine =
    visibleAlertTotal > 0
      ? `Güncel Uyarılar: ${visibleAlertTotal} aktif uyarı — ${alertClauses.join("; ")}.`
      : `Güncel Uyarılar: Bugün için acil uyarı bulunmuyor.`;

  // Kritik uyarı bilgisi özetin EN BAŞINA yakın durur; uzun ulaşım/enerji satırları Telegram
  // (680) veya e-posta (760) kırpmasında uyarı özetini asla kesip atamaz.
  const dailySummarySections = [
    alertSummaryLine,
    activeIncidentTotal > 0
      ? `Ulaşım & Altyapı: ${
          transportHeadline
            ? clampSummarySentence(transportHeadline, 130)
            : `${activeIncidentTotal} aktif yol/altyapı bildirimi`
        }.`
      : "",
    activeOutageTotal > 0
      ? `Enerji & Kesintiler: ${
          energyHeadline
            ? clampSummarySentence(energyHeadline, 130)
            : `ADM Elektrik bölgesinde ${activeOutageTotal} aktif kesinti bildirimi`
        }.`
      : "",
    freshEconomyItem
      ? `Kent & Ekonomi: ${clampSummarySentence(freshEconomyItem.title, 120)}${
          freshEconomyItem.amountLabel ? ` — ${freshEconomyItem.amountLabel}` : ""
        }.`
      : "",
    avgDamOccupancy !== null
      ? `Hava & Deniz: Muğla barajlarında ortalama doluluk %${avgDamOccupancy}.`
      : "",
  ].filter((line) => line && line.trim());

  // Telegram (SUMMARY_MAX_VISIBLE_LENGTH=680) ve e-posta (760) kırpmalarına güvenli pay.
  // İlk iki bölüm (başlık + uyarı özeti) her koşulda korunur; kalan bölümler bütçeye sığdıkça
  // eklenir, böylece uzun satırlar renderer kırpmasından önce bütçelenir.
  const DAILY_SUMMARY_BUDGET = 640;
  const keptSummarySections = [];
  let summaryUsedLength = 0;
  for (const section of dailySummarySections) {
    const projected = (keptSummarySections.length > 0 ? 1 : 0) + section.length;
    if (keptSummarySections.length >= 2 && summaryUsedLength + projected > DAILY_SUMMARY_BUDGET) {
      continue;
    }
    keptSummarySections.push(section);
    summaryUsedLength += projected;
  }
  const dailySummaryText = keptSummarySections.join(" ");

  // [agent-dedupe] — her çalışmada (sıfır yeni kayıt olsa bile) loglanır.
  console.log(
    `[agent-dedupe] posts=${signals.totalPostsAnalyzed} (poz:${signals.positiveCount} neg:${signals.negativeCount} ntr:${signals.neutralCount}) ` +
      `alerts_derived=${signals.urgentAlertCandidates.length} daily_summary_len=${dailySummaryText.length} date=${dateOnly}`
  );

  const pulseSummaryText = [
    `Öne çıkan ilçeler: ${topDistrictNames}.`,
    visibleAlertTotal > 0
      ? `Güncel uyarı: ${visibleAlertTotal} aktif bildirim — ${alertClauses.join("; ")}.`
      : `Bugün için acil uyarı bulunmuyor.`,
  ].join(" ");

  const aiSummaryRows = [
    {
      type: "daily",
      date: dateOnly,
      summary: dailySummaryText,
      generated_at: isoNow,
    },
    {
      type: "pulse",
      date: dateOnly,
      summary: pulseSummaryText,
      generated_at: isoNow,
    },
  ];

  return {
    districtsRows,
    districtsUpdateRows,
    districtsInsertRows,
    districtsInsertWithNumericIdFallback,
    protocolMemberRows,
    protocolChangeRows,
    monitorDataRows,
    aiSummaryRows,
    derivedAlertRows,
    baselineCacheRows,
    signals,
    dailySummaryText,
  };
}
