import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// --- Deno global stub (edge functions use Deno.serve / Deno.env at module load) ---
vi.stubGlobal("Deno", {
  serve: vi.fn(),
  env: { get: () => "" },
} as any);

// --- esm.sh supabase-js mock (Deno edge function import in _shared/cache.ts) ---
vi.mock("https://esm.sh/@supabase/supabase-js@2", () => ({
  createClient: vi.fn(() => ({})),
}));

// --- log module mock ---
const logErrorSpy = vi.hoisted(() => vi.fn());
vi.mock("../../supabase/functions/_shared/log.ts", () => ({
  logError: logErrorSpy,
  logWarn: vi.fn(),
  logCron: vi.fn(),
  logEvent: vi.fn(),
}));

import { writeLiveCache, type CacheWriteResult, __resetSupportsLastCheckedAt } from "../../supabase/functions/_shared/cache.ts";
import { fetchTomTomSegment } from "../../supabase/functions/_shared/tomtom.ts";

// ---------- mock Supabase client ----------

interface MockChain {
  select: ReturnType<typeof vi.fn>;
  eq: ReturnType<typeof vi.fn>;
  limit: ReturnType<typeof vi.fn>;
  maybeSingle: ReturnType<typeof vi.fn>;
  update: ReturnType<typeof vi.fn>;
  upsert: ReturnType<typeof vi.fn>;
}

function makeClient(rows: Record<string, unknown>[], updateShouldFail = false, upsertShouldFail = false) {
  let stored: Record<string, unknown> | null = rows.length > 0 ? rows[0] : null;

  const chain: MockChain = {
    select: vi.fn(() => chain),
    eq: vi.fn(() => chain),
    limit: vi.fn(async () => ({ error: null })),
    maybeSingle: vi.fn(async () => ({ data: stored, error: null })),
    update: vi.fn(() => ({
      eq: vi.fn(async () => {
        if (updateShouldFail) return { error: new Error("db update failed") };
        if (stored) Object.assign(stored, { last_checked_at: "2026-12-30T10:00:00.000Z" });
        return { error: null };
      }),
    })),
    upsert: vi.fn(async (payload: unknown) => {
      if (upsertShouldFail) return { error: new Error("db write failed") };
      stored = payload as Record<string, unknown>;
      return { error: null };
    }),
  };

  const client = {
    from: vi.fn((_table: string) => chain),
  };

  return { client, getStored: () => stored };
}

/**
 * `last_checked_at` sütununun yok olduğu gibi davranan istemci: `supportsLastCheckedAt`
 * kontrolü hatalı döner, ardından sütunsuz select/update/upsert ile çalışır.
 */
function makeClientWithoutLastCheckedAt(rows: Record<string, unknown>[]) {
  let stored: Record<string, unknown> | null = rows.length > 0 ? rows[0] : null;

  const chain: MockChain = {
    select: vi.fn(() => chain),
    eq: vi.fn(() => chain),
    limit: vi.fn(async () => ({ error: { message: 'column "last_checked_at" does not exist' } })),
    maybeSingle: vi.fn(async () => ({ data: stored, error: null })),
    update: vi.fn(() => ({
      eq: vi.fn(async () => {
        if (stored) Object.assign(stored, { last_checked_at: "2026-12-30T10:00:00.000Z" });
        return { error: null };
      }),
    })),
    upsert: vi.fn(async (payload: unknown) => {
      stored = payload as Record<string, unknown>;
      return { error: null };
    }),
  };

  const client = {
    from: vi.fn((_table: string) => chain),
  };

  return { client, getStored: () => stored };
}

const basePayload = { hotspots: [{ name: "Bodrum", density: 40 }], source: "TomTom" };

describe("writeLiveCache — last_checked_at", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-30T10:00:00Z"));
    logErrorSpy.mockClear();
    __resetSupportsLastCheckedAt();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("veri aynıyken bile başarılı çekimde last_checked_at güncellenir", async () => {
    const now = "2026-12-30T10:00:00.000Z";
    const existing = {
      data: basePayload,
      error: null,
      last_checked_at: "2026-12-30T09:00:00.000Z",
    };
    const { client, getStored } = makeClient([existing]);

    const result = await writeLiveCache(
      "traffic_density",
      basePayload,
      5 * 60 * 1000,
      "TomTom",
      false,
      client as unknown,
    );

    expect(result.skipped).toBe(true);
    expect(result.reason).toBe("unchanged");
    expect(result.lastCheckedAt).toBe(now);
    const stored = getStored();
    expect(stored!.last_checked_at).toBe(now);
    // fetched_at değişmez (veri aynı, content-based skip)
    expect(stored!.fetched_at).toBeUndefined();
  });

  it("veri değiştiyse fetched_at ve last_checked_at ikisi de güncellenir", async () => {
    const now = "2026-12-30T10:00:00.000Z";
    const existing = {
      data: { hotspots: [{ name: "Bodrum", density: 99 }] },
      error: null,
      last_checked_at: "2026-12-30T09:00:00.000Z",
    };
    const { client, getStored } = makeClient([existing]);
    const newPayload = { hotspots: [{ name: "Bodrum", density: 40 }], source: "TomTom" };

    const result = await writeLiveCache(
      "traffic_density",
      newPayload,
      5 * 60 * 1000,
      "TomTom",
      false,
      client as unknown,
    );

    expect(result.written).toBe(true);
    expect(result.lastCheckedAt).toBe(now);
    const stored = getStored();
    expect(stored!.fetched_at).toBe(now);
    expect(stored!.last_checked_at).toBe(now);
  });

  it("DB yazım hatasında last_checked_at güncellenmez, reason 'error' döner", async () => {
    const existing = {
      data: basePayload,
      error: null,
      last_checked_at: "2026-12-30T09:00:00.000Z",
    };
    const { client, getStored } = makeClient([existing], true);

    const result = await writeLiveCache(
      "traffic_density",
      basePayload,
      5 * 60 * 1000,
      "TomTom",
      false,
      client as unknown,
    );

    expect(result.written).toBe(false);
    expect(result.reason).toBe("error");
    expect(result.lastCheckedAt).toBeUndefined();
    const stored = getStored();
    expect(stored!.last_checked_at).toBe("2026-12-30T09:00:00.000Z");
  });

  it("istemci yoksa no-client döner ve yazılmaz", async () => {
    const result = await writeLiveCache(
      "traffic_density",
      basePayload,
      5 * 60 * 1000,
      undefined,
      false,
      null,
    );

    expect(result.skipped).toBe(true);
    expect(result.reason).toBe("no-client");
    expect(result.written).toBe(false);
  });

  it("last_checked_at sütunu yoksa eski select/upsert'e düşer, lastCheckedAt null döner", async () => {
    const now = "2026-12-30T10:00:00.000Z";
    const existing = {
      data: basePayload,
      error: null,
    };
    const { client, getStored } = makeClientWithoutLastCheckedAt([existing]);

    const result = await writeLiveCache(
      "traffic_density",
      basePayload,
      5 * 60 * 1000,
      "TomTom",
      false,
      client as unknown,
    );

    // Sütun yok: skip olur ancak lastCheckedAt null (touche yapılmadı)
    expect(result.skipped).toBe(true);
    expect(result.reason).toBe("unchanged");
    expect(result.lastCheckedAt).toBeNull();
    const stored = getStored();
    // upsert'ta last_checked_at yazılmamış
    expect(stored!.last_checked_at).toBeUndefined();
  });
});

// ---------- TomTom HTTP status logging (reference-data) ----------

describe("reference-data — TomTom hata günlüğü", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    logErrorSpy.mockClear();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("TomTom HTTP hata durumunda status kodu ve mesajı loglanır, API anahtarı loglanmaz", async () => {
    const errorBody = '{"error":"Invalid API key"}';
    const response = new Response(errorBody, {
      status: 401,
      statusText: "Unauthorized",
      headers: { "Content-Type": "application/json" },
    });
    globalThis.fetch = vi.fn(async () => response) as any;

    try {
      await fetchTomTomSegment("secret-tomtom-key-abc123", 37.0343, 27.4304);
    } catch {
      // expected throw on non-ok response
    }

    expect(logErrorSpy).toHaveBeenCalled();
    const call = logErrorSpy.mock.calls[0];
    const meta = call[2] as Record<string, unknown>;
    expect(meta.status).toBe(401);
    expect(String(meta.body)).toContain("Invalid API key");
    // API anahtarı (key= veya direkt değer) meta içinde yer almayacak
    const metaJson = JSON.stringify(meta);
    expect(metaJson).not.toContain("secret-tomtom-key");
    expect(metaJson).not.toMatch(/key=/);
  });
});
