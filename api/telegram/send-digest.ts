// api/telegram/send-digest.ts
// Vercel Serverless & Express uyumlu Telegram Günlük Muğla Bülteni göndericisi.
// - Yalnızca sunucu taraflı `process.env.TELEGRAM_BOT_TOKEN`, `process.env.TELEGRAM_CHAT_ID`,
//   `process.env.TELEGRAM_DIGEST_SECRET` / `process.env.CRON_SECRET` ve Supabase anahtarlarını kullanır.
// - Aynı gün (Europe/Istanbul) içinde çift gönderimi Supabase `live_data_cache` + bellek kilidiyle engeller.
// - Tüm dinamik metinleri Telegram HTML (`parse_mode: "HTML"`) için güvenli biçimde kaçışlar.

import crypto from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  buildDailyDigestHtml,
  escapeTelegramHtml,
  formatTurkishDateHeader,
  getFreshnessCutoffIso,
  getIstanbulDateKey,
  countVerifiedDigestItemsTelegram,
  type AiSummaryRow,
  type AlertEventRow,
  type MonitorDataRow,
  type ProtocolMemberRow,
} from "../_lib/telegramDigestFormatter.mjs";

export {
  buildDailyDigestHtml,
  escapeTelegramHtml,
  formatTurkishDateHeader,
  getFreshnessCutoffIso,
  getIstanbulDateKey,
  type AiSummaryRow,
  type AlertEventRow,
  type MonitorDataRow,
  type ProtocolMemberRow,
};

type VercelRequest = IncomingMessage & {
  method?: string;
  url?: string;
  query?: Record<string, string | string[] | undefined>;
  body?: Record<string, unknown>;
};

type VercelResponse = ServerResponse & {
  status?: (code: number) => VercelResponse;
  json?: (body: unknown) => void;
};

export interface TelegramDigestResult {
  ok: boolean;
  skipped?: boolean;
  reason?: string;
  date: string;
  messageId?: number | null;
  counts?: {
    monitorData: number;
    alerts: number;
    protocolMembers: number;
    aiSummaries: number;
  };
  error?: string;
  verifiedItems?: number;
}

const TELEGRAM_DEDUP_CACHE_KEY = "telegram_digest_last_sent";
const inMemorySentDates = new Set<string>();

export function resetTelegramDigestMemoryGuard(): void {
  inMemorySentDates.clear();
}

function normalizeSupabaseUrl(raw?: string): string {
  if (!raw || typeof raw !== "string") return "";
  return raw
    .trim()
    .replace(/^["'`]+|["'`]+$/g, "")
    .replace(/\/+(?:rest|auth|realtime|storage)\/v1\/?$/i, "")
    .replace(/\/+$/, "");
}

function constantTimeEquals(a: string, b: string): boolean {
  const hashA = crypto.createHash("sha256").update(a, "utf8").digest();
  const hashB = crypto.createHash("sha256").update(b, "utf8").digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

/**
 * Bearer token doğrulaması: `TELEGRAM_DIGEST_SECRET` veya `CRON_SECRET` eşleşmelidir.
 * Her iki gizli anahtar da tanımlı değilse fail-closed (yetkisiz) döner.
 */
export function verifyDigestAuth(
  authHeader: string | string[] | undefined,
  env: NodeJS.ProcessEnv = process.env
): { authorized: boolean; statusCode: number; reason?: string } {
  const secrets = [env.TELEGRAM_DIGEST_SECRET, env.CRON_SECRET]
    .map((v) => (typeof v === "string" ? v.trim() : ""))
    .filter(Boolean);

  if (secrets.length === 0) {
    return {
      authorized: false,
      statusCode: 503,
      reason: "TELEGRAM_DIGEST_SECRET veya CRON_SECRET sunucuda tanımlı değil.",
    };
  }

  const rawHeader = Array.isArray(authHeader) ? authHeader[0] : authHeader;
  if (typeof rawHeader !== "string" || !rawHeader.trim()) {
    return { authorized: false, statusCode: 401, reason: "Authorization Bearer başlığı eksik." };
  }

  const match = rawHeader.trim().match(/^Bearer\s+(.+)$/i);
  if (!match || !match[1]?.trim()) {
    return { authorized: false, statusCode: 401, reason: "Geçersiz Authorization biçimi." };
  }

  const token = match[1].trim();
  const matched = secrets.some((secret) => constantTimeEquals(token, secret));
  if (!matched) {
    return { authorized: false, statusCode: 403, reason: "Yetkisiz erişim." };
  }

  return { authorized: true, statusCode: 200 };
}



async function supabaseRestGet<T>(
  supabaseUrl: string,
  supabaseKey: string,
  table: string,
  queryString: string,
  fetchImpl: typeof fetch
): Promise<T[]> {
  if (!supabaseUrl || !supabaseKey) return [];
  const url = `${supabaseUrl}/rest/v1/${encodeURIComponent(table)}?${queryString}`;
  try {
    const res = await fetchImpl(url, {
      method: "GET",
      headers: {
        apikey: supabaseKey,
        Authorization: `Bearer ${supabaseKey}`,
        Accept: "application/json",
      },
    });
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data) ? (data as T[]) : [];
  } catch {
    return [];
  }
}

async function checkAlreadySentTodayInSupabase(
  supabaseUrl: string,
  supabaseKey: string,
  todayKey: string,
  fetchImpl: typeof fetch
): Promise<boolean> {
  if (!supabaseUrl || !supabaseKey) return false;
  const rows = await supabaseRestGet<{ data?: { date?: string } | null }>(
    supabaseUrl,
    supabaseKey,
    "live_data_cache",
    `select=data,updated_at&data_type=eq.${encodeURIComponent(TELEGRAM_DEDUP_CACHE_KEY)}&limit=1`,
    fetchImpl
  );
  return rows[0]?.data?.date === todayKey;
}

async function recordSentTodayInSupabase(
  supabaseUrl: string,
  supabaseKey: string,
  todayKey: string,
  messageId: number | null,
  source: string,
  fetchImpl: typeof fetch
): Promise<void> {
  if (!supabaseUrl || !supabaseKey) return;
  const url = `${supabaseUrl}/rest/v1/live_data_cache?on_conflict=data_type`;
  const nowIso = new Date().toISOString();
  try {
    await fetchImpl(url, {
      method: "POST",
      headers: {
        apikey: supabaseKey,
        Authorization: `Bearer ${supabaseKey}`,
        "Content-Type": "application/json",
        Accept: "application/json",
        Prefer: "resolution=merge-duplicates,return=minimal",
      },
      body: JSON.stringify({
        data_type: TELEGRAM_DEDUP_CACHE_KEY,
        data: {
          date: todayKey,
          sent_at: nowIso,
          message_id: messageId,
          source,
        },
        source: "telegram-digest",
        updated_at: nowIso,
      }),
    });
  } catch {
    // Cache kaydı başarısız olsa bile gönderim zaten tamamlandı
  }
}

export async function sendDailyTelegramDigest(options?: {
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  now?: Date;
  force?: boolean;
  sourceLabel?: string;
}): Promise<TelegramDigestResult> {
  const env = options?.env ?? process.env;
  const fetchImpl = options?.fetchImpl ?? globalThis.fetch;
  const now = options?.now ?? new Date();
  const force = Boolean(options?.force);
  const sourceLabel = options?.sourceLabel ?? "api";
  const todayKey = getIstanbulDateKey(now);

  const botToken = (env.TELEGRAM_BOT_TOKEN || "").trim();
  const chatId = (env.TELEGRAM_CHAT_ID || "").trim();

  if (!botToken || !chatId) {
    return {
      ok: false,
      skipped: true,
      date: todayKey,
      reason: "TELEGRAM_BOT_TOKEN veya TELEGRAM_CHAT_ID tanımlı değil.",
    };
  }

  const supabaseUrl = normalizeSupabaseUrl(env.SUPABASE_URL || env.VITE_SUPABASE_URL || "");
  const supabaseKey = (
    env.SUPABASE_SERVICE_ROLE_KEY ||
    env.SUPABASE_ANON_KEY ||
    env.VITE_SUPABASE_ANON_KEY ||
    ""
  ).trim();

  if (!force) {
    if (inMemorySentDates.has(todayKey)) {
      return {
        ok: true,
        skipped: true,
        date: todayKey,
        reason: "already_sent_today",
      };
    }
    const alreadySentInDb = await checkAlreadySentTodayInSupabase(
      supabaseUrl,
      supabaseKey,
      todayKey,
      fetchImpl
    );
    if (alreadySentInDb) {
      inMemorySentDates.add(todayKey);
      return {
        ok: true,
        skipped: true,
        date: todayKey,
        reason: "already_sent_today",
      };
    }
  }

  // Veri tazeliği: yalnızca son 48 saat içindeki kayıtlar sorgulanır.
  const freshnessCutoff = getFreshnessCutoffIso(now);

  const [monitorData, alerts, protocolMembers, aiSummaries, socialPosts] =
    await Promise.all([
      supabaseRestGet<MonitorDataRow>(
        supabaseUrl,
        supabaseKey,
        "monitor_data",
        `select=source,district_name,content,sentiment,category,created_at&created_at=gte.${freshnessCutoff}&order=created_at.desc&limit=30`,
        fetchImpl
      ),
      supabaseRestGet<AlertEventRow>(
        supabaseUrl,
        supabaseKey,
        "alert_events",
        `select=*&created_at=gte.${freshnessCutoff}&order=created_at.desc&limit=15`,
        fetchImpl
      ),
      supabaseRestGet<ProtocolMemberRow>(
        supabaseUrl,
        supabaseKey,
        "protocol_members",
        "select=*&order=updated_at.desc&limit=500",
        fetchImpl
      ),
      supabaseRestGet<AiSummaryRow>(
        supabaseUrl,
        supabaseKey,
        "ai_summaries",
        `select=*&generated_at=gte.${freshnessCutoff}&order=date.desc&limit=5`,
        fetchImpl
      ),
      supabaseRestGet(
        supabaseUrl,
        supabaseKey,
        "social_posts",
        `select=id,platform,author,content,sentiment,region,url,keywords_matched,raw_metadata,published_at,collected_at&or=(published_at.gte.${freshnessCutoff},collected_at.gte.${freshnessCutoff})&order=collected_at.desc&limit=100`,
        fetchImpl
      ),
    ]);

  const resolvedSiteUrl = env.PUBLIC_APP_URL
    ? String(env.PUBLIC_APP_URL)
    : env.VERCEL_URL
    ? `https://${String(env.VERCEL_URL).replace(/^https?:\/\//i, "")}`
    : undefined;

  const htmlMessage = buildDailyDigestHtml({
    dateHeader: formatTurkishDateHeader(now),
    monitorData,
    alerts,
    protocolMembers,
    aiSummaries,
    socialPosts,
    siteUrl: resolvedSiteUrl,
  });

  // QUALITY GATE: Telegram bülteni için doğrulanmış öğe sayısını kontrol et (taste.md §3)
  const verifiedItemCount = countVerifiedDigestItemsTelegram(htmlMessage);
  if (verifiedItemCount < 1) {
    console.log(
      `[Telegram] Quality gate failed: only ${verifiedItemCount} verified item(s) in digest; aborting dispatch.`
    );
    return {
      ok: true,
      skipped: true,
      reason: "quality_gate_failed",
      date: todayKey,
      verifiedItems: verifiedItemCount,
    };
  }

  const telegramEndpoint = `https://api.telegram.org/bot${encodeURIComponent(botToken)}/sendMessage`;
  const telegramRes = await fetchImpl(telegramEndpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      text: htmlMessage,
      parse_mode: "HTML",
      disable_web_page_preview: true,
    }),
  });

  const telegramJson = (await telegramRes.json().catch(() => null)) as {
    ok?: boolean;
    description?: string;
    result?: { message_id?: number };
  } | null;

  if (!telegramRes.ok || !telegramJson?.ok) {
    return {
      ok: false,
      date: todayKey,
      error: telegramJson?.description || `Telegram API HTTP ${telegramRes.status}`,
    };
  }

  const messageId =
    typeof telegramJson?.result?.message_id === "number" ? telegramJson.result.message_id : null;

  inMemorySentDates.add(todayKey);
  await recordSentTodayInSupabase(
    supabaseUrl,
    supabaseKey,
    todayKey,
    messageId,
    sourceLabel,
    fetchImpl
  );

  return {
    ok: true,
    skipped: false,
    date: todayKey,
    messageId,
    counts: {
      monitorData: monitorData.length,
      alerts: alerts.length,
      protocolMembers: protocolMembers.length,
      aiSummaries: aiSummaries.length,
    },
  };
}

function sendJson(res: VercelResponse, statusCode: number, body: unknown): void {
  if (typeof res.setHeader === "function") {
    res.setHeader("Cache-Control", "no-store");
  }
  if (typeof res.status === "function" && typeof res.json === "function") {
    res.status(statusCode).json(body);
    return;
  }
  res.statusCode = statusCode;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(body));
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  const method = (req.method || "GET").toUpperCase();
  if (method !== "GET" && method !== "POST") {
    sendJson(res, 405, { ok: false, error: "Method Not Allowed" });
    return;
  }

  const auth = verifyDigestAuth(req.headers?.authorization, process.env);
  if (!auth.authorized) {
    sendJson(res, auth.statusCode, { ok: false, error: auth.reason || "Unauthorized" });
    return;
  }

  try {
    const result = await sendDailyTelegramDigest({ sourceLabel: "vercel-api" });
    const statusCode = result.ok ? 200 : result.skipped ? 503 : 502;
    sendJson(res, statusCode, result);
  } catch (err) {
    console.error("[/api/telegram/send-digest] unexpected error:", err instanceof Error ? err.message : "unknown");
    sendJson(res, 500, { ok: false, error: "Telegram bülteni gönderilirken sunucu hatası oluştu." });
  }
}
