/**
 * Muğla Monitör v2 — Otonom Ajan: Dağıtım (Dispatch)
 *
 * Bu modül, biçimlendirilmiş içeriği dış dünyaya iletir:
 * - sendDailyTelegramDigestFromAgent: Telegram'a günlük bülten gönderimi
 * - sendDailyNewsletterDigestFromAgent: E-posta bülteni gönderimi (Resend / SMTP)
 */

import {
  buildAgentTelegramDigestHtml,
  TELEGRAM_DIGEST_CACHE_KEY,
} from "./agent-format.mjs";

import { getFreshnessCutoffIso, getIstanbulDateKey, countVerifiedDigestItemsTelegram } from "../api/_lib/telegramDigestFormatter.mjs";
import { dispatchDailyNewsletterDigest } from "../api/_lib/newsletterMailer.mjs";

// ──────────────────────────────────────────────────────────────────────────────
// Telegram günlük bülten
// ──────────────────────────────────────────────────────────────────────────────

/**
 * Telegram günlük Muğla bültenini gönderir (TELEGRAM_BOT_TOKEN & TELEGRAM_CHAT_ID
 * tanımlıysa ve bugün henüz gönderilmemişse). Aynı gün içindeki çift gönderimi
 * Supabase live_data_cache üzerinden engeller.
 */
export async function sendDailyTelegramDigestFromAgent({
  supabase,
  env = process.env,
  fetchImpl = globalThis.fetch,
  now = new Date(),
  fallbackMonitorData = [],
  fallbackAlerts = [],
  fallbackProtocolMembers = [],
  fallbackAiSummaries = [],
  fallbackSocialPosts = [],
  recordWarning = () => {},
} = {}) {
  const botToken = String(env?.TELEGRAM_BOT_TOKEN || "").trim();
  const chatId = String(env?.TELEGRAM_CHAT_ID || "").trim();

  if (!botToken || !chatId) {
    return {
      attempted: false,
      sent: false,
      skipped: true,
      reason: "not_configured",
    };
  }

  const todayKey = getIstanbulDateKey(now);

  try {
    // Aynı gün içinde çift gönderimi engelle (Supabase live_data_cache üzerinden)
    try {
      const { data: dedupRows } = await supabase.select(
        "live_data_cache",
        `select=data,updated_at&data_type=eq.${encodeURIComponent(TELEGRAM_DIGEST_CACHE_KEY)}&limit=1`
      );
      if (Array.isArray(dedupRows) && dedupRows[0]?.data?.date === todayKey) {
        console.log(
          `[1. Ajan] Telegram günlük bülteni bugün (${todayKey}) zaten gönderilmiş; tekrar gönderilmiyor.`
        );
        return {
          attempted: true,
          sent: false,
          skipped: true,
          reason: "already_sent_today",
          date: todayKey,
        };
      }
    } catch {
      // Cache kontrolü başarısız olsa bile gönderim denenebilir
    }

    // Veri tazeliği: yalnızca son 48 saat içindeki kayıtlar bültene girer.
    const freshnessCutoff = getFreshnessCutoffIso(now);
    const [monitorRes, alertRes, protocolRes, summaryRes] = await Promise.all([
      supabase
        .select(
          "monitor_data",
          `select=source,district_name,content,sentiment,category,created_at&created_at=gte.${freshnessCutoff}&order=created_at.desc&limit=30`
        )
        .catch(() => ({ data: [] })),
      supabase
        .select(
          "alert_events",
          `select=*&created_at=gte.${freshnessCutoff}&order=created_at.desc&limit=15`
        )
        .catch(() => ({ data: [] })),
      supabase
        .select("protocol_members", "select=*&order=updated_at.desc&limit=500")
        .catch(() => ({ data: [] })),
      supabase
        .select(
          "ai_summaries",
          `select=*&generated_at=gte.${freshnessCutoff}&order=date.desc&limit=5`
        )
        .catch(() => ({ data: [] })),
    ]);

    const monitorData =
      Array.isArray(monitorRes?.data) && monitorRes.data.length > 0
        ? monitorRes.data
        : fallbackMonitorData;
    const alerts =
      Array.isArray(alertRes?.data) && alertRes.data.length > 0
        ? alertRes.data
        : fallbackAlerts;
    const protocolMembers =
      Array.isArray(protocolRes?.data) && protocolRes.data.length > 0
        ? protocolRes.data
        : fallbackProtocolMembers;
    const aiSummaries =
      Array.isArray(summaryRes?.data) && summaryRes.data.length > 0
        ? summaryRes.data
        : fallbackAiSummaries;

    const resolvedSiteUrl = env?.PUBLIC_APP_URL
      ? String(env.PUBLIC_APP_URL)
      : env?.VERCEL_URL
      ? `https://${String(env.VERCEL_URL).replace(/^https?:\/\//i, "")}`
      : undefined;

    const htmlText = buildAgentTelegramDigestHtml({
      now,
      monitorData,
      alerts,
      protocolMembers,
      aiSummaries,
      socialPosts: fallbackSocialPosts,
      siteUrl: resolvedSiteUrl,
    });

    // QUALITY GATE: Telegram bülteni için doğrulanmış öğe sayısını kontrol et (taste.md §3)
    const verifiedItemCount = countVerifiedDigestItemsTelegram(htmlText);
    if (verifiedItemCount < 1) {
      const warnMsg = `Quality gate failed: only ${verifiedItemCount} verified item(s) in Telegram digest; aborting dispatch.`;
      let diagnostics = null;
      try {
        diagnostics = buildMediaDigest({
          socialPosts: fallbackSocialPosts,
          monitorData,
          alerts,
          protocolMembers,
          now,
        }).gateDiagnostics;
      } catch {
        diagnostics = null;
      }
      console.warn("[1. Ajan] quality gate rejected", {
        verified: verifiedItemCount,
        ...(diagnostics || {}),
      });
      recordWarning("Telegram günlük bülten quality gate", warnMsg);
      console.log(`[1. Ajan] ${warnMsg}`);
      return {
        attempted: true,
        sent: false,
        skipped: true,
        reason: "quality_gate_failed",
        date: todayKey,
        verifiedItems: verifiedItemCount,
      };
    }

    const endpoint = `https://api.telegram.org/bot${encodeURIComponent(botToken)}/sendMessage`;
    const response = await fetchImpl(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: htmlText,
        parse_mode: "HTML",
        disable_web_page_preview: true,
      }),
      signal: AbortSignal.timeout(10000),
    });

    const payload = await response.json().catch(() => null);
    if (!response.ok || !payload?.ok) {
      const safeDesc = String(payload?.description || `HTTP ${response.status}`).replace(
        botToken,
        "[REDACTED]"
      );
      recordWarning("Telegram günlük bülten gönderimi", safeDesc);
      return {
        attempted: true,
        sent: false,
        skipped: false,
        date: todayKey,
        error: safeDesc,
      };
    }

    const messageId =
      typeof payload?.result?.message_id === "number" ? payload.result.message_id : null;
    try {
      await supabase.upsert(
        "live_data_cache",
        [
          {
            data_type: TELEGRAM_DIGEST_CACHE_KEY,
            data: {
              date: todayKey,
              sent_at: now.toISOString(),
              message_id: messageId,
              source: "autonomous-agent",
            },
            source: "telegram-digest",
            updated_at: now.toISOString(),
          },
        ],
        { onConflict: "data_type" }
      );
    } catch {
      // Deduplication kaydı başarısız olsa bile mesaj gönderilmiş sayılır
    }

    console.log(
      `[1. Ajan] Telegram günlük Muğla bülteni gönderildi (${todayKey}${messageId ? `, message_id: ${messageId}` : ""}).`
    );

    return {
      attempted: true,
      sent: true,
      skipped: false,
      date: todayKey,
      messageId,
    };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err || "Bilinmeyen Telegram hatası");
    const safeMsg = rawMsg.split(botToken).join("[REDACTED]");
    recordWarning("Telegram günlük bülten gönderimi", safeMsg);
    return {
      attempted: true,
      sent: false,
      skipped: false,
      date: todayKey,
      error: safeMsg,
    };
  }
}

// ──────────────────────────────────────────────────────────────────────────────
// E-posta günlük bülten
// ──────────────────────────────────────────────────────────────────────────────

/**
 * E-posta günlük Muğla bültenini gönderir (Resend veya Gmail SMTP tanımlıysa,
 * aktif abone varsa ve bugün henüz gönderilmemişse).
 */
export async function sendDailyNewsletterDigestFromAgent({
  supabase,
  env = process.env,
  fetchImpl = globalThis.fetch,
  createTransport = null,
  now = new Date(),
  force = false,
  fallbackMonitorData = [],
  fallbackAlerts = [],
  fallbackProtocolMembers = [],
  fallbackAiSummaries = [],
  fallbackSocialPosts = [],
  recordWarning = () => {},
} = {}) {
  const selectTable = async (table, queryString) => {
    if (!supabase || typeof supabase.select !== "function") {
      return { data: [], error: "supabase_unavailable" };
    }
    try {
      const res = await supabase.select(table, queryString);
      return {
        data: Array.isArray(res?.data) ? res.data : undefined,
        error: res?.error ?? undefined,
      };
    } catch (err) {
      return { data: undefined, error: err?.message || "select_failed" };
    }
  };

  const upsertCache = async (row) => {
    if (!supabase || typeof supabase.upsert !== "function") return;
    await supabase.upsert("live_data_cache", [row], { onConflict: "data_type" });
  };

  return dispatchDailyNewsletterDigest({
    selectTable,
    upsertCache,
    env,
    fetchImpl,
    createTransport,
    now,
    force,
    sourceLabel: "autonomous-agent",
    fallbackMonitorData,
    fallbackAlerts,
    fallbackProtocolMembers,
    fallbackAiSummaries,
    fallbackSocialPosts,
    recordWarning,
  });
}
