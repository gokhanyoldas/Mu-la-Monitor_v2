import { describe, it, expect, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { classifyFetchError, fetchWithRetry } from "../../supabase/functions/_shared/fetch.ts";
import { describeSourceFailure, RESILIENT_SOURCES } from "../../supabase/functions/_shared/source-endpoints.ts";

const realFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = realFetch;
  vi.restoreAllMocks();
});

describe("fetch hata sınıflandırma", () => {
  it("UnknownIssuer (eksik ara sertifika) TLS zinciri sorunu olarak işaretlenir", () => {
    const c = classifyFetchError("fetch failed: invalid peer certificate: UnknownIssuer");
    expect(c.kind).toBe("tls");
    expect(c.certChainIssue).toBe(true);
  });

  it("zaman aşımı ayrı sınıflanır ve TLS sanılmaz", () => {
    const c = classifyFetchError("Signal timed out");
    expect(c.kind).toBe("timeout");
    expect(c.certChainIssue).toBe(false);
  });
});

describe("fetchWithRetry TLS doğrulamasını kapatmaz", () => {
  it("sertifika hatasında ok:false + certChainIssue döner ve güvenlik açığı açmaz", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      throw new Error("invalid peer certificate: UnknownIssuer");
    }) as typeof fetch;

    const out = await fetchWithRetry("https://example.invalid/x", {
      timeoutMs: 1000,
      retries: 0,
    });

    expect(out.ok).toBe(false);
    expect(out.certChainIssue).toBe(true);
    expect(out.kind).toBe("tls");
    expect(calls).toHaveLength(1);
    expect(JSON.stringify(calls[0].init)).not.toMatch(/rejectUnauthorized|ignoreTLS|insecure/i);
  });
});

describe("resmî çok-adresli kaynak tanımları", () => {
  const byName = Object.fromEntries(RESILIENT_SOURCES.map((s) => [s.name, s]));

  it("Muğla Büyükşehir: resmî RSS ana + HTML yedek", () => {
    const s = byName["Muğla Büyükşehir Belediyesi"];
    expect(s).toBeDefined();
    expect(s.primary.url).toBe("https://www.mugla.bel.tr/rss");
    expect(s.primary.type).toBe("rss");
    expect(s.fallback?.url).toBe("https://www.mugla.bel.tr/haberler");
    expect(s.fallback?.type).toBe("html");
  });

  it("AFAD: resmî RSS ana + HTML yedek", () => {
    const s = byName["AFAD Duyurular"];
    expect(s).toBeDefined();
    expect(s.primary.url).toBe("https://afad.gov.tr/rss/haberler.rss");
    expect(s.primary.type).toBe("rss");
    expect(s.fallback?.url).toBe("https://www.afad.gov.tr/haberler");
    expect(s.fallback?.type).toBe("html");
  });

  it("TLS hatası açıklamasında doğrulamayı kapatma önermez", () => {
    const msg = describeSourceFailure({
      ok: false,
      status: 0,
      body: "",
      attempts: 1,
      latencyMs: 1,
      error: "invalid peer certificate: UnknownIssuer",
      kind: "tls",
      certChainIssue: true,
    });
    expect(msg).toContain("UnknownIssuer");
    expect(msg).toContain("zinciri");
    expect(msg.toLowerCase()).toContain("kapatılmadı");
  });
});

describe("TLS kapatma koruması (statik)", () => {
  it("kaynak kodlarında doğrulamayı kapatan ayar yok", () => {
    const files = [
      "supabase/functions/_shared/fetch.ts",
      "supabase/functions/news-scrape/index.ts",
      "supabase/functions/_shared/source-endpoints.ts",
    ];
    for (const f of files) {
      const code = readFileSync(f, "utf8");
      expect(code).not.toMatch(/rejectUnauthorized\s*:\s*false/);
      expect(code).not.toMatch(/ignoreTLS|insecure/i);
    }
  });
});