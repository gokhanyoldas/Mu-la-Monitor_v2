import type { IncomingMessage, ServerResponse } from "node:http";

type VercelRequest = IncomingMessage & { method?: string };
type VercelResponse = ServerResponse & {
  status?: (code: number) => VercelResponse;
  json?: (body: unknown) => void;
};

/** Depodaki tek geçerli Gemini model adı (AGENTS.md / _guard ile hizalı). */
const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";

// Bilinen uydurma/kırık model adları — asla varsayılan olarak kullanılmamalı.
const KNOWN_BOGUS_GEMINI_MODELS = new Set(["gemini-4-hydrogen", "gemini-4", "gemini-3.0-ultra"]);
const GEMINI_MODEL_PATTERN = /^gemini-[0-9][a-z0-9.-]*$/i;

function resolveGeminiModel(env: NodeJS.ProcessEnv = process.env): string {
  const raw = typeof env?.GEMINI_MODEL === "string" ? env.GEMINI_MODEL.trim() : "";
  return raw || DEFAULT_GEMINI_MODEL;
}

function isRecognizedGeminiModel(model: string): boolean {
  if (!model) return false;
  if (KNOWN_BOGUS_GEMINI_MODELS.has(model.trim().toLowerCase())) return false;
  return GEMINI_MODEL_PATTERN.test(model.trim());
}

export interface HealthPayload {
  ok: boolean;
  geminiConfigured: boolean;
  model: string;
  modelRecognized: boolean;
  runtime: string;
  error?: string;
  /** ISO timestamp of the health check (useful for smoke / monitoring). */
  checkedAt?: string;
}

/**
 * Sağlık yanıtını üretir. Yapılandırılan `GEMINI_MODEL` tanınmıyorsa (ör. eski
 * uydurma `gemini-4-hydrogen`) açıkça uyarır ve `ok: false` + `error` alanıyla raporlar.
 *
 * Bu fonksiyon asla throw etmemelidir; hata durumunda degrade payload döner.
 *
 * Not: Bu dosya bilerek `api/intel/_guard.ts` import etmez. Vercel serverless
 * cold-start / module-load sırasında _guard (crypto vb.) yüzünden
 * FUNCTION_INVOCATION_FAILED oluşmasını engellemek için health yolu izole tutulur.
 */
export function buildHealthPayload(env: NodeJS.ProcessEnv = process.env): HealthPayload {
  const checkedAt = new Date().toISOString();

  try {
    const model = resolveGeminiModel(env);
    const geminiConfigured = Boolean(env?.GEMINI_API_KEY);
    const modelRecognized = isRecognizedGeminiModel(model);

    const payload: HealthPayload = {
      ok: modelRecognized,
      geminiConfigured,
      model,
      modelRecognized,
      runtime: "vercel-serverless",
      checkedAt,
    };

    if (!modelRecognized) {
      payload.error = `Tanınmayan GEMINI_MODEL: "${model}". Beklenen: "${DEFAULT_GEMINI_MODEL}".`;
      console.error(
        `[/api/health] Geçersiz GEMINI_MODEL: "${model}" — beklenen "${DEFAULT_GEMINI_MODEL}". ` +
          `Bu model adı 400/404 üretebilir; env değerini düzeltin.`
      );
    }

    return payload;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[/api/health] buildHealthPayload failed: ${message}`);
    return {
      ok: false,
      geminiConfigured: Boolean(env?.GEMINI_API_KEY),
      model: String(env?.GEMINI_MODEL || DEFAULT_GEMINI_MODEL || "unknown"),
      modelRecognized: false,
      runtime: "vercel-serverless",
      error: `Health payload oluşturulamadı: ${message.slice(0, 200)}`,
      checkedAt,
    };
  }
}

function sendJson(res: VercelResponse, statusCode: number, body: unknown): void {
  try {
    if (typeof res.status === "function" && typeof res.json === "function") {
      res.status(statusCode).json(body);
      return;
    }
    res.statusCode = statusCode;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.end(JSON.stringify(body));
  } catch (sendErr) {
    console.error("[/api/health] response write failed", sendErr);
  }
}

/**
 * Vercel serverless entry. Asla unhandled exception fırlatmaz.
 * Monitoring / smoke testleri için her zaman yapılandırılmış JSON döner.
 */
export default function handler(_req: VercelRequest, res: VercelResponse) {
  try {
    const payload = buildHealthPayload();
    // Health endpoint monitoring için 200 döner; `ok: false` ile degrade durumu bildirilir.
    sendJson(res, 200, payload);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[/api/health] unhandled handler error: ${message}`);
    sendJson(res, 200, {
      ok: false,
      geminiConfigured: false,
      model: "unknown",
      modelRecognized: false,
      runtime: "vercel-serverless",
      error: `Handler hatası: ${message.slice(0, 200)}`,
      checkedAt: new Date().toISOString(),
    } satisfies HealthPayload);
  }
}
