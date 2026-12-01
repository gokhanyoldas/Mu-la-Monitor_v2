import type { IncomingMessage, ServerResponse } from "node:http";
import {
  DEFAULT_GEMINI_MODEL,
  classifyGeminiModelError,
  isRecognizedGeminiModel,
  resolveGeminiModel,
} from "./intel/_guard.ts";

type VercelRequest = IncomingMessage & { method?: string };
type VercelResponse = ServerResponse & {
  status?: (code: number) => VercelResponse;
  json?: (body: unknown) => void;
};

export interface HealthPayload {
  ok: boolean;
  geminiConfigured: boolean;
  model: string;
  modelRecognized: boolean;
  runtime: string;
  error?: string;
}

/**
 * Sağlık yanıtını üretir. Yapılandırılan `GEMINI_MODEL` tanınmıyorsa (ör. eski
 * uydurma `gemini-4-hydrogen`) artık sessizce `ok: true` dönmek yerine açıkça
 * uyarır ve `ok: false` + `error` alanıyla raporlar.
 */
export function buildHealthPayload(env: NodeJS.ProcessEnv = process.env): HealthPayload {
  const model = resolveGeminiModel(env);
  const geminiConfigured = Boolean(env?.GEMINI_API_KEY);
  const modelRecognized = isRecognizedGeminiModel(model);
  const payload: HealthPayload = {
    ok: modelRecognized,
    geminiConfigured,
    model,
    modelRecognized,
    runtime: "vercel-serverless",
  };

  if (!modelRecognized) {
    payload.error = `Tanınmayan GEMINI_MODEL: "${model}". Beklenen: "${DEFAULT_GEMINI_MODEL}".`;
    console.error(
      `[/api/health] Geçersiz GEMINI_MODEL: "${model}" — beklenen "${DEFAULT_GEMINI_MODEL}". ` +
        `Bu model adı 400/404 üretebilir; env değerini düzeltin.`
    );
  }

  return payload;
}

export default function handler(_req: VercelRequest, res: VercelResponse) {
  const payload = buildHealthPayload();

  if (typeof res.status === "function" && typeof res.json === "function") {
    return res.status(200).json(payload);
  }
  res.statusCode = 200;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(payload));
}

// `classifyGeminiModelError` diğer sunucu uçlarıyla paylaşılan ortak sınıflandırıcıdır;
// sağlık ucu için de tek kaynak olarak dışa aktarılır.
export { classifyGeminiModelError };
