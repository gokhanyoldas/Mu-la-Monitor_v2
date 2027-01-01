import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Mock Supabase client used by metricFreshnessEngine.mjs
vi.mock("../../scripts/agent-collect.mjs", () => ({
  createSupabaseRestClient: vi.fn(() => ({
    insert: vi.fn().mockResolvedValue({ error: null }),
  })),
}));

import {
  parseTurkishNumber,
  extractNumbersNear,
  detectInstitution,
  extractCandidatesFromArticle,
  evaluateAutoApprovalGate,
  computeFreshnessSummary,
  OFFICIAL_INSTITUTION_SET,
  ENGINE_SOURCE,
  METRIC_ID,
} from "../../scripts/metricFreshnessEngine.mjs";
import { isMuğlaRelevant } from "@/lib/muglaRelevance";

describe("parseTurkishNumber", () => {
  it("parses Turkish binlik ayracı (dot) as thousands separator", () => {
    expect(parseTurkishNumber("4.433.135")).toBe(4433135);
    expect(parseTurkishNumber("46.216")).toBe(46216);
    expect(parseTurkishNumber("1.234.567")).toBe(1234567);
  });

  it("parses Turkish ondalık virgule as decimal separator", () => {
    expect(parseTurkishNumber("3,14")).toBe(3.14);
    expect(parseTurkishNumber("100,5")).toBe(100.5);
  });

  it("parses plain integers", () => {
    expect(parseTurkishNumber("42")).toBe(42);
    expect(parseTurkishNumber("0")).toBe(0);
  });

  it("returns null for invalid input", () => {
    expect(parseTurkishNumber("")).toBeNull();
    expect(parseTurkishNumber("abc")).toBeNull();
    expect(parseTurkishNumber(null as unknown as string)).toBeNull();
    expect(parseTurkishNumber(undefined as unknown as string)).toBeNull();
  });
});

describe("extractNumbersNear", () => {
  it("extracts numbers near an anchor word", () => {
    const results = extractNumbersNear("Yıllık turist sayısı 3.740.000 kişi.", "turist");
    expect(results.length).toBeGreaterThan(0);
    expect(results.some((r) => r.value === 3740000)).toBe(true);
  });

  it("returns empty array when anchor not found", () => {
    const results = extractNumbersNear("Hiçbir şey yok burada.", "turist");
    expect(results).toEqual([]);
  });
});

describe("detectInstitution", () => {
  it("detects known Muğla institutions", () => {
    expect(detectInstitution("DSİ baraj raporu")).toBe("dsi");
    expect(detectInstitution("TÜİK verisi")).toBe("tuik");
    expect(detectInstitution("DHMİ meteoroloji")).toBe("dhmī");
    expect(detectInstitution("MUSKİ su")).toBe("muski");
    expect(detectInstitution("ADM Elektrik")).toBe("adm");
  });

  it("returns null for unknown institutions", () => {
    expect(detectInstitution("İstanbul Büyükşehir")).toBeNull();
    expect(detectInstitution("")).toBeNull();
  });
});

describe("OFFICIAL_INSTITUTION_SET", () => {
  it("contains normalized aliases for all official institutions", () => {
    expect(OFFICIAL_INSTITUTION_SET.has("dhmi")).toBe(true);
    expect(OFFICIAL_INSTITUTION_SET.has("dsi")).toBe(true);
    expect(OFFICIAL_INSTITUTION_SET.has("devlet su isleri")).toBe(true);
    expect(OFFICIAL_INSTITUTION_SET.has("muski")).toBe(true);
    expect(OFFICIAL_INSTITUTION_SET.has("adm")).toBe(true);
    expect(OFFICIAL_INSTITUTION_SET.has("tuik")).toBe(true);
    expect(OFFICIAL_INSTITUTION_SET.has("turkiye istatistik kurumu")).toBe(true);
    expect(OFFICIAL_INSTITUTION_SET.has("kultur turizm")).toBe(true);
  });
});

describe("extractCandidatesFromArticle", () => {
  it("returns empty array for non-Muğla articles", () => {
    const result = extractCandidatesFromArticle(
      { title: "İstanbul metro hattı", content: "Yeni metro hattı açıldı", source_name: "Haber", source_url: "https://example.com/haber" },
    );
    expect(result).toEqual([]);
  });

  it("returns empty array for Muğla articles without official institution", () => {
    const result = extractCandidatesFromArticle(
      { title: "Bodrum’da rüzgar", content: "Bodrum’da rüzgar esedi", source_name: "Gazete", source_url: "https://example.com/haber" },
    );
    expect(result).toEqual([]);
  });

  it("extracts BJV passenger candidate from Muğla + DHMİ article", () => {
    const result = extractCandidatesFromArticle(
      {
        title: "Milas-Bodrum (BJV) 4.433.135 yolcu taşıdı",
        content: "Milas-Bodrum (BJV) havalimanı 2024 yılında 4.433.135 yolcu taşıdı. DHMİ verileri.",
        source_name: "DHMİ",
        source_url: "https://www.dhmi.gov.tr/haber",
        published_date: "2024-12",
      },
    );
    expect(result.length).toBeGreaterThan(0);
    const bjv = result.find((c) => c.metricId === METRIC_ID.BJV_PASSENGERS);
    expect(bjv).toBeDefined();
    expect(bjv?.proposedValue).toBe("4433135");
  });

  it("extracts annual tourist candidate", () => {
    const result = extractCandidatesFromArticle(
      {
        title: "Muğla'nın yıllık turist sayısı 3.740.000'u aştı",
        content: "Muğla ili 2024 yılında yıllık turist sayısı 3.740.000'a ulaştı. TÜİK verileri.",
        source_name: "TÜİK",
        source_url: "https://www.tuik.gov.tr/haber",
        published_date: "2024",
      },
    );
    expect(result.length).toBeGreaterThan(0);
    const tourist = result.find((c) => c.metricId === METRIC_ID.ANNUAL_TOURISTS);
    expect(tourist).toBeDefined();
  });

  it("rejects articles with invalid source URL", () => {
    const result = extractCandidatesFromArticle(
      {
        title: "Bodrum’da DHMİ haber",
        content: "DHMİ Bodrum’da çalışıyor.",
        source_name: "DHMİ",
        source_url: "not-a-url",
      },
    );
    expect(result).toEqual([]);
  });
});

describe("evaluateAutoApprovalGate", () => {
  const baseCandidate = {
    metricId: "turizm-bjv-yolcu",
    tabKey: "turizm",
    proposedValue: "4433135",
    unit: "kişi",
    period: "2024",
    sourceName: "DHMİ",
    sourceUrl: "https://www.dhmi.gov.tr/haber",
    evidenceExcerpt: "BJV 4.433.135 yolcu",
    detectedAt: new Date().toISOString(),
  };

  it("auto-approves when all 4 gates pass", () => {
    const result = evaluateAutoApprovalGate({
      candidate: baseCandidate,
      distinctSourceCount: 2,
      priorValue: "4000000",
      priorPeriod: "2023",
      sourceValues: [{ value: "4433135", sourceName: "DHMİ" }, { value: "4400000", sourceName: "Resmi Kaynak" }],
    });
    expect(result.autoApproved).toBe(true);
    expect(result.reason).toContain("Tüm 4 kat");
  });

  it("rejects when Kat 1 (official institution) fails", () => {
    const result = evaluateAutoApprovalGate({
      candidate: { ...baseCandidate, sourceName: "Bilinmeyen Gazete" },
      distinctSourceCount: 3,
    });
    expect(result.autoApproved).toBe(false);
    expect(result.reason).toContain("Kat 1");
  });

  it("rejects when Kat 2 (distinct source count) fails", () => {
    const result = evaluateAutoApprovalGate({
      candidate: baseCandidate,
      distinctSourceCount: 1,
    });
    expect(result.autoApproved).toBe(false);
    expect(result.reason).toContain("Kat 2");
  });

  it("rejects when Kat 3 (anomaly guard) fails - huge delta", () => {
    const result = evaluateAutoApprovalGate({
      candidate: baseCandidate,
      distinctSourceCount: 2,
      priorValue: "100",
      priorPeriod: "2023",
      sourceValues: [{ value: "4433135", sourceName: "DHMİ" }, { value: "4400000", sourceName: "Resmi Kaynak" }],
    });
    expect(result.autoApproved).toBe(false);
    expect(result.reason).toContain("Kat 3");
  });

  it("rejects when Kat 4 (monotonic freshness) fails - old period", () => {
    const result = evaluateAutoApprovalGate({
      candidate: { ...baseCandidate, period: "2022" },
      distinctSourceCount: 2,
      priorValue: "4000000",
      priorPeriod: "2024",
      sourceValues: [{ value: "4433135", sourceName: "DHMİ" }, { value: "4400000", sourceName: "Resmi Kaynak" }],
    });
    expect(result.autoApproved).toBe(false);
    expect(result.reason).toContain("Kat 4");
  });

  it("blocks Annual Tourists when airportCode is set (alias protection)", () => {
    const result = evaluateAutoApprovalGate({
      candidate: {
        ...baseCandidate,
        metricId: "turizm-yillik-turist",
        proposedValue: "4433135",
        airportCode: "BJV",
      },
      distinctSourceCount: 2,
      sourceValues: [{ value: "4433135", sourceName: "DHMİ" }, { value: "4400000", sourceName: "Resmi Kaynak" }],
    });
    expect(result.autoApproved).toBe(false);
    expect(result.reason).toContain("Kat 3");
  });
});

describe("computeFreshnessSummary", () => {
  const metrics = [
    { tabKey: "genel", id: "genel-nufus", staleAfterDays: 365, latestMeasuredAt: new Date().toISOString() },
    { tabKey: "genel", id: "genel-aqi", staleAfterDays: 1, latestMeasuredAt: null },
    { tabKey: "turizm", id: "turizm-yillik-turist", staleAfterDays: 365, latestMeasuredAt: new Date().toISOString() },
  ] as Array<{ tabKey: string; id: string; staleAfterDays: number; latestMeasuredAt: string | null }>;

  const proposals = [
    { tabKey: "genel", status: "pending" },
    { tabKey: "genel", status: "auto_approved" },
    { tabKey: "turizm", status: "pending" },
  ] as Array<{ tabKey: string; status: string }>;

  it("computes fresh/stale and proposal counts per tab", () => {
    const summary = computeFreshnessSummary(metrics, proposals);
    const genel = summary.find((s) => s.tabKey === "genel");
    const turizm = summary.find((s) => s.tabKey === "turizm");
    expect(genel?.fresh).toBe(1);
    expect(genel?.stale).toBe(1);
    expect(genel?.pendingProposals).toBe(1);
    expect(genel?.autoApprovedCount).toBe(1);
    expect(turizm?.pendingProposals).toBe(1);
    expect(turizm?.autoApprovedCount).toBe(0);
  });
});

describe("constants", () => {
  it("ENGINE_SOURCE is set", () => {
    expect(ENGINE_SOURCE).toBe("metric-freshness-engine");
  });

  it("METRIC_ID contains expected keys", () => {
    expect(METRIC_ID.BJV_PASSENGERS).toBe("turizm-bjv-yolcu");
    expect(METRIC_ID.DLM_PASSENGERS).toBe("turizm-dlm-yolcu");
    expect(METRIC_ID.ANNUAL_TOURISTS).toBe("turizm-yillik-turist");
  });
});
