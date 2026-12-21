#!/usr/bin/env node
/**
 * Muğla Monitör v2 — 1. Ajan: 7/24 Free-Tier Otonom İstihbarat İşçisi
 *
 * Bu dosya, agent modüllerinin (agent-config, agent-collect, agent-dedupe,
 * agent-format, agent-dispatch, agent-main) tüm dışa aktarımlarını tek bir
 * giriş noktasında birleştiren bir "barrel" dosyasıdır. Mevcut içe aktarmalar
 * (ör. `../../scripts/run-autonomous-agent.mjs`) değişmeden çalışmaya devam eder.
 *
 * Her 6 saatte bir (00:00, 06:00, 12:00, 18:00 UTC) cron / sunucu zamanlayıcısı ile çalışır:
 * - 13 Muğla ilçesini 4 bölgesel grup halinde sırayla tarar (günde 4, ayda 120 Gemini Search Grounding isteği = %8 ücretsiz kota).
 * - Her 6 saatlik turda ilgili bölgesel gruba atanmış `topic-grounding` sektörel sorgularını (7 sektörün tamamı 24 saatte döner) tek çağrıda tarar.
 * - Doğrulanmış verileri doğrudan Supabase `social_keywords`, `social_posts`, `alert_events` ve `live_data_cache` (dams + topic_grounding:*) tablolarına yazar.
 * - Her çalışmada hafif bir Supabase sorgusu yürüterek ücretsiz Supabase veritabanının 7 günlük inaktivite uykusuna geçmesini engeller.
 *
 * Kullanım:
 *   node scripts/run-autonomous-agent.mjs
 *   node scripts/run-autonomous-agent.mjs --dry-run --group=A
 */

// ──────────────────────────────────────────────────────────────────────────────
// agent-config — sabitler, ortam, yardımcı işlevler
// ──────────────────────────────────────────────────────────────────────────────

export {
  pLimitDefault,
  pLimitStrict,
  AGENT_MODEL,
  AGENT_SOURCE,
  MONTHLY_FREE_GROUNDING_QUOTA,
  SUMMARY_VISIBLE_ALERT_LIMIT,
  DEFAULT_PROVINCE_FALLBACK_NAME,
  MODEL_ERROR_STATUS,
  MONITOR_DATA_SOURCE,
  DEFAULT_PROVINCIAL_DISTRICT_NAME,
  MUTTAS_TRANSIT_CACHE_TYPE,
  VALID_CATEGORIES,
  VALID_SENTIMENTS,
  VALID_SEVERITIES,
  MUGLA_DAM_CAPACITIES,
  DISTRICT_GROUPS,
  DISTRICT_COORDS,
  SECTOR_TOPIC_QUERIES,
  GROUP_TOPIC_ASSIGNMENTS,
  VERIFIED_DISTRICTS_SEED,
  VERIFIED_DISTRICT_POPULATIONS,
  VERIFIED_PROTOCOL_MEMBERS_SEED,
  OFFICIAL_MUGLA_DAMS_SEED,
  MONITOR_TAB_KEYS,
  sanitizeEnvSecret,
  normalizeSupabaseUrl,
  resolveAgentEnv,
  readGeminiErrorStatus,
  reportGeminiModelFailure,
  getDynamicQueryYears,
  buildSectorTopicQueries,
  selectTopicsForGroup,
  selectRegionalGroup,
  calculateMonthlyQuotaUsage,
  extractJsonFromModelText,
  isValidExternalSourceUrl,
  deterministicUuid,
  clampVarchar20,
  resolveValidDistrictName,
  sanitizeHttpUrl,
  normalizeTextForMatch,
  GEMINI_MODEL_FALLBACK_CHAIN,
} from "./agent-config.mjs";

// ──────────────────────────────────────────────────────────────────────────────
// agent-collect — veri toplama (fetch/collect)
// ──────────────────────────────────────────────────────────────────────────────

export {
  fetchWithRetry,
  createSupabaseRestClient,
  callGeminiSearchGrounding,
  buildGroundingPrompt,
  fetchOpenSourceRssFallback,
  readExtraRssFeeds,
  fetchMuttasTransitOverrides,
  fetchMuskiWaterOutages,
  parseCliArgs,
  sleep,
  isRetryableHttpStatus,
  isRateLimitMessage,
  MUTTAS_TRANSIT_SOURCES,
  FERRY_EDGE_MATCHERS,
} from "./agent-collect.mjs";

// ──────────────────────────────────────────────────────────────────────────────
// agent-dedupe — tekilleştirme ve filtreleme (dedupe/filter)
// ──────────────────────────────────────────────────────────────────────────────

export {
  normalizeAgentFindings,
  buildSupabasePayloads,
  extractSignalsFromSocialPosts,
  buildBridgeTablePayloads,
} from "./agent-dedupe.mjs";

// ──────────────────────────────────────────────────────────────────────────────
// agent-format — biçimlendirme (email + telegram)
// ──────────────────────────────────────────────────────────────────────────────

export {
  TELEGRAM_DIGEST_CACHE_KEY,
  buildJournalisticDailySummary,
  buildAgentTelegramDigestHtml,
  buildSocialSharePack,
  buildAgentNewsletterEmailHtml,
} from "./agent-format.mjs";

// ──────────────────────────────────────────────────────────────────────────────
// media-digest-engine — 4-bölümlük medya izleme, dedup/kümeleme, renderer'lar
// ──────────────────────────────────────────────────────────────────────────────

export {
  buildMediaDigest,
  buildMediaMonitoringDigest,
  buildMediaMonitoringTelegramHtml,
  buildMediaMonitoringEmail,
  buildMediaMonitoringText,
  buildMediaDigestEmail,
  clusterMediaItems,
  deduplicateMediaItems,
  normalizeMediaItems,
  renderMediaDigestText,
  renderMediaDigestHtml,
  renderMediaDigestTelegramHtml,
  renderMediaDigestSectionsHtml,
  renderMediaDigestSectionsText,
  MEDIA_SECTIONS,
  MEDIA_TONES,
} from "./mediaDigestEngine.mjs";

export {
  MEDIA_WATCHLIST,
  MEDIA_CHANNELS,
  MEDIA_SECTIONS as MEDIA_WATCHLIST_SECTIONS,
  DISTRICTS,
  INSTITUTIONS,
  PUBLIC_PROTOCOL_ROLES,
  VERIFIED_PROTOCOL_OFFICIALS,
  HIGH_SIGNAL_TOPICS,
  classifyMediaItem,
  extractDistricts,
  extractInstitutions,
  extractMagnitudes,
  isEmergencyText,
  normalizeMediaText,
} from "./mediaWatchlist.mjs";

// ──────────────────────────────────────────────────────────────────────────────
// agent-dispatch — dağıtım (gönderim)
// ──────────────────────────────────────────────────────────────────────────────

export {
  sendDailyTelegramDigestFromAgent,
  sendDailyNewsletterDigestFromAgent,
} from "./agent-dispatch.mjs";

// ──────────────────────────────────────────────────────────────────────────────
// agent-main — ana orkestrasyon
// ──────────────────────────────────────────────────────────────────────────────

export { runAutonomousAgent } from "./agent-main.mjs";

// ──────────────────────────────────────────────────────────────────────────────
// entity-graph-engine — Layer 2 Civic Knowledge Graph (protocol watchlist +
// 2.-hop co-mention discovery, evidence-backed relations, non-fatal sync)
// ──────────────────────────────────────────────────────────────────────────────

export {
  hydrateProtocolWatchlist,
  buildProtocolEntities,
  deriveInstitutionFromTitle,
  normalizeWatchlist,
  extractEntitiesAndRelations,
  buildCivicEntityGraph,
  classifyRelation,
  detectTone,
  syncCivicEntityGraph,
  runCivicEntityGraphSync,
  isGraphNoiseItem,
  CIVIC_ENTITY_TYPES,
  CIVIC_RELATION_TYPES,
  CIVIC_TONES,
  CIVIC_SOURCE_ORIGINS,
  CIVIC_STATUSES,
} from "./entityGraphEngine.mjs";

// ──────────────────────────────────────────────────────────────────────────────
// Doğrudan CLI olarak çalıştırıldığında başlat (Vitest importlarında çalışmaz)
// ──────────────────────────────────────────────────────────────────────────────

import { fileURLToPath } from "node:url";
import path from "node:path";
import { runAutonomousAgent } from "./agent-main.mjs";
import { parseCliArgs } from "./agent-collect.mjs";

const isDirectExecution =
  typeof process !== "undefined" &&
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectExecution) {
  const { dryRun, groupOverride } = parseCliArgs();
  runAutonomousAgent({ dryRun, groupOverride })
    .then((result) => {
      if (result.errors && result.errors.length > 0) {
        console.error(
          `[1. Ajan] ${result.errors.length} tablo/adım yazım hatası tespit edildi; işlem hata koduyla sonlandırılıyor.`
        );
        process.exitCode = 1;
      }
    })
    .catch((err) => {
      console.error("[1. Ajan] Kritik hata:", err?.message || err);
      process.exitCode = 1;
    });
}
