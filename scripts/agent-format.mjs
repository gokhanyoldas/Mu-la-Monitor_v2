/**
 * Muğla Monitör v2 — Otonom Ajan: Biçimlendirme (Format / Email + Telegram)
 *
 * Bu modül, doğrulanmış günlük brifingletiden HTML/metin çıktıları üretir:
 * - buildJournalisticDailySummary: gazeteci üslubunda düz metin özeti
 * - buildAgentTelegramDigestHtml: Telegram HTML bülteni
 * - buildSocialSharePack: X / Instagram / Facebook paylaşım paketi
 * - buildAgentNewsletterEmailHtml: e-posta bülteni HTML'i
 */

import { SUMMARY_VISIBLE_ALERT_LIMIT } from "./agent-config.mjs";
import { buildMediaDigest, renderMediaDigestTelegramHtml } from "./mediaDigestEngine.mjs";
import { isEmergencyText } from "./mediaWatchlist.mjs";
import { isMuğlaRelevant } from "./muglaRelevance.mjs";

/** Telegram bülten deduplikasyon anahtarı (live_data_cache.data_type). */
export const TELEGRAM_DIGEST_CACHE_KEY = "telegram_digest_last_sent";

import {
  buildDailyDigestHtml,
  getFreshnessCutoffIso,
  extractStructuredAlerts,
  sortRowsByRecency,
  filterRowsByFreshness,
  ALERT_RECENCY_FIELDS,
  truncateAtBoundary,
  getIstanbulDateKey,
  sanitizePublicSiteUrl,
} from "../api/_lib/telegramDigestFormatter.mjs";

import { buildNewsletterEmailContent } from "../api/_lib/newsletterMailer.mjs";

// ──────────────────────────────────────────────────────────────────────────────
// Günlük şehir özeti (gazeteci üslubu)
// ──────────────────────────────────────────────────────────────────────────────

/**
 * Günün Özeti'ni (gazeteci üslubu, senkronize) bağımsız olarak üretir.
 *
 * `buildBridgeTablePayloads` içindeki günlük özet mantığının aynısını, tek bir düz
 * nesne girdiyle ({ dateOnly, activeAlerts, findings, avgDamOccupancy, group })
 * çalışacak şekilde dışa açar. Böylece ajan özeti ile teslim özeti asla çelişmez:
 * - Aktif uyarı varsa "acil uyarı bulunmuyor" JENERİK kalıbı YAZILMAZ.
 * - Ham sensör/jargon ("Grup A", "senkronize edildi", "spike") sızmaz.
 * - Gerçek fırtına/trafik/ADM kesintisi başlıkları gazeteci cümlesiyle özetlenir.
 */
export function buildJournalisticDailySummary({
  dateOnly,
  activeAlerts = [],
  findings = {},
  avgDamOccupancy = null,
  group = null,
  now = new Date(),
} = {}) {
  const districtLabel =
    group && Array.isArray(group.districts) && group.districts.length > 0
      ? ` (${group.districts.join(", ")} bölgesi)`
      : "";

  const sentenceCase = (value) => {
    const text = String(value ?? "").trim();
    if (!text) return "";
    return text.charAt(0).toLocaleUpperCase("tr-TR") + text.slice(1);
  };
  const clampSummarySentence = (value, max = 130) =>
    truncateAtBoundary(String(value ?? ""), max, { preferSentence: false });

  const visibleAlertItems = extractStructuredAlerts(
    sortRowsByRecency(
      filterRowsByFreshness(Array.isArray(activeAlerts) ? activeAlerts : [], ALERT_RECENCY_FIELDS, now),
      ALERT_RECENCY_FIELDS
    ),
    SUMMARY_VISIBLE_ALERT_LIMIT
  );
  const visibleAlertTotal = visibleAlertItems.length;

  const alertClauses = visibleAlertItems
    .slice(0, 3)
    .map((item) => item.headline)
    .filter(Boolean)
    .map((headline) => sentenceCase(clampSummarySentence(headline, 120)));

  const activeIncidentTotal = findings?.transportIncidents?.length ?? 0;
  const activeOutageTotal =
    findings?.energyOutages?.length || findings?.energyHighlights?.length || 0;
  const transportHeadline =
    (findings?.transportIncidents ?? []).find((r) => r?.title)?.title || "";
  const energyHeadline =
    (findings?.energyOutages ?? []).find((r) => r?.summary)?.summary || "";
  const freshEconomyItem = (findings?.economyUpdates?.items ?? []).find(
    (item) => item && typeof item.title === "string" && item.title.trim()
  );

  const alertSummaryLine =
    visibleAlertTotal > 0
      ? `Güncel Uyarılar: ${visibleAlertTotal} aktif uyarı — ${alertClauses.join("; ")}.`
      : `Güncel Uyarılar: Bugün için acil uyarı bulunmuyor.`;

  const sections = [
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

  const DAILY_SUMMARY_BUDGET = 640;
  const kept = [];
  let used = 0;
  for (const section of sections) {
    const projected = (kept.length > 0 ? 1 : 0) + section.length;
    if (kept.length >= 2 && used + projected > DAILY_SUMMARY_BUDGET) continue;
    kept.push(section);
    used += projected;
  }
  return kept.join(" ");
}

// ──────────────────────────────────────────────────────────────────────────────
// Telegram HTML bülteni
// ──────────────────────────────────────────────────────────────────────────────

/**
 * Telegram günlük Muğla özeti HTML'i üretir (buildDailyDigestHtml üzerinden).
 */
export function buildAgentTelegramDigestHtml({
  now = new Date(),
  monitorData = [],
  alerts = [],
  protocolMembers = [],
  protocolChanges = [],
  aiSummaries = [],
  socialPosts = [],
  mediaItems = [],
  mediaMode = false,
  siteUrl,
} = {}) {
  const socialPostsList = Array.isArray(socialPosts) ? socialPosts : [];
  const mediaItemsList = Array.isArray(mediaItems) ? mediaItems : [];
  const hasEmergencyAlert = (Array.isArray(alerts) ? alerts : []).some((alert) =>
    isEmergencyText(`${alert?.title || ""} ${alert?.body || ""} ${alert?.description || ""}`)
  );
  const useMediaDigest =
    mediaMode === true ||
    socialPostsList.length > 0 ||
    mediaItemsList.length > 0 ||
    hasEmergencyAlert;

  if (useMediaDigest) {
    try {
      const digest = buildMediaDigest({
        socialPosts: socialPostsList,
        mediaItems: mediaItemsList,
        monitorData,
        alerts,
        protocolChanges,
        now,
        siteUrl,
      });
      if ((digest?.items?.length || 0) > 0) return renderMediaDigestTelegramHtml(digest, { now, siteUrl });
      // Yalnızca kirli kayıt varsa legacy'e dönme; temiz/boş medya bülteni ver.
    } catch (error) {
      // Kirli kayıt teslimatı durdurmasın: legacy akışa düşülür.
      console.warn("[Telegram] Medya bülteni oluşturulamadı, legacy akışa düşülüyor");
    }
  }

  return buildDailyDigestHtml({
    now,
    monitorData,
    alerts,
    protocolMembers,
    protocolChanges,
    aiSummaries,
    siteUrl,
  });
}

// ──────────────────────────────────────────────────────────────────────────────
// Sosyal medya paylaşım paketi
// ──────────────────────────────────────────────────────────────────────────────

/**
 * Aynı doğrulanmış günlük brifingletiden türetilen, paylaşmaya hazır sosyal medya
 * paketi üretir:
 * - `xPost`: X (Twitter) için <= 280 karakter, sıcak Türkçe özet + hashtag + panel linki.
 * - `instagramCaption`: Instagram/Facebook için daha uzun, etkileşim odaklı açıklama.
 * Kaynak: yalnızca `dailyBrief` (doğrulanmış günlük şehir özeti).
 */
export function buildSocialSharePack({ dailyBrief, dateKey, siteUrl, now = new Date() } = {}) {
  // Strict Muğla allowlist: yabancı içerik (örn. Japonya depremi) paylaşım metnine
  // sızasın. Sadece Muğla/ilçe referanslı cümleler korunur; ülke kara listesi YOK.
  let brief = String(dailyBrief ?? "").replace(/\s+/g, " ").trim();
  if (brief) {
    const sentences = brief.split(/(?<=[.!?])\s+/).filter((s) => s.trim());
    const muglaSentences = sentences.filter((s) => isMuğlaRelevant(s));
    brief = muglaSentences.length > 0 ? muglaSentences.join(" ") : "";
  }

  const safeSite = sanitizePublicSiteUrl(siteUrl);
  const resolvedDateKey = dateKey || getIstanbulDateKey(now);
  const generatedAt = (now instanceof Date ? now : new Date()).toISOString();

  const hashtags = "#Muğla #MuğlaMonitor";
  const suffix = ` ${hashtags} ${safeSite}`;
  const base = brief
    ? `Muğla ${resolvedDateKey} günlük şehir özeti: ${brief}`
    : `Muğla ${resolvedDateKey} günlük şehir özeti yayında.`;

  // X'te 280 karakteri aşma; kelime sınırında kısaltıp panel linkini koru.
  let xPost = `${base}${suffix}`;
  if (xPost.length > 280) {
    const linkBudget = suffix.length + 1;
    const trimmedBase = truncateAtBoundary(base, Math.max(40, 280 - linkBudget), {
      preferSentence: false,
    });
    xPost = `${trimmedBase}${suffix}`;
  }
  if (xPost.length > 280) {
    xPost = `${xPost.slice(0, 279).trimEnd()}…`;
  }

  const instagramCaption = [
    `📍 Muğla ${resolvedDateKey} — Günlük Şehir Bülteni`,
    brief || "Muğla'nın 13 ilçesinden doğrulanmış günlük gelişmeler.",
    "",
    "Saha gözlemlerinizi ve yerel bildirimlerinizi Muğla Monitör üzerinden iletebilir, bülteni ilgililerle paylaşabilirsiniz.",
    "",
    `🔗 Canlı panel: ${safeSite}`,
    "#Muğla #MuğlaMonitor #Şehirİstihbaratı #MuğlaHaber #YaşayanŞehir",
  ]
    .filter((line) => line !== undefined)
    .join("\n");

  return {
    xPost,
    instagramCaption,
    dateKey: resolvedDateKey,
    siteUrl: safeSite,
    generated_at: generatedAt,
  };
}

// ──────────────────────────────────────────────────────────────────────────────
// E-posta bülteni HTML'i
// ──────────────────────────────────────────────────────────────────────────────

/**
 * E-posta günlük Muğla bülteni HTML'i üretir (buildNewsletterEmailContent üzerinden).
 */
export function buildAgentNewsletterEmailHtml({
  now = new Date(),
  monitorData = [],
  alerts = [],
  protocolMembers = [],
  protocolChanges = [],
  aiSummaries = [],
  socialPosts = [],
  mediaItems = [],
  mediaMode = false,
  subscriberDistricts = [],
  unsubscribeToken = "",
  siteUrl,
} = {}) {
  return buildNewsletterEmailContent({
    now,
    monitorData,
    alerts,
    protocolMembers,
    protocolChanges,
    aiSummaries,
    socialPosts,
    mediaItems,
    mediaMode,
    subscriberDistricts,
    unsubscribeToken,
    siteUrl,
  });
}
