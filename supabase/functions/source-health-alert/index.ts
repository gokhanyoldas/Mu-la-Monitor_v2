// source-health-alert — kaynak sağlığı kırmızı bayraklarını Telegram yönetici
// kanalına kısa bir uyarı olarak gönderir (günde bir 06:00 GMT).
//
// Yalnızca iç servis / pg_cron çağrılarına açıktır (anonim ve tarayıcı isteklerine kapalı).
// Tüm kaynaklar sağlıksa Telegram'a hiçbir şey gönderilmez; arıza varsa TEK mesaj
// TELEGRAM_ADMIN_CHAT_ID adresine gider (public kanal asla kullanılmaz).

import { authorizeRequest } from "../_shared/auth.ts";
import { getServiceClient } from "../_shared/cache.ts";
import {
  handleSourceHealthAlertRequest,
  jsonResponse,
  type SourceHealthAlertDeps,
} from "./handler.ts";
import type { SourceHealthRow } from "./logic.ts";

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return jsonResponse(403, { ok: false, error: "CORS disabled for internal cron function" });
  }

  const auth = await authorizeRequest(req, {
    allowInternal: true,
    allowUser: false,
    allowCors: false,
  });
  if (!auth.ok) return auth.response;

  const sb = getServiceClient();
  if (!sb) {
    return jsonResponse(500, {
      ok: false,
      error: "Supabase servis anahtarı yok (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY).",
    });
  }

  const deps: SourceHealthAlertDeps = {
    supabase: {
      from: (table) => ({
        select: async (columns: string) => {
          const { data, error } = await sb.from(table).select(columns);
          return { data: (data ?? []) as unknown as SourceHealthRow[], error };
        },
      }),
    },
    fetch,
  };

  return handleSourceHealthAlertRequest(req, deps);
});
