// api/newsletter/send-digest.ts
// Vercel Serverless & Express uyumlu Günlük Muğla E-Posta Bülteni göndericisi.
// - Yalnızca sunucu taraflı `NEWSLETTER_DIGEST_SECRET` / `CRON_SECRET`,
//   `RESEND_API_KEY` + `RESEND_FROM_EMAIL` veya `SMTP_USER` + `SMTP_PASS` ve Supabase anahtarlarını kullanır.
// - Aynı gün (Europe/Istanbul) içinde çift gönderimi `live_data_cache` + bellek kilidiyle engeller.
// - Aktif KVKK/İYS abonelerine (`status='active'`) veya uyumlu eski şemaya (`subscribed=true`)
//   seçili ilçe vurgulu, ham Markdown içermeyen karanlık/zümrüt HTML bülten gönderir.

import crypto from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  buildNewsletterEmailContent,
  buildUnsubscribeUrl,
  dispatchDailyNewsletterDigest,
  fetchActiveNewsletterSubscribers,
  resetNewsletterDigestMemoryGuard,
  resolveEmailProvider,
  sendEmailViaProvider,
  type EmailProviderConfig,
  type NewsletterDispatchResult,
  type NewsletterEmailContent,
  type NewsletterSubscriber,
  type SelectTableFn,
  type SmtpTransporterLike,
  type UpsertCacheFn,
} from "../_lib/newsletterMailer.mjs";

export {
  buildNewsletterEmailContent,
  buildUnsubscribeUrl,
  dispatchDailyNewsletterDigest,
  fetchActiveNewsletterSubscribers,
  resetNewsletterDigestMemoryGuard,
  resolveEmailProvider,
  sendEmailViaProvider,
  type EmailProviderConfig,
  type NewsletterDispatchResult,
  type NewsletterEmailContent,
  type NewsletterSubscriber,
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
 * Bearer token doğrulaması: `NEWSLETTER_DIGEST_SECRET` veya `CRON_SECRET` eşleşmelidir.
 * Her iki gizli anahtar da tanımlı değilse fail-closed (503) döner.
 */
export function verifyNewsletterDigestAuth(
  authHeader: string | string[] | undefined,
  env: NodeJS.ProcessEnv = process.env
): { authorized: boolean; statusCode: number; reason?: string } {
  const secrets = [env.NEWSLETTER_DIGEST_SECRET, env.CRON_SECRET]
    .map((v) => (typeof v === "string" ? v.trim() : ""))
    .filter(Boolean);

  if (secrets.length === 0) {
    return {
      authorized: false,
      statusCode: 503,
      reason: "NEWSLETTER_DIGEST_SECRET veya CRON_SECRET sunucuda tanımlı değil.",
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

function createSupabaseRestAdapters(
  supabaseUrl: string,
  supabaseKey: string,
  fetchImpl: typeof fetch
): { selectTable: SelectTableFn; upsertCache: UpsertCacheFn } {
  const selectTable: SelectTableFn = async (table, queryString) => {
    if (!supabaseUrl || !supabaseKey) {
      return { data: [], error: "supabase_not_configured" };
    }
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
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        return { data: undefined, error: `HTTP ${res.status}${text ? `: ${text.slice(0, 160)}` : ""}` };
      }
      const data = await res.json();
      return { data: Array.isArray(data) ? data : [], error: undefined };
    } catch (err) {
      return {
        data: undefined,
        error: err instanceof Error ? err.message : "supabase_fetch_failed",
      };
    }
  };

  const upsertCache: UpsertCacheFn = async (row) => {
    if (!supabaseUrl || !supabaseKey) return;
    const url = `${supabaseUrl}/rest/v1/live_data_cache?on_conflict=data_type`;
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
        body: JSON.stringify(row),
      });
    } catch {
      // Cache kaydı başarısız olsa bile gönderim zaten tamamlandı
    }
  };

  return { selectTable, upsertCache };
}

export async function sendDailyNewsletterDigest(options?: {
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  createTransport?: ((options: Record<string, unknown>) => SmtpTransporterLike) | null;
  now?: Date;
  force?: boolean;
  sourceLabel?: string;
}): Promise<NewsletterDispatchResult> {
  const env = options?.env ?? process.env;
  const fetchImpl = options?.fetchImpl ?? globalThis.fetch;
  const now = options?.now ?? new Date();
  const force = Boolean(options?.force);
  const sourceLabel = options?.sourceLabel ?? "api";

  const supabaseUrl = normalizeSupabaseUrl(env.SUPABASE_URL || env.VITE_SUPABASE_URL || "");
  const supabaseKey = (
    env.SUPABASE_SERVICE_ROLE_KEY ||
    env.SUPABASE_ANON_KEY ||
    env.VITE_SUPABASE_ANON_KEY ||
    ""
  ).trim();

  const { selectTable, upsertCache } = createSupabaseRestAdapters(
    supabaseUrl,
    supabaseKey,
    fetchImpl
  );

  return dispatchDailyNewsletterDigest({
    selectTable,
    upsertCache,
    env,
    fetchImpl,
    createTransport: options?.createTransport ?? null,
    now,
    force,
    sourceLabel,
  });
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

  const auth = verifyNewsletterDigestAuth(req.headers?.authorization, process.env);
  if (!auth.authorized) {
    sendJson(res, auth.statusCode, { ok: false, error: auth.reason || "Unauthorized" });
    return;
  }

  try {
    const result = await sendDailyNewsletterDigest({ sourceLabel: "vercel-api" });
    const statusCode = result.ok ? 200 : result.skipped ? 503 : 502;
    sendJson(res, statusCode, result);
  } catch (err) {
    console.error(
      "[/api/newsletter/send-digest] unexpected error:",
      err instanceof Error ? err.message : "unknown"
    );
    sendJson(res, 500, {
      ok: false,
      error: "Günlük e-posta bülteni gönderilirken sunucu hatası oluştu.",
    });
  }
}
