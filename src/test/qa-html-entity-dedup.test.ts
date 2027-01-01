import { describe, expect, it } from "vitest";
import {
  formatCompact,
  formatCurrencyTRY,
  formatNumber,
  formatPercent,
} from "@/lib/format";
import {
  extractDamUpdatesFromNewsText,
  mergeTourismIntelligence,
} from "@/services/topicGroundingService";

describe("shared number formatting (TR/EN)", () => {
  it("parses Turkish dot grouping and comma decimals", () => {
    expect(formatNumber("1.074.605", "tr")).toBe("1.074.605");
    expect(formatNumber("10,8", "tr", { maximumFractionDigits: 1 })).toBe("10,8");
    expect(formatNumber("4,2", "tr", { maximumFractionDigits: 1 })).toBe("4,2");
  });

  it("parses EN grouping and decimals", () => {
    expect(formatNumber("1,074,605", "en")).toBe("1,074,605");
    expect(formatNumber("10.8", "en", { maximumFractionDigits: 1 })).toBe("10.8");
    expect(formatNumber("4.2", "en", { maximumFractionDigits: 1 })).toBe("4.2");
  });

  it("formats compact numbers per locale", () => {
    expect(formatCompact(4_200_000, "tr")).toBe("4,2 Mn");
    expect(formatCompact(4_200_000, "en")).toBe("4.2M");
  });

  it("formats percentages with the locale decimal separator", () => {
    expect(formatPercent(10.8, "tr", 1)).toBe("%10,8");
    expect(formatPercent(10.8, "en", 1)).toBe("10.8%");
  });

  it("formats TRY amounts and falls back to an em dash", () => {
    expect(formatCurrencyTRY(1234.5, "tr")).toBe("1.235 ₺");
    expect(formatCurrencyTRY(1234.5, "en")).toBe("1,235 ₺");
    expect(formatNumber(null, "tr")).toBe("—");
    expect(formatNumber(undefined, "en")).toBe("—");
  });
});

describe("HTML entity decoding in grounded news", () => {
  it("decodes entities before extracting dam occupancy and headlines", () => {
    const observations = extractDamUpdatesFromNewsText({
      text: "Mumcular Barajı doluluk %80 &amp; kritik eşik",
      sourceName: "DSİ",
      publishedAt: "2026-12-01T10:00:00.000Z",
    });

    expect(observations).toHaveLength(1);
    expect(observations[0].headline).toContain("&");
    expect(observations[0].headline).not.toContain("&amp;");
  });

  it("decodes numeric entities in headlines", () => {
    const observations = extractDamUpdatesFromNewsText({
      text: "Geyik Barajı doluluk %64&#37; ve &#8220;kritik&#8221;",
      sourceName: "DSİ",
      publishedAt: "2026-12-01T10:00:00.000Z",
    });

    expect(observations).toHaveLength(1);
    expect(observations[0].headline).toContain("%64");
    expect(observations[0].headline).toContain("“kritik”");
  });
});

describe("tourism headline deduplication", () => {
  it("removes duplicate headlines by title and district", () => {
    const result = mergeTourismIntelligence({
      groundedTourism: {
        sourceUrl: "https://example.com/tourism/1",
        headlines: [
          {
            title: "Bodrum otel doluluk rekor",
            district: "Bodrum",
            sourceName: "Yerel Basın",
            sourceUrl: "https://example.com/a",
            publishedAt: "2026-12-01T09:00:00.000Z",
          },
          {
            title: "Bodrum otel doluluk rekor",
            district: "Bodrum",
            sourceName: "Aynı Haber",
            sourceUrl: "https://example.com/b",
            publishedAt: "2026-12-01T10:00:00.000Z",
          },
          {
            title: "Marmaris otel doluluk artı",
            district: "Marmaris",
            sourceName: "Yerel Basın",
            sourceUrl: "https://example.com/c",
            publishedAt: "2026-12-02T09:00:00.000Z",
          },
        ],
      },
    });

    expect(result.headlines).toHaveLength(2);
    expect(result.headlines[0].title).toBe("Bodrum otel doluluk rekor");
  });
});