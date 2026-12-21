/**
 * Muğla Monitör v2 — Otonom Ajan: Ana Orkestrasyon (Main Orchestration)
 *
 * Bu modül, `runAutonomousAgent` fonksiyonunu içerir: fetch → dedupe → format → dispatch
 * iş akışını koordine eden tek giriş noktasıdır.
 */

import {
  selectRegionalGroup,
  selectTopicsForGroup,
  calculateMonthlyQuotaUsage,
  resolveAgentEnv,
  AGENT_MODEL,
  AGENT_SOURCE,
  extractJsonFromModelText,
  VERIFIED_DISTRICTS_SEED,
  resolveValidDistrictName,
} from "./agent-config.mjs";

import {
  createSupabaseRestClient,
  callGeminiSearchGrounding,
  fetchOpenSourceRssFallback,
  readExtraRssFeeds,
  fetchMuttasTransitOverrides,
  buildGroundingPrompt,
  isRateLimitMessage,
} from "./agent-collect.mjs";

import {
  normalizeAgentFindings,
  buildSupabasePayloads,
  buildBridgeTablePayloads,
} from "./agent-dedupe.mjs";

import { buildSocialSharePack } from "./agent-format.mjs";

import {
  runMetricFreshnessEngine,
  stageCandidates,
} from "./metricFreshnessEngine.mjs";

import { MEDIA_WATCHLIST } from "./mediaWatchlist.mjs";
import { runCivicEntityGraphSync } from "./entityGraphEngine.mjs";

import {
  sendDailyTelegramDigestFromAgent,
  sendDailyNewsletterDigestFromAgent,
} from "./agent-dispatch.mjs";

import { getIstanbulDateKey, getFreshnessCutoffIso } from "../api/_lib/telegramDigestFormatter.mjs";

// ──────────────────────────────────────────────────────────────────────────────
// Ana ajan orkestrasyonu
// ──────────────────────────────────────────────────────────────────────────────

/**
 * Otonom istihbarat ajanın ana çalışma döngüsü.
 *
 * Akış:
 *  1. Ortam değişkenlerini çözümle (Gemini + Supabase)
 *  2. Supabase Keep-Alive + mevcut social_keywords / social_posts / alert_events / protocol_changes / districts okuma
 *  3. Gemini Search Grounding çağrısı (kota tükenirse RSS yedeğine düşer)
 *  4. normalizeAgentFindings: Gemini yanıtını doğrula ve standart yapıya dönüştür
 *  5. buildSupabasePayloads: social_keywords, social_posts, alert_events, live_data_cache kayıtları hazırla
 *  6. buildBridgeTablePayloads: districts, protocol_members, protocol_changes, monitor_data, ai_summaries, live_data_cache kayıtları hazırla
 *  7. Supabase'e yazım (her adım bağımsız hata yakalama ile)
 *  8. Telegram günlük bülteni (yapılandırılmışsa)
 *  9. E-posta günlük bülteni (yapılandırılmışsa)
 * 10. Sosyal paylaşım paketi (live_data_cache'e yazılır)
 *
 * Dry-run modunda Supabase yazımı yapılmaz; yalnızca planlanan kayıt sayısı döner.
 */
export async function runAutonomousAgent(options = {}) {
  const now = options.now instanceof Date ? options.now : new Date();
  const dryRun = Boolean(options.dryRun);
  const group = selectRegionalGroup(options.groupOverride || now);
  const topics = selectTopicsForGroup(group);
  const quota = calculateMonthlyQuotaUsage();
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const retryDelayMs = Number.isFinite(options.retryDelayMs) ? options.retryDelayMs : 800;

  console.log(
    `[1. Ajan] Başlatılıyor | Grup ${group.id} (${group.name}) | İlçeler: ${group.districts.join(", ")} | Konular: ${topics.join(", ")}`
  );
  console.log(
    `[1. Ajan] Aylık Kota Kontrolü: ${quota.monthlyCalls}/${quota.monthlyFreeQuota} (%${quota.percentUsed}) — Limit ≤ %15: ${quota.withinBudget ? "UYGUN" : "AŞIM"}`
  );

  const rawEnv = options.env ?? process.env;
  const envConfig = resolveAgentEnv(rawEnv, options);
  const {
    geminiApiKey,
    geminiModel,
    supabaseUrl,
    supabaseKey,
    supabaseKeyType,
    systemUserId: configuredSystemUserId,
  } = envConfig;

  if (dryRun) {
    const sampleFindings = normalizeAgentFindings(
      {
        posts: [
          {
            title: `${group.districts[0]} rutin saha tarama kontrolü (Dry-Run)`,
            summary: `${group.districts.join(", ")} ilçeleri için 6 saatlik otonom tarama planı doğrulandı.`,
            district: group.districts[0],
            category: "genel",
            sentiment: "neutral",
            severity: "low",
            source_name: "Dry-Run Doğrulama",
            source_url: null,
            keywords: [group.districts[0], "Muğla"],
          },
        ],
        new_keywords: [
          { keyword: `${group.districts[0]} saha izleme`, category: "genel", district: group.districts[0] },
        ],
        alerts: [],
      },
      group,
      [],
      { allowDryRun: true }
    );
    const payloads = buildSupabasePayloads({
      findings: sampleFindings,
      group,
      systemUserId: configuredSystemUserId,
      now,
      allowDryRun: true,
    });
    const bridgePayloads = buildBridgeTablePayloads({
      findings: sampleFindings,
      group,
      recentSocialPosts: [],
      existingAlertTitles: [],
      existingProtocolChangesCount: 0,
      now,
    });
    console.log(
      `[1. Ajan] DRY-RUN tamamlandı. Hazırlanan kayıtlar -> monitor_data: ${bridgePayloads.monitorDataRows.length}, districts: ${bridgePayloads.districtsRows.length}, protocol_members: ${bridgePayloads.protocolMemberRows.length}, protocol_changes: ${bridgePayloads.protocolChangeRows.length}, ai_summaries: ${bridgePayloads.aiSummaryRows.length}, live_data_cache: ${bridgePayloads.baselineCacheRows.length + payloads.cacheRows.length}, social_keywords: ${payloads.keywordRows.length}, social_posts: ${payloads.postRows.length}, alert_events: ${payloads.alertRows.length}`
    );
    return {
      status: "dry_run",
      group,
      topics,
      quota,
      inserted: {
        social_keywords: 0,
        social_posts: 0,
        alert_events: 0,
        dam_updates: 0,
        topic_caches: 0,
        live_data_cache: 0,
        monitor_data: 0,
        districts: 0,
        protocol_members: 0,
        protocol_changes: 0,
        ai_summaries: 0,
      },
      planned: {
        social_keywords: payloads.keywordRows.length,
        social_posts: payloads.postRows.length,
        alert_events: payloads.alertRows.length,
        monitor_data: bridgePayloads.monitorDataRows.length,
        districts: bridgePayloads.districtsRows.length,
        protocol_members: bridgePayloads.protocolMemberRows.length,
        protocol_changes: bridgePayloads.protocolChangeRows.length,
        ai_summaries: bridgePayloads.aiSummaryRows.length,
        live_data_cache: bridgePayloads.baselineCacheRows.length + payloads.cacheRows.length,
      },
      errors: [],
    };
  }

  if (!supabaseUrl || !supabaseKey) {
    throw new Error(
      "SUPABASE_URL ve SUPABASE_SERVICE_ROLE_KEY ortam değişkenleri tanımlı olmalıdır."
    );
  }

  if (supabaseKeyType !== "service_role") {
    console.warn(
      `[1. Ajan] UYARI: SUPABASE_SERVICE_ROLE_KEY tanımlı değil (${supabaseKeyType} anahtarı kullanılıyor). RLS korumalı tablolara yazım için SUPABASE_SERVICE_ROLE_KEY önerilir.`
    );
  }

  console.log(
    `[1. Ajan] Supabase hedefi hazır: ${supabaseUrl} (anahtar türü: ${supabaseKeyType})`
  );

  const supabase = createSupabaseRestClient({
    supabaseUrl,
    supabaseKey,
    fetchImpl,
    retryDelayMs,
  });

  const errors = [];
  const recordStepError = (step, err, table = null) => {
    const status = err && typeof err === "object" && "status" in err ? err.status : null;
    const message = err?.message || String(err);
    errors.push({ step, table, status, message });
    console.error(
      `[1. Ajan] [YAZIM/OKUMA HATASI] ${step}${table ? ` (tablo: ${table})` : ""}: ${message}`
    );
  };

  // 1a. Supabase Keep-Alive + mevcut social_keywords
  let existingKwData = [];
  try {
    const { data, error } = await supabase.select(
      "social_keywords",
      "select=keyword,user_id&limit=500"
    );
    if (error) {
      recordStepError("social_keywords okuma", error, "social_keywords");
    } else {
      existingKwData = data || [];
      console.log(
        `[1. Ajan] Supabase Keep-Alive başarılı (${existingKwData.length} mevcut kelime okundu).`
      );
    }
  } catch (err) {
    recordStepError("social_keywords okuma", err, "social_keywords");
  }

  const existingKeywords = existingKwData.map((r) => r.keyword).filter(Boolean);
  const resolvedUserId =
    configuredSystemUserId ||
    existingKwData.find((r) => r.user_id)?.user_id ||
    null;

  const warnings = [];
  const recordWarning = (step, err) => {
    const message = err?.message || String(err);
    warnings.push({ step, message });
    console.warn(`[1. Ajan] [UYARI] ${step}: ${message}`);
  };

  // 1b. Mevcut son social_posts kayıtları — gerçek sütunlar: region, content, keywords_matched, raw_metadata
  let recentSocialPosts = [];
  let existingUrls = [];
  // Veri tazeliği: yalnızca son 48 saatte yayınlanan/toplanan gönderiler dikkate alınır.
  const socialFreshnessCutoff = getFreshnessCutoffIso(now);
  try {
    const { data, error } = await supabase.select(
      "social_posts",
      `select=id,platform,author,content,sentiment,region,url,keywords_matched,raw_metadata,published_at,collected_at&or=(published_at.gte.${socialFreshnessCutoff},collected_at.gte.${socialFreshnessCutoff})&order=collected_at.desc&limit=200`
    );
    if (error) {
      recordStepError("social_posts okuma", error, "social_posts");
    } else {
      recentSocialPosts = Array.isArray(data) ? data : [];
      existingUrls = recentSocialPosts.map((r) => r.url).filter(Boolean);
      console.log(
        `[1. Ajan] social_posts okundu: ${recentSocialPosts.length} güncel gönderi işlenmek üzere alındı.`
      );
    }
  } catch (err) {
    recordStepError("social_posts okuma", err, "social_posts");
  }

  // 1c. Son alert_events başlıkları (tekrarlı uyarı engelleme) ve protocol_changes sayısı
  let existingAlertTitles = [];
  let existingAlertRows = [];
  try {
    const { data, error } = await supabase.select(
      "alert_events",
      "select=type,severity,title,body,source,lat,lon,metadata,created_at&order=created_at.desc&limit=50"
    );
    if (!error && Array.isArray(data)) {
      existingAlertRows = data;
      existingAlertTitles = data.map((r) => r.title).filter(Boolean);
    }
  } catch {
    // alert_events ön okuması isteğe bağlı tekilleştirme içindir; yazım adımı hataları aşağıda kesin raporlanır
  }

  let existingProtocolChangesCount = 0;
  try {
    const { data, error } = await supabase.select(
      "protocol_changes",
      "select=id&limit=5"
    );
    if (!error && Array.isArray(data)) {
      existingProtocolChangesCount = data.length;
    }
  } catch {
    existingProtocolChangesCount = 0;
  }

  // 1d. Mevcut districts (integer id, name) kayıtlarını oku — eşleşenler sayısal id ile güncellenir
  let existingDistrictRows = [];
  try {
    const { data, error } = await supabase.select("districts", "select=id,name&limit=100");
    if (!error && Array.isArray(data)) {
      existingDistrictRows = data;
    }
  } catch {
    existingDistrictRows = [];
  }

  // 2. Dinamik yıl (currentYear / nextYear) destekli Gemini Search Grounding çağrısı
  // Not: Gemini 429 (RESOURCE_EXHAUSTED) durumunda ajan çökmez; [UYARI] loglar ve
  // mevcut social_posts + ücretsiz RSS/açık kaynak verileriyle Supabase yazımlarını tamamlar.
  let groundingResponse = null;
  let geminiSucceeded = false;
  let quotaFallbackUsed = false;
  if (!geminiApiKey) {
    recordWarning(
      "Gemini Search Grounding",
      "GEMINI_API_KEY eksik — mevcut social_posts ve ücretsiz açık kaynak verileriyle senkronizasyon çalıştırılıyor."
    );
    quotaFallbackUsed = true;
  } else {
    try {
      const prompt = await buildGroundingPrompt(group);
      if (typeof options.generateGrounding === "function") {
        groundingResponse = await options.generateGrounding({
          model: geminiModel,
          prompt,
          group,
          topics,
        });
      } else {
        groundingResponse = await callGeminiSearchGrounding({
          apiKey: geminiApiKey,
          model: geminiModel,
          prompt,
          fetchImpl,
          preferNativeFetch: Boolean(options.fetchImpl) || Boolean(options.preferNativeFetch),
          retryDelayMs,
        });
      }
      geminiSucceeded = true;
    } catch (err) {
      if (isRateLimitMessage(err)) {
        quotaFallbackUsed = true;
        recordWarning(
          "Gemini Search Grounding (429 RESOURCE_EXHAUSTED)",
          `${err?.message || err} — ücretsiz RSS/açık kaynak + mevcut social_posts verileriyle sentez tamamlanacak.`
        );
      } else {
        recordStepError("Gemini Search Grounding", err);
      }
    }
  }

  const hasExtraRssFeeds = readExtraRssFeeds(rawEnv).length > 0;
  if ((quotaFallbackUsed || hasExtraRssFeeds) && options.skipOpenRssFallback !== true) {
    const rssItems = await fetchOpenSourceRssFallback(group, fetchImpl, now);
    if (rssItems.length > 0) {
      console.log(
        `[1. Ajan] Ücretsiz RSS yedeğinden ${rssItems.length} güncel Muğla başlığı senteze eklendi.` +
          (hasExtraRssFeeds ? " (EXTRA_RSS_FEEDS dahil)" : "")
      );
      recentSocialPosts = [...recentSocialPosts, ...rssItems];
    }
  }

  const groundingChunks = Array.isArray(groundingResponse?.groundingChunks)
    ? groundingResponse.groundingChunks
    : groundingResponse?.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
  const rawModelText = groundingResponse?.text || "";
  const parsedJson = geminiSucceeded ? extractJsonFromModelText(rawModelText) : null;
  if (geminiSucceeded && !parsedJson && rawModelText.trim()) {
    console.warn(
      "[1. Ajan] Model yanıtı geçerli JSON olarak ayrıştırılamadı; doğrulanmamış Gemini verisi yazımı atlanıyor, social_posts ve tablo köprüsü devam ediyor."
    );
  }

  const findings = normalizeAgentFindings(parsedJson || {}, group, groundingChunks);

  // 4b (backfill): findings.posts boşsa zaten yüklü olan son 48 saatteki
  // Muğla-verified social_posts kayıtlarını tarar (deduped backfill).
  // Her çalışmada [1. Ajan] Otomatik Güncellenen Veriler loglanır (sıfır yeni satır olsa bile).
  let metricFreshnessBackfillUsed = false;
  if (!Array.isArray(findings.posts) || findings.posts.length === 0) {
    const freshnessFindings = runMetricFreshnessEngine(recentSocialPosts, now);
    if (freshnessFindings.posts && freshnessFindings.posts.length > 0) {
      findings.posts = freshnessFindings.posts;
      findings.new_keywords = [
        ...(findings.new_keywords || []),
        ...freshnessFindings.new_keywords,
      ];
      metricFreshnessBackfillUsed = true;
    }
  }
  console.log(
    `[1. Ajan] Otomatik Güncellenen Veriler | findings.posts=${findings.posts?.length ?? 0} ` +
      `| metric_freshness_backfill=${metricFreshnessBackfillUsed} | social_posts_loaded=${recentSocialPosts.length}`
  );

  const { keywordRows, postRows, alertRows, cacheRows } = buildSupabasePayloads({
    findings,
    group,
    existingKeywords,
    existingUrls,
    systemUserId: resolvedUserId,
    now,
  });

  const bridgePayloads = buildBridgeTablePayloads({
    findings,
    group,
    recentSocialPosts,
    existingAlertTitles: [
      ...existingAlertTitles,
      ...alertRows.map((a) => a.title),
    ],
    existingAlertRows,
    validatedAlertRows: alertRows,
    existingProtocolChangesCount,
    existingDistrictRows,
    now,
  });

  // MUTTAŞ / feribot duyuruları → canlı rota override'ları (live_data_cache)
  try {
    const muttasTransit = await fetchMuttasTransitOverrides(fetchImpl, now);
    if (muttasTransit.cacheRow) {
      cacheRows.push(muttasTransit.cacheRow);
      console.log(
        `[1. Ajan] MUTTAŞ ulaşım duyurusu: ${muttasTransit.overrides.length} doğrulanmış rota override kaydı canlı önbelleğe eklenecek.`
      );
    } else {
      console.log(
        "[1. Ajan] MUTTAŞ ulaşım duyurusu: doğrulanmış feribot/tarife bildirimi bulunamadı (override yazılmadı)."
      );
    }
  } catch (err) {
    recordWarning("MUTTAŞ ulaşım duyuruları", err);
  }

  const inserted = {
    social_keywords: 0,
    social_posts: 0,
    alert_events: 0,
    dam_updates: 0,
    topic_caches: 0,
    live_data_cache: 0,
    monitor_data: 0,
    districts: 0,
    protocol_members: 0,
    protocol_changes: 0,
    ai_summaries: 0,
  };

  // 3. social_keywords tablosuna ekle (append-only, eski kelimeleri asla silmez)
  if (keywordRows.length > 0) {
    try {
      const { error, count } = await supabase.insert("social_keywords", keywordRows, {
        ignoreDuplicates: true,
      });
      if (error) {
        recordStepError("social_keywords yazma", error, "social_keywords");
      } else {
        inserted.social_keywords = count;
      }
    } catch (err) {
      recordStepError("social_keywords yazma", err, "social_keywords");
    }
  }

  // 4. social_posts tablosuna yaz (önceki adım hata verse bile devam eder)
  if (postRows.length > 0) {
    try {
      const { error, count } = await supabase.insert("social_posts", postRows);
      if (error) {
        recordStepError("social_posts yazma", error, "social_posts");
      } else {
        inserted.social_posts = count;
      }
    } catch (err) {
      recordStepError("social_posts yazma", err, "social_posts");
    }
  }

  // 4b. Metrik tazelik denetimi: toplanan Muğla-geçerli makalelerden
  // metric_update_proposals adayları üretir ve (tablo/kimlik mevcutsa) kuyruğa yazar.
  // Adım asla fatal değildir: tablo yoksa veya kimlik eksikse yalnızca uyarı loglar.
  try {
    const freshnessArticles = (findings.posts || []).map((post) => ({
      title: post.title,
      content: post.content,
      source_name: post.sourceName,
      source_url: post.url,
      published_at: post.publishedAt,
    }));
    if (freshnessArticles.length > 0) {
      const freshness = await runMetricFreshnessEngine(freshnessArticles, {
        now,
        dryRun: false,
        supabaseClient: supabase,
      });
      console.log(
        `[1. Ajan] Otomatik Güncellenen Veriler | tarandı=${freshness.articlesScanned} aday=${freshness.candidatesExtracted} eşsiz=${freshness.uniqueCandidates} kuyraya=${freshness.staged} otomatikOnay=${freshness.autoApprovedCount} bekleyen=${freshness.pendingCount} çiftDüşen=${freshness.droppedDuplicates}`
      );
    }
  } catch (err) {
    recordWarning("Metrik tazelik denetimi", err);
  }

  // 5. alert_events tablosuna yüksek öncelikli uyarıları yaz (Gemini + social_posts acil sinyalleri)
  const allAlertRows = [...alertRows, ...bridgePayloads.derivedAlertRows];
  if (allAlertRows.length > 0) {
    try {
      const { error, count } = await supabase.insert("alert_events", allAlertRows);
      if (error) {
        recordStepError("alert_events yazma", error, "alert_events");
      } else {
        inserted.alert_events = count;
      }
    } catch (err) {
      recordStepError("alert_events yazma", err, "alert_events");
    }
  }

  // 6. districts (13 Muğla ilçesi — integer id uyumlu güncelleme / id'siz ekleme)
  if (bridgePayloads.districtsUpdateRows.length > 0) {
    try {
      const { error } = await supabase.upsert("districts", bridgePayloads.districtsUpdateRows, {
        onConflict: "id",
      });
      if (error) {
        recordStepError("districts sayısal id güncelleme", error, "districts");
      } else {
        inserted.districts += bridgePayloads.districtsUpdateRows.length;
      }
    } catch (err) {
      recordStepError("districts sayısal id güncelleme", err, "districts");
    }
  }

  if (bridgePayloads.districtsInsertRows.length > 0) {
    try {
      const { error, count } = await supabase.insert(
        "districts",
        bridgePayloads.districtsInsertRows
      );
      if (error) {
        const msg = String(error.message || "").toLowerCase();
        // Eğer canlı `districts.id` sütununda otomatik sequence/default yoksa 1..13 sayısal id yedeğiyle yaz
        if (msg.includes('null value in column "id"') || msg.includes("23502")) {
          const { error: fallbackErr } = await supabase.upsert(
            "districts",
            bridgePayloads.districtsInsertWithNumericIdFallback,
            { onConflict: "id" }
          );
          if (fallbackErr) {
            recordStepError("districts sayısal id ekleme", fallbackErr, "districts");
          } else {
            inserted.districts += bridgePayloads.districtsInsertWithNumericIdFallback.length;
          }
        } else {
          recordStepError("districts ekleme", error, "districts");
        }
      } else {
        inserted.districts += count;
      }
    } catch (err) {
      recordStepError("districts ekleme", err, "districts");
    }
  }

  // 7. protocol_members (Muğla Valisi Seddar YAVUZ dahil aktif protokol — idempotent upsert)
  if (bridgePayloads.protocolMemberRows.length > 0) {
    try {
      const { error } = await supabase.upsert(
        "protocol_members",
        bridgePayloads.protocolMemberRows,
        { onConflict: "id" }
      );
      if (error) {
        recordStepError("protocol_members upsert", error, "protocol_members");
      } else {
        inserted.protocol_members = bridgePayloads.protocolMemberRows.length;
      }
    } catch (err) {
      recordStepError("protocol_members upsert", err, "protocol_members");
    }
  }

  // 8. protocol_changes (güncel atama / kararname değişiklikleri — idempotent upsert)
  if (bridgePayloads.protocolChangeRows.length > 0) {
    try {
      const { error } = await supabase.upsert(
        "protocol_changes",
        bridgePayloads.protocolChangeRows,
        { onConflict: "id" }
      );
      if (error) {
        recordStepError("protocol_changes upsert", error, "protocol_changes");
      } else {
        inserted.protocol_changes = bridgePayloads.protocolChangeRows.length;
      }
    } catch (err) {
      recordStepError("protocol_changes upsert", err, "protocol_changes");
    }
  }

  // 9. ai_summaries (günlük özet ve şehir nabzı — idempotent upsert onConflict: "type,date")
  if (bridgePayloads.aiSummaryRows.length > 0) {
    try {
      const { error } = await supabase.upsert("ai_summaries", bridgePayloads.aiSummaryRows, {
        onConflict: "type,date",
      });
      if (error) {
        recordStepError("ai_summaries upsert", error, "ai_summaries");
      } else {
        inserted.ai_summaries = bridgePayloads.aiSummaryRows.length;
      }
    } catch (err) {
      recordStepError("ai_summaries upsert", err, "ai_summaries");
    }
  }

  // 10. live_data_cache (Gemini topic_grounding snapshot'ları + 8 baraj/turizm/güvenlik/enerji/ekonomi/protokol önbelleği)
  const mergedCacheByType = new Map();
  for (const baseRow of bridgePayloads.baselineCacheRows) {
    mergedCacheByType.set(baseRow.data_type, baseRow);
  }
  for (const liveRow of cacheRows) {
    // Gemini doğrulamalı canlı kayıt her zaman temel kaydın üzerine yazar
    mergedCacheByType.set(liveRow.data_type, liveRow);
  }
  const allCacheRows = Array.from(mergedCacheByType.values());

  for (const cacheRow of allCacheRows) {
    try {
      const { error: cacheErr } = await supabase.upsert("live_data_cache", cacheRow, {
        onConflict: "data_type",
      });
      if (cacheErr) {
        recordStepError(
          `live_data_cache(${cacheRow.data_type}) güncelleme`,
          cacheErr,
          "live_data_cache"
        );
      } else {
        inserted.live_data_cache += 1;
        if (cacheRow.data_type.startsWith("topic_grounding:") || cacheRow.data_type === "dams") {
          inserted.topic_caches += 1;
        }
        if (cacheRow.data_type === "dams") {
          inserted.dam_updates = findings.damUpdates?.length ?? 0;
        }
      }
    } catch (err) {
      recordStepError(
        `live_data_cache(${cacheRow.data_type}) güncelleme`,
        err,
        "live_data_cache"
      );
    }
  }

  // 11. monitor_data — canlı şema (source, district_name, content, sentiment, category, created_at)
  // `districts` upsert/insert adımı (Adım 6) tamamlandıktan sonra canlı `districts.name` listesi
  // doğrulanır ve her satırın `district_name` değeri birebir gerçek bir ilçe adıyla (il geneli -> "Menteşe") eşlenir.
  if (bridgePayloads.monitorDataRows.length > 0) {
    let liveDistrictNames = [];
    try {
      const { data: freshDistricts, error: freshErr } = await supabase.select(
        "districts",
        "select=name&limit=100"
      );
      if (!freshErr && Array.isArray(freshDistricts) && freshDistricts.length > 0) {
        liveDistrictNames = freshDistricts
          .map((d) => String(d?.name || "").trim())
          .filter(Boolean);
      }
    } catch {
      liveDistrictNames = [];
    }
    if (liveDistrictNames.length === 0) {
      liveDistrictNames = [
        ...existingDistrictRows.map((d) => String(d?.name || "").trim()).filter(Boolean),
        ...VERIFIED_DISTRICTS_SEED.map((d) => d.name),
      ];
    }

    const fkValidatedMonitorRows = bridgePayloads.monitorDataRows.map((row) => ({
      ...row,
      district_name: resolveValidDistrictName(row.district_name, liveDistrictNames),
    }));

    try {
      const { error, count } = await supabase.insert("monitor_data", fkValidatedMonitorRows);
      if (error) {
        recordStepError("monitor_data insert", error, "monitor_data");
      } else {
        inserted.monitor_data = count;
      }
    } catch (err) {
      recordStepError("monitor_data insert", err, "monitor_data");
    }
  }

  // 11b. Civic Knowledge Graph (Layer 2): protocol watchlist 1.-hop varlıkları +
  // haber/sosyal metinlerde anılan 2.-hop varlıklar ve kanıt-backed ilişkiler.
  // Tablolar henüz uygulanmamışsa veya yazım başarısız olursa yalnızca uyarı
  // eklenir; normal PR #107 bülteni kesintisiz devam eder.
  let civicGraphResult = {
    ok: false,
    fatal: false,
    source: "watchlist",
    fallbackUsed: true,
    entityCount: 0,
    discoveredEntityCount: 0,
    relationCount: 0,
    eligibleForAutoTrack: 0,
    sync: null,
    graph: null,
    warning: "Civic entity graph adımı çalıştırılmadı.",
  };
  try {
    civicGraphResult = await runCivicEntityGraphSync(supabase, recentSocialPosts, MEDIA_WATCHLIST, {
      dryRun,
    });
    if (civicGraphResult.warning) {
      recordWarning("Civic entity graph", new Error(civicGraphResult.warning));
    }
    console.log(
      `[1. Ajan] Civic entity graph: kaynak=${civicGraphResult.source}, ` +
        `varlık=${civicGraphResult.entityCount}, keşif=${civicGraphResult.discoveredEntityCount}, ` +
        `ilgi=${civicGraphResult.relationCount}, otomatik iz=${civicGraphResult.eligibleForAutoTrack}` +
        (civicGraphResult.sync?.skipped ? " (yazım atlandı)" : "")
    );
  } catch (err) {
    recordWarning("Civic entity graph", err);
  }

  // 12. Telegram günlük Muğla özeti (TELEGRAM_BOT_TOKEN & TELEGRAM_CHAT_ID tanımlıysa ve bugün gönderilmediyse)
  const telegramDigest = await sendDailyTelegramDigestFromAgent({
    supabase,
    env: rawEnv,
    fetchImpl,
    now,
    fallbackMonitorData: bridgePayloads.monitorDataRows,
    fallbackAlerts: allAlertRows,
    fallbackProtocolMembers: bridgePayloads.protocolMemberRows,
    fallbackAiSummaries: bridgePayloads.aiSummaryRows,
    fallbackSocialPosts: recentSocialPosts,
    recordWarning,
  });

  // 13. E-posta günlük Muğla bülteni (Resend veya Gmail SMTP tanımlıysa, aktif abone varsa ve bugün gönderilmediyse)
  const newsletterDigest = await sendDailyNewsletterDigestFromAgent({
    supabase,
    env: rawEnv,
    fetchImpl,
    now,
    fallbackMonitorData: bridgePayloads.monitorDataRows,
    fallbackAlerts: allAlertRows,
    fallbackProtocolMembers: bridgePayloads.protocolMemberRows,
    fallbackAiSummaries: bridgePayloads.aiSummaryRows,
    fallbackSocialPosts: recentSocialPosts,
    recordWarning,
  });

  // 14. Paylaşmaya hazır sosyal medya paketi (X <=280 + Instagram/Facebook) — aynı doğrulanmış brifingletiden
  const socialSharePack = buildSocialSharePack({
    dailyBrief: bridgePayloads.dailySummaryText,
    dateKey: getIstanbulDateKey(now),
    siteUrl: rawEnv?.PUBLIC_APP_URL,
    now,
  });
  try {
    await supabase.upsert(
      "live_data_cache",
      [
        {
          data_type: `social_share_pack:${socialSharePack.dateKey}`,
          data: socialSharePack,
          source: AGENT_SOURCE,
          updated_at: now.toISOString(),
        },
      ],
      { onConflict: "data_type" }
    );
    console.log(
      `[1. Ajan] Sosyal paylaşım paketi hazır ve kaydedildi (X: ${socialSharePack.xPost.length} karakter, Instagram/Facebook açıklaması dahil).`
    );
    console.log(`[1. Ajan] X paylaşım metni: ${socialSharePack.xPost}`);
  } catch (err) {
    recordWarning("Sosyal paylaşım paketi", err);
  }

  const finalStatus = errors.length > 0 ? "partial_ok" : "ok";
  console.log(
    `[1. Ajan] Tablo yazım özeti (${finalStatus}) | Grup ${group.id} | ` +
      `monitor_data: ${inserted.monitor_data}, districts: ${inserted.districts}, ` +
      `protocol_members: ${inserted.protocol_members}, protocol_changes: ${inserted.protocol_changes}, ` +
      `alert_events: ${inserted.alert_events}, ai_summaries: ${inserted.ai_summaries}, ` +
      `live_data_cache: ${inserted.live_data_cache}, social_keywords: ${inserted.social_keywords}, ` +
      `social_posts: ${inserted.social_posts} | Uyarı: ${warnings.length} | Hata: ${errors.length}`
  );

  if (errors.length > 0) {
    for (const errItem of errors) {
      console.error(
        `[1. Ajan] Başarısız adım -> ${errItem.step}${errItem.table ? ` [${errItem.table}]` : ""}: ${errItem.message}`
      );
    }
  }

  return {
    status: finalStatus,
    group,
    topics,
    quota,
    quotaFallbackUsed,
    inserted,
    warnings,
    errors,
    telegramDigest,
    newsletterDigest,
    socialSharePack,
    civicGraph: civicGraphResult.graph,
    civicGraphSummary: {
      source: civicGraphResult.source,
      fallbackUsed: civicGraphResult.fallbackUsed,
      entityCount: civicGraphResult.entityCount,
      discoveredEntityCount: civicGraphResult.discoveredEntityCount,
      relationCount: civicGraphResult.relationCount,
      eligibleForAutoTrack: civicGraphResult.eligibleForAutoTrack,
      ok: civicGraphResult.ok,
      warning: civicGraphResult.warning,
    },
  };
}
