// source-health-alert — kaynak sağlığı kırmızı bayraklarını Telegram yönetici
// kanalına kısa bir uyarı olarak gönderir (günde bir 06:00 GMT).
//
// Yalnızca iç servis / pg_cron çağrılarına açıktır (anonim ve tarayıcı isteklerine kapalı).
// Tüm kaynaklar sağlıksa Telegram'a hiçbir şey gönderilmez; arıza varsa TEK mesaj
// TELEGRAM_ADMIN_CHAT_ID adresine gider (public kanal asla kullanılmaz).

import { authorizeRequest } from "../_shared/auth.ts";
import { getServiceClient } from "../_shared/cache.ts";
import {
  buildAlertMessage,
  selectAlertSources,
  type SourceHealthRow,
} from "./logic.ts";

const TELEGRAM_API = "https://api.telegram.org/bot";

function json(status: number, payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function sendTelegramAdmin(
  botToken: string,
  chatId: string,
  text: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const res = await fetch(`${TELEGRAM_API}${botToken}/sendMessage`, {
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

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return json(403, { ok: false, error: "CORS disabled for internal cron function" });
  }

  const auth = await authorizeRequest(req, {
    allowInternal: true,
    allowUser: false,
    allowCors: false,
  });
  if (!auth.ok) return auth.response;

  // Yönetici kanalı yapılandırılmadıysa sessizce atlanmaz; net biçimde başarısız olur.
  const botToken = (Deno.env.get("TELEGRAM_BOT_TOKEN") ?? "").trim();
  const adminChatId = (Deno.env.get("TELEGRAM_ADMIN_CHAT_ID") ?? "").trim();
  if (!botToken) {
    return json(500, {
      ok: false,
      error: "TELEGRAM_BOT_TOKEN tanımlı değil; kaynak sağlığı uyarısı gönderilemez.",
    });
  }
  if (!adminChatId) {
    return json(500, {
      ok: false,
      error: "TELEGRAM_ADMIN_CHAT_ID tanımlı değil; yalnızca yönetici kanalı desteklenir.",
    });
  }

  const sb = getServiceClient();
  if (!sb) {
    return json(500, {
      ok: false,
      error: "Supabase servis anahtarı yok (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY).",
    });
  }

  const { data, error } = await sb
    .from("source_health")
    .select(
      "source_name,last_success_at,last_failure_at,consecutive_failures,last_error,last_http_status,last_status",
    );

  if (error) {
    return json(500, { ok: false, error: `source_health okunamadı: ${error.message}` });
  }

  const now = new Date();
  const rows = (data ?? []) as SourceHealthRow[];
  const alertSources = selectAlertSources(rows, now);

  if (alertSources.length === 0) {
    return json({ ok: true, healthy: true, alerts: 0, sent: false });
  }

  const message = buildAlertMessage(alertSources, now);
  const sent = await sendTelegramAdmin(botToken, adminChatId, message);

  if (!sent.ok) {
    return json(502, {
      ok: false,
      error: `Telegram uyarısı gönderilemedi: ${sent.error}`,
      alerts: alertSources.length,
    });
  }

  return json({
    ok: true,
    healthy: false,
    alerts: alertSources.length,
    sent: true,
  });
});