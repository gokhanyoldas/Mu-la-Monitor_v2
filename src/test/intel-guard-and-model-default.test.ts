import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import type { ServerResponse } from "node:http";
import {
  DEFAULT_GEMINI_MODEL,
  resolveGeminiModel,
  isRecognizedGeminiModel,
  classifyGeminiModelError,
  logGeminiModelError,
  isAllowedOrigin,
  resolveAllowedOrigins,
  evaluateIntelGuards,
  checkIntelRateLimit,
  resetIntelRateLimits,
  measureBase64Bytes,
  extractClientIp,
  type GuardRequest,
} from "../../api/intel/_guard.ts";
import { buildHealthPayload } from "../../api/health.ts";
import {
  AGENT_MODEL,
  reportGeminiModelFailure,
  readGeminiErrorStatus,
} from "../../scripts/run-autonomous-agent.mjs";

function makeReq(
  overrides: { headers?: Record<string, string>; body?: unknown; method?: string } = {}
): GuardRequest {
  return {
    method: overrides.method ?? "POST",
    headers: overrides.headers ?? {},
    body: overrides.body,
  } as unknown as GuardRequest;
}

describe("P0 — Gemini model varsayılanı", () => {
  it("uygulama genelinde varsayılan model gemini-3.5-flash-lite", () => {
    expect(DEFAULT_GEMINI_MODEL).toBe("gemini-3.5-flash-lite");
    expect(resolveGeminiModel({} as NodeJS.ProcessEnv)).toBe("gemini-3.5-flash-lite");
    expect(resolveGeminiModel({ GEMINI_MODEL: "   " } as NodeJS.ProcessEnv)).toBe(
      "gemini-3.5-flash-lite"
    );
    expect(AGENT_MODEL).toBe("gemini-3.5-flash-lite");
  });

  it("açık GEMINI_MODEL env değeri varsayılanı geçersiz kılar", () => {
    expect(resolveGeminiModel({ GEMINI_MODEL: "gemini-3.1-pro" } as NodeJS.ProcessEnv)).toBe(
      "gemini-3.1-pro"
    );
  });

  it("uydurma model adı (gemini-4-hydrogen) tanınmaz", () => {
    expect(isRecognizedGeminiModel("gemini-3.5-flash-lite")).toBe(true);
    expect(isRecognizedGeminiModel("gemini-4-hydrogen")).toBe(false);
  });

  it("sağlık ucu tanınmayan modeli ok:false + hata ile raporlar", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const payload = buildHealthPayload({ GEMINI_MODEL: "gemini-4-hydrogen" } as NodeJS.ProcessEnv);
    expect(payload.ok).toBe(false);
    expect(payload.modelRecognized).toBe(false);
    expect(payload.error).toContain("gemini-4-hydrogen");
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it("sağlıklı yapılandırmada ok:true ve doğru model", () => {
    const payload = buildHealthPayload({ GEMINI_API_KEY: "k" } as NodeJS.ProcessEnv);
    expect(payload.ok).toBe(true);
    expect(payload.model).toBe("gemini-3.5-flash-lite");
    expect(payload.geminiConfigured).toBe(true);
  });
});

describe("P0 — 400/404/429 hata raporlama", () => {
  it("Gemini hatalarını sınıflandırır", () => {
    expect(classifyGeminiModelError({ status: 404 }).kind).toBe("model_not_found");
    expect(classifyGeminiModelError({ status: 429 }).kind).toBe("rate_limited");
    expect(classifyGeminiModelError(new Error("400 INVALID_ARGUMENT")).kind).toBe("bad_request");
  });

  it("logGeminiModelError 404 → error, 429 → warn", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    logGeminiModelError("test-ctx", "gemini-3.5-flash-lite", {
      status: 404,
      message: "model not found",
    });
    expect(errorSpy).toHaveBeenCalled();
    logGeminiModelError("test-ctx", "gemini-3.5-flash-lite", { status: 429, message: "quota" });
    expect(warnSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
    warnSpy.mockRestore();
  });

  it("ajan yardımcıları hata durumunu çözer ve loglar", () => {
    expect(readGeminiErrorStatus({ status: 404 })).toBe(404);
    expect(readGeminiErrorStatus(new Error("HTTP 400 bad request"))).toBe(400);
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    reportGeminiModelFailure("[1. Ajan]", AGENT_MODEL, 404, "model bulunamadı");
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });
});

describe("P1 — api/intel/* kapıcısı (auth + rate limit)", () => {
  beforeEach(() => resetIntelRateLimits());
  afterEach(() => resetIntelRateLimits());

  const prodEnv = { VERCEL_ENV: "production" } as NodeJS.ProcessEnv;

  it("allowlist dışı Origin'i reddeder (403)", () => {
    const res = evaluateIntelGuards(
      makeReq({ headers: { origin: "https://evil.example.com" } }),
      { route: "topic-grounding", env: prodEnv }
    );
    expect(res?.status).toBe(403);
  });

  it("allowlist Origin'e izin verir", () => {
    const res = evaluateIntelGuards(
      makeReq({ headers: { origin: "https://muglamonitor.vercel.app" } }),
      { route: "topic-grounding", env: prodEnv }
    );
    expect(res).toBeNull();
  });

  it("üretim dışı ortamda localhost Origin serbesttir", () => {
    expect(
      isAllowedOrigin("http://localhost:5173", {
        env: { NODE_ENV: "development" } as NodeJS.ProcessEnv,
      })
    ).toBe(true);
    expect(resolveAllowedOrigins({} as NodeJS.ProcessEnv)).toContain(
      "https://muglamonitor.vercel.app"
    );
  });

  it("üretimde Origin/Referer yoksa reddeder (403)", () => {
    const res = evaluateIntelGuards(makeReq({ headers: {} }), {
      route: "topic-grounding",
      env: prodEnv,
    });
    expect(res?.status).toBe(403);
  });

  it("yapılandırılmış secret'e yanlış Bearer → 401", () => {
    const env = { INTEL_API_SECRET: "s3cret", VERCEL_ENV: "production" } as NodeJS.ProcessEnv;
    const res = evaluateIntelGuards(makeReq({ headers: { authorization: "Bearer wrong" } }), {
      route: "topic-grounding",
      env,
    });
    expect(res?.status).toBe(401);
  });

  it("doğru Bearer secret Origin olmadan da geçer", () => {
    const env = { INTEL_API_SECRET: "s3cret", VERCEL_ENV: "production" } as NodeJS.ProcessEnv;
    const res = evaluateIntelGuards(makeReq({ headers: { authorization: "Bearer s3cret" } }), {
      route: "topic-grounding",
      env,
      rateLimit: false,
    });
    expect(res).toBeNull();
  });

  it("IP başına hız sınırı 429 üretir, diğer IP'ler etkilenmez", () => {
    const config = { windowMs: 60_000, max: 2 };
    const reqA = makeReq({ headers: { "x-forwarded-for": "9.9.9.9" } });
    expect(evaluateIntelGuards(reqA, { route: "r", rateLimit: config })).toBeNull();
    expect(evaluateIntelGuards(reqA, { route: "r", rateLimit: config })).toBeNull();
    const blocked = evaluateIntelGuards(reqA, { route: "r", rateLimit: config });
    expect(blocked?.status).toBe(429);
    expect(typeof blocked?.body.retryAfterMs).toBe("number");

    const reqB = makeReq({ headers: { "x-forwarded-for": "8.8.8.8" } });
    expect(evaluateIntelGuards(reqB, { route: "r", rateLimit: config })).toBeNull();
  });

  it("checkIntelRateLimit pencereyi aşınca engeller", () => {
    const config = { windowMs: 1000, max: 1 };
    expect(checkIntelRateLimit("5.5.5.5", config, 0).allowed).toBe(true);
    const state = checkIntelRateLimit("5.5.5.5", config, 100);
    expect(state.allowed).toBe(false);
    // Pencere dışına çıkınca tekrar izin verilir
    expect(checkIntelRateLimit("5.5.5.5", config, 2000).allowed).toBe(true);
  });

  it("extractClientIp X-Forwarded-For ilk adresi okur", () => {
    expect(extractClientIp(makeReq({ headers: { "x-forwarded-for": "1.1.1.1, 2.2.2.2" } }))).toBe(
      "1.1.1.1"
    );
  });
});

describe("P1 — analyze-post base64 payload sınırı", () => {
  it("measureBase64Bytes data-URL ve padding hesabı", () => {
    expect(measureBase64Bytes("")).toBe(0);
    expect(measureBase64Bytes("AAAA")).toBe(3);
    expect(measureBase64Bytes("AA==")).toBe(1);
    expect(measureBase64Bytes("data:image/png;base64,AAAA")).toBe(3);
  });

  it("sınır üstü görsel 413 ile reddedilir", async () => {
    resetIntelRateLimits();
    const mod = await import("../../api/intel/analyze-post.ts");
    const handler = mod.default;
    expect(mod.MAX_ANALYZE_IMAGE_BYTES).toBe(4 * 1024 * 1024);

    const huge = "A".repeat(Math.ceil(((4 * 1024 * 1024) + 2048) * 4 / 3) + 8);
    expect(measureBase64Bytes(huge)).toBeGreaterThan(mod.MAX_ANALYZE_IMAGE_BYTES);

    const captured: { status?: number; body?: unknown } = {};
    const res = {
      statusCode: 0,
      status(code: number) {
        this.statusCode = code;
        captured.status = code;
        return this;
      },
      json(body: unknown) {
        captured.body = body;
        return this;
      },
    };

    await handler(
      makeReq({ body: { text: "test", imageBase64: huge } }) as unknown as Parameters<
        typeof handler
      >[0],
      res as unknown as ServerResponse as unknown as Parameters<typeof handler>[1]
    );

    expect(captured.status).toBe(413);
  });
});
