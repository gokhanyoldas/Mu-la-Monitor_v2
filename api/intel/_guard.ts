// api/intel/_guard.ts
// `api/intel/*` rotaları için ortak güvenlik kapıcısı ve Gemini model yardımcıları.
//
// Amaç (P0 + P1 mimari/güvenlik denetimi):
//   - Tek bir doğru Gemini model adını (`gemini-3.5-flash-lite`) merkezileştirmek,
//   - Origin/Referer allowlist + IP başına hız sınırı + opsiyonel Bearer secret ile
//     kimliksiz dış çağrıların global DoS ve `SUPABASE_SERVICE_ROLE_KEY` yazım spam'ini engellemek,
//   - Gemini 400/404/429 hatalarını sessizce yutmak yerine açıkça sınıflandırıp loglamak.

import crypto from "node:crypto";
import type { IncomingMessage } from "node:http";

/** Depodaki tek geçerli Gemini model adı (AGENTS.md ile hizalı). */
export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";

// Bilinen uydurma/kırık model adları — asla varsayılan olarak kullanılmamalı.
const KNOWN_BOGUS_GEMINI_MODELS = new Set(["gemini-4-hydrogen", "gemini-4", "gemini-3.0-ultra"]);
const GEMINI_MODEL_PATTERN = /^gemini-[0-9][a-z0-9.-]*$/i;

/** `GEMINI_MODEL` env değerini okur; boş/eksikse güvenli varsayılana düşer. */
export function resolveGeminiModel(env: NodeJS.ProcessEnv = process.env): string {
  const raw = typeof env?.GEMINI_MODEL === "string" ? env.GEMINI_MODEL.trim() : "";
  return raw || DEFAULT_GEMINI_MODEL;
}

/** Model adı bilinen uydurma değerlerden değil ve `gemini-<n>...` desenine uyuyorsa true. */
export function isRecognizedGeminiModel(model: string): boolean {
  if (!model) return false;
  if (KNOWN_BOGUS_GEMINI_MODELS.has(model.trim().toLowerCase())) return false;
  return GEMINI_MODEL_PATTERN.test(model.trim());
}

export type GeminiModelErrorKind =
  | "bad_request"
  | "model_not_found"
  | "rate_limited"
  | "server"
  | "unknown";

export interface GeminiModelErrorInfo {
  status: number | null;
  kind: GeminiModelErrorKind;
  message: string;
  /** true ise hata büyük olasılıkla yanlış/erişilemeyen model adından kaynaklanır. */
  modelFault: boolean;
}

function readErrorStatus(err: unknown): number | null {
  if (!err || typeof err !== "object") return null;
  const record = err as Record<string, unknown>;
  const nestedError =
    typeof record.error === "object" && record.error
      ? (record.error as Record<string, unknown>)
      : null;
  const nestedResponse =
    typeof record.response === "object" && record.response
      ? (record.response as Record<string, unknown>)
      : null;

  const candidates = [
    record.status,
    record.code,
    record.statusCode,
    nestedError?.code,
    nestedError?.status,
    nestedResponse?.status,
  ];

  for (const value of candidates) {
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string") {
      const parsed = Number(value);
      if (Number.isFinite(parsed) && parsed >= 400) return parsed;
      if (/RESOURCE_EXHAUSTED|QUOTA/i.test(value)) return 429;
      if (/NOT_FOUND|UNSUPPORTED/i.test(value)) return 404;
      if (/INVALID_ARGUMENT|BAD_REQUEST/i.test(value)) return 400;
    }
  }
  return null;
}

function readErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === "string") return err;
  if (err && typeof err === "object") {
    const record = err as Record<string, unknown>;
    if (typeof record.message === "string") return record.message;
    const nestedError =
      typeof record.error === "object" && record.error
        ? (record.error as Record<string, unknown>)
        : null;
    if (nestedError && typeof nestedError.message === "string") return nestedError.message;
  }
  return String(err ?? "");
}

/** Gemini hatalarını 400 (bad_request) / 404 (model_not_found) / 429 (rate_limited) olarak sınıflandırır. */
export function classifyGeminiModelError(err: unknown): GeminiModelErrorInfo {
  const status = readErrorStatus(err);
  const message = readErrorMessage(err);
  const lower = message.toLowerCase();

  let kind: GeminiModelErrorKind = "unknown";
  if (status === 429 || /resource_exhausted|"code"\s*:\s*429|\b429\b|quota|rate[- ]?limit/i.test(message)) {
    kind = "rate_limited";
  } else if (
    status === 404 ||
    /not found|not_found|unsupported model|unknown model|does not exist|model not found|is not supported for/.test(
      lower
    )
  ) {
    kind = "model_not_found";
  } else if (status === 400 || /invalid argument|invalid_argument|bad request|request contains an invalid/.test(lower)) {
    kind = "bad_request";
  } else if (status !== null && status >= 500) {
    kind = "server";
  }

  return {
    status,
    kind,
    message,
    modelFault: kind === "model_not_found" || kind === "bad_request",
  };
}

/**
 * Model erişim hatalarını sessizce yutmak yerine açıkça loglar.
 * 429 → `warn`, 400/404 (model kaynaklı) → `error`.
 */
export function logGeminiModelError(
  context: string,
  model: string,
  err: unknown
): GeminiModelErrorInfo {
  const info = classifyGeminiModelError(err);
  const line = `[${context}] Gemini model erişim hatası — model="${model}" HTTP ${
    info.status ?? "?"
  } (${info.kind}): ${info.message.slice(0, 300)}`;
  if (info.kind === "rate_limited") {
    console.warn(line);
  } else if (info.modelFault) {
    console.error(line);
  }
  return info;
}

// ---------------------------------------------------------------------------
// Origin / Referer allowlist
// ---------------------------------------------------------------------------

export const DEFAULT_ALLOWED_ORIGINS = ["https://muglamonitor.vercel.app"];
const LOCAL_ORIGIN_PATTERN =
  /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:\d+)?$/i;

export function isProductionEnv(env: NodeJS.ProcessEnv = process.env): boolean {
  const flag = String(env?.VERCEL_ENV || env?.NODE_ENV || "").toLowerCase();
  return flag === "production";
}

/** Varsayılan allowlist + `ALLOWED_ORIGINS` (virgül/boşluk ayrımlı) ek kaynakları döndürür. */
export function resolveAllowedOrigins(env: NodeJS.ProcessEnv = process.env): string[] {
  const extra = String(env?.ALLOWED_ORIGINS || "")
    .split(/[,\s]+/)
    .map((item) => item.trim())
    .filter(Boolean);
  return [...DEFAULT_ALLOWED_ORIGINS, ...extra];
}

function normalizeOrigin(origin: string): string {
  return origin.trim().toLowerCase().replace(/\/+$/, "");
}

/**
 * `origin` allowlist'te mi? Üretim dışı ortamlarda localhost/127.0.0.1 serbesttir.
 */
export function isAllowedOrigin(
  origin: string,
  options?: { env?: NodeJS.ProcessEnv; allowDevOrigins?: boolean }
): boolean {
  if (!origin) return false;
  const normalized = normalizeOrigin(origin);
  const allowDev = options?.allowDevOrigins ?? !isProductionEnv(options?.env);
  if (allowDev && LOCAL_ORIGIN_PATTERN.test(normalized)) return true;
  return resolveAllowedOrigins(options?.env).some(
    (allowed) => normalizeOrigin(allowed) === normalized
  );
}

// ---------------------------------------------------------------------------
// İstek yardımcıları
// ---------------------------------------------------------------------------

export type GuardRequest = IncomingMessage & { method?: string; body?: unknown };

function headerValue(req: GuardRequest, name: string): string {
  const headers = req?.headers as Record<string, unknown> | undefined;
  if (!headers) return "";
  const raw = headers[name] ?? headers[name.toLowerCase()];
  if (Array.isArray(raw)) return String(raw[0] ?? "").trim();
  return typeof raw === "string" ? raw.trim() : "";
}

/** `Origin` yoksa `Referer` başlığından kaynağı türetir. */
export function resolveRequestOrigin(req: GuardRequest): string {
  const origin = headerValue(req, "origin");
  if (origin && origin !== "null") return origin;
  const referer = headerValue(req, "referer") || headerValue(req, "referrer");
  if (referer) {
    try {
      return new URL(referer).origin;
    } catch {
      return "";
    }
  }
  return "";
}

/** `X-Forwarded-For` → `X-Real-IP` → socket adresi sırasıyla istemci IP'sini çözer. */
export function extractClientIp(req: GuardRequest): string {
  const forwarded = headerValue(req, "x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim();
  const realIp = headerValue(req, "x-real-ip");
  if (realIp) return realIp;
  const socket = (req as { socket?: { remoteAddress?: string } })?.socket;
  return socket?.remoteAddress || "unknown";
}

// ---------------------------------------------------------------------------
// IP başına hız sınırı (sliding window, in-memory)
// ---------------------------------------------------------------------------

export interface IntelRateLimitConfig {
  windowMs: number;
  max: number;
}

export interface IntelRateLimitState {
  allowed: boolean;
  remaining: number;
  retryAfterMs: number;
}

export const DEFAULT_INTEL_RATE_LIMIT: IntelRateLimitConfig = { windowMs: 60_000, max: 20 };
const RATE_LIMIT_BUCKETS = new Map<string, number[]>();

/** Test yardımcısı: tüm hız sınırı kovalarını temizler. */
export function resetIntelRateLimits(): void {
  RATE_LIMIT_BUCKETS.clear();
}

export function checkIntelRateLimit(
  ip: string,
  config: IntelRateLimitConfig = DEFAULT_INTEL_RATE_LIMIT,
  now = Date.now()
): IntelRateLimitState {
  const key = ip || "unknown";
  const windowStart = now - config.windowMs;
  const hits = (RATE_LIMIT_BUCKETS.get(key) ?? []).filter((timestamp) => timestamp > windowStart);

  if (hits.length >= config.max) {
    RATE_LIMIT_BUCKETS.set(key, hits);
    return {
      allowed: false,
      remaining: 0,
      retryAfterMs: Math.max(0, hits[0] + config.windowMs - now),
    };
  }

  hits.push(now);
  RATE_LIMIT_BUCKETS.set(key, hits);

  if (RATE_LIMIT_BUCKETS.size > 5000) {
    for (const [bucketKey, timestamps] of RATE_LIMIT_BUCKETS) {
      if (timestamps.every((timestamp) => timestamp <= windowStart)) {
        RATE_LIMIT_BUCKETS.delete(bucketKey);
      }
    }
  }

  return { allowed: true, remaining: Math.max(0, config.max - hits.length), retryAfterMs: 0 };
}

/** Base64 (data-URL dahil) bir görselin çözülmüş byte boyutunu tahmin eder. */
export function measureBase64Bytes(value: unknown): number {
  if (typeof value !== "string" || value.length === 0) return 0;
  const commaIndex = value.indexOf(",");
  const clean = commaIndex >= 0 ? value.slice(commaIndex + 1) : value;
  const padding = clean.endsWith("==") ? 2 : clean.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((clean.length * 3) / 4) - padding);
}

// ---------------------------------------------------------------------------
// Kapıcı orkestrasyonu
// ---------------------------------------------------------------------------

export interface IntelGuardFailure {
  status: number;
  body: Record<string, unknown>;
}

export interface IntelGuardOptions {
  route: string;
  env?: NodeJS.ProcessEnv;
  rateLimit?: IntelRateLimitConfig | false;
  /** false verilirse Bearer secret kontrolü devre dışı kalır. */
  acceptSecret?: boolean;
}

/** Opsiyonel paylaşılan secret: `INTEL_API_SECRET` veya mevcut `CRON_SECRET`. */
export function resolveIntelSecret(env: NodeJS.ProcessEnv = process.env): string {
  return String(env?.INTEL_API_SECRET || env?.CRON_SECRET || "").trim();
}

function timingSafeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * `api/intel/*` rotalarının ortak kapıcısı.
 * Kurallar (sırayla):
 *   1. Yapılandırılmış secret varsa yanlış Bearer → 401.
 *   2. Geçerli Bearer yoksa Origin/Referer allowlist (üretimde Origin zorunlu) → 403.
 *   3. IP başına hız sınırı → 429.
 * İhlal yoksa `null` döner.
 */
export function evaluateIntelGuards(
  req: GuardRequest,
  options: IntelGuardOptions
): IntelGuardFailure | null {
  const env = options.env ?? process.env;
  const secret = options.acceptSecret === false ? "" : resolveIntelSecret(env);
  const authorization = headerValue(req, "authorization");
  const providedToken = authorization.toLowerCase().startsWith("bearer ")
    ? authorization.slice(7).trim()
    : "";
  const bearerOk = Boolean(secret && providedToken && timingSafeEqual(providedToken, secret));

  if (secret && providedToken && !bearerOk) {
    return { status: 401, body: { ok: false, error: "Yetkisiz: geçersiz Bearer anahtarı." } };
  }

  if (!bearerOk) {
    const origin = resolveRequestOrigin(req);
    if (origin) {
      if (!isAllowedOrigin(origin, { env })) {
        return {
          status: 403,
          body: { ok: false, error: "İzin verilmeyen kaynak (Origin/Referer)." },
        };
      }
    } else if (isProductionEnv(env)) {
      return { status: 403, body: { ok: false, error: "Origin/Referer doğrulaması başarısız." } };
    }
  }

  const rateLimitConfig =
    options.rateLimit === false ? null : options.rateLimit ?? DEFAULT_INTEL_RATE_LIMIT;
  if (rateLimitConfig) {
    const ip = extractClientIp(req);
    const state = checkIntelRateLimit(ip, rateLimitConfig);
    if (!state.allowed) {
      return {
        status: 429,
        body: {
          ok: false,
          error: "Çok fazla istek — lütfen kısa süre sonra tekrar deneyin.",
          retryAfterMs: state.retryAfterMs,
        },
      };
    }
  }

  return null;
}
