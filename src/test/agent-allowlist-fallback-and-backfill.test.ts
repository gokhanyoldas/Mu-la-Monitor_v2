import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";

import {
  isMuğlaRelevant,
  MUGLA_DISTRICTS,
} from "../../scripts/muglaRelevance.mjs";

import { runMetricFreshnessEngine } from "../../scripts/metricFreshnessEngine.mjs";

import * as agentCollect from "../../scripts/agent-collect.mjs";

import { buildSocialSharePack } from "../../scripts/agent-format.mjs";

// ──────────────────────────────────────────────────────────────────────────────
// Fix 1: Strict Muğla / South-Aegean allowlist (foreign quake rejection)
// ──────────────────────────────────────────────────────────────────────────────

describe("Muğla allowlist — foreign quake rejection", () => {
  it("defines 13 Muğla districts", () => {
    expect(MUGLA_DISTRICTS).toHaveLength(13);
    expect(MUGLA_DISTRICTS).toContain("Bodrum");
    expect(MUGLA_DISTRICTS).toContain("Datça");
    expect(MUGLA_DISTRICTS).toContain("Fethiye");
    expect(MUGLA_DISTRICTS).toContain("Marmaris");
    expect(MUGLA_DISTRICTS).toContain("Milas");
    expect(MUGLA_DISTRICTS).toContain("Menteşe");
  });

  it("isMuğlaRelevant accepts Muğla district names", () => {
    expect(isMuğlaRelevant("Bodrum'da su kesintisi")).toBe(true);
    expect(isMuğlaRelevant("Fethiye otel doluluku")).toBe(true);
    expect(isMuğlaRelevant("Marmaris feribot iptali")).toBe(true);
    expect(isMuğlaRelevant("Datça deprem")).toBe(true);
  });

  it("isMuğlaRelevant rejects foreign text (no country blacklist — allowlist only)", () => {
    expect(isMuğlaRelevant("Tokyo'da deprem")).toBe(false);
    expect(isMuğlaRelevant("Londra'da trafik")).toBe(false);
    expect(isMuğlaRelevant("İstanbul'da yağmur")).toBe(false);
    expect(isMuğlaRelevant("")).toBe(false);
  });

  it("buildSocialSharePack filters foreign sentences from daily brief", () => {
    const pack = buildSocialSharePack({
      dailyBrief:
        "Bodrum'da su kesintisi yarın başlıyor. Tokyo'da büyük deprem meydana geldi. Fethiye otel doluluku %85.",
      dateKey: "2026-12-20",
      siteUrl: "https://muglamonitor.vercel.app",
    });

    // Muğla sentences preserved, foreign sentence removed
    expect(pack.xPost).toContain("Bodrum");
    expect(pack.xPost).toContain("Fethiye");
    expect(pack.xPost).not.toContain("Tokyo");
  });
});

// ──────────────────────────────────────────────────────────────────────────────
// Fix 2: Gemini 429 model fallback chain
// ──────────────────────────────────────────────────────────────────────────────

describe("Gemini 429 model fallback chain", () => {
  it("GEMINI_MODEL_FALLBACK_CHAIN starts with gemini-3.5-flash-lite", () => {
    expect(agentCollect.GEMINI_MODEL_FALLBACK_CHAIN[0]).toBe("gemini-3.5-flash-lite");
    expect(agentCollect.GEMINI_MODEL_FALLBACK_CHAIN).toContain("gemini-3.1-flash-lite");
    expect(agentCollect.GEMINI_MODEL_FALLBACK_CHAIN).toContain("gemini-3.8-flash");
    expect(agentCollect.GEMINI_MODEL_FALLBACK_CHAIN).toContain("gemini-4-hydrogen");
  });

  it("falls back to next model on 429 RESOURCE_EXHAUSTED", async () => {
    const calls: string[] = [];
    const fetchImpl = vi.fn(async (url: string) => {
      const model = String(url).match(/models\/(.+?):/)?.[1] ?? "unknown";
      calls.push(model);
      if (model === "gemini-3.5-flash-lite") {
        return new Response(JSON.stringify({ error: { code: 429, message: "RESOURCE_EXHAUSTED" } }), {
          status: 429,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: "Muğla bugün güneşli." }] } }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    });

    const result = await agentCollect.callGeminiSearchGrounding({
      apiKey: "test-key",
      model: "gemini-3.5-flash-lite",
      prompt: "Muğla haberleri",
      fetchImpl: fetchImpl as any,
      preferNativeFetch: true,
      retryDelayMs: 50,
    });

    expect(result.text).toContain("Muğla");
    expect(calls).toContain("gemini-3.5-flash-lite");
    expect(calls).toContain("gemini-3.1-flash-lite");
  }, 15000);

  it("throws when all fallback models fail with 429", async () => {
    const fetchImpl = vi.fn(async () => {
      return new Response(JSON.stringify({ error: { code: 429, message: "RESOURCE_EXHAUSTED" } }), {
        status: 429,
        headers: { "Content-Type": "application/json" },
      });
    });

    await expect(
      agentCollect.callGeminiSearchGrounding({
        apiKey: "test-key",
        model: "gemini-3.5-flash-lite",
        prompt: "Muğla haberleri",
        fetchImpl: fetchImpl as any,
        preferNativeFetch: true,
        retryDelayMs: 50,
      })
    ).rejects.toThrow();
  }, 15000);
});

// ──────────────────────────────────────────────────────────────────────────────
// Fix 3: Step-4b social_posts scan when findings.posts is empty
// ──────────────────────────────────────────────────────────────────────────────

describe("Metric Freshness Engine — backfill scan when findings.posts empty", () => {
  const now = new Date("2026-12-20T10:00:00Z");

  it("returns empty result when given no articles", async () => {
    const result = await runMetricFreshnessEngine([], { now });
    expect(result.articlesScanned).toBe(0);
    expect(result.candidatesExtracted).toBe(0);
    expect(result.uniqueCandidates).toBe(0);
    expect(Array.isArray(result.staged)).toBe(true);
    expect(result.staged.length).toBe(0);
  });

  it("scans already-loaded Muğla-verified articles without crashing", async () => {
    const articles = [
      {
        title: "Bodrum'da yarın su kesintisi olacak.",
        content: "Bodrum'da yarın su kesintisi olacak.",
        source_name: "Bodrum Gazetesi",
        source_url: "https://example.com/bodrum-su",
        published_at: "2026-12-20T08:00:00Z",
      },
      {
        title: "Tokyo'da deprem oluştu.",
        content: "Tokyo'da deprem oluştu.",
        source_name: "Tokyo Haber",
        source_url: "https://example.com/tokyo-deprem",
        published_at: "2026-12-20T08:00:00Z",
      },
    ];

    const result = await runMetricFreshnessEngine(articles, { now });

    // Both articles scanned, engine does not crash
    expect(result.articlesScanned).toBe(2);
    expect(typeof result.candidatesExtracted).toBe("number");
    expect(typeof result.uniqueCandidates).toBe("number");
    expect(Array.isArray(result.staged)).toBe(true);
  });

  it("does not crash when articles are missing fields", async () => {
    const result = await runMetricFreshnessEngine(
      [
        { title: "", content: "", source_url: null },
        { title: "Bodrum'da developed.", content: "Bodrum'da developed.", source_url: "https://example.com/x" },
      ],
      { now }
    );
    expect(typeof result.articlesScanned).toBe("number");
    expect(typeof result.candidatesExtracted).toBe("number");
    expect(Array.isArray(result.staged)).toBe(true);
  });
});
