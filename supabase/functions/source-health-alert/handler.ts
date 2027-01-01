// supabase/functions/source-health-alert/handler.ts
// source-health-alert'in test edilebilir çekirdeği.
//
// Supabase erişimi ve fetch enjekte edilir; Telegram secret'ları Deno.env'den
// okunur (testte mock'lanabilir). index.ts yetkilendirme (iç secret) ve servis
// client'ını bu katmana bağlar ve Deno.serve ile yayınlar.

import { buildAlertMessage, selectAlertSources, type SourceHealthRow } from "./logic.ts";

export interface SourceHealthAlertSupabase {
  from(
    table: "source_health",
  ): {
    select(
      columns: string,
    ): Promise<{ data: SourceHealthRow[] | null; error: { message: string } | null }>;
  };
}

export interface SourceHealthAlertDeps {
  supabase: SourceHealthAlertSupabase;
  fetch: typeof fetch;
}

const TELEGRAM_API = "https://api.telegram.org/bot";

export function jsonResponse(status: number, payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function readEnv(key: string): string {
  const deno = (globalThis as { Deno?: { env: { get(name: string): string | null } } }).Deno;
  return deno?.env.get(key)?.trim() ?? "";
}

async function sendTelegramAdmin(
  fetchImpl: typeof fetch,
  botToken: string,
  chatId: string,
  text: string,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetchImpl(`${TELEGRAM_API}${botToken}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        disable_web_page_preview: true,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      return { ok: false, error: `HTTP ${res.status} ${detail.slice(0, 200)}` };
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function handleSourceHealthAlertRequest(
  _req: Request,
  deps: SourceHealthAlertDeps,
): Promise<Response> {
  const botToken = readEnv("TELEGRAM_BOT_TOKEN");
  const adminChatId = readEnv("TELEGRAM_ADMIN_CHAT_ID");

  if (!botToken) {
    return jsonResponse(500, {
      ok: false,
      error: "TELEGRAM_BOT_TOKEN tanımlı değil; kaynak sağlığı uyarısı gönderilemez.",
    });
  }
  if (!adminChatId) {
    return jsonResponse(500, {
      ok: false,
      error: "TELEGRAM_ADMIN_CHAT_ID tanımlı değil; yalnızca yönetici kanalı desteklenir.",
    });
  }

  const { data, error } = await deps.supabase.from("source_health").select(
    "source_name,last_success_at,last_failure_at,consecutive_failures,last_error,last_http_status,last_status",
  );

  if (error) {
    return jsonResponse(500, { ok: false, error: `source_health okunamadı: ${error.message}` });
  }

  const now = new Date();
  const rows = data ?? [];
  const alertSources = selectAlertSources(rows, now);

  if (alertSources.length === 0) {
    return jsonResponse(200, { ok: true, healthy: true, alerts: 0, sent: false });
  }

  const message = buildAlertMessage(alertSources, now);
  const sent = await sendTelegramAdmin(deps.fetch, botToken, adminChatId, message);

  if (sent.ok) {
    return jsonResponse(200, {
      ok: true,
      healthy: false,
      alerts: alertSources.length,
      sent: true,
    });
  }

  return jsonResponse(502, {
    ok: false,
    error: `Telegram uyarısı gönderilemedi: ${sent.error ?? "bilinmeyen hata"}`,
    alerts: alertSources.length,
  });
}