import { describe, it, expect } from "vitest";
import { sanitizeSummary } from "@/hooks/useAISummary";
import { eaqiToBand } from "@/data/officialReferenceData";
import { resolveBudgetDisplayYear } from "@/components/dashboard/sections/LocalGovBudgetSection";
import { formatDelta, formatCompact, formatPercent, formatNumber } from "@/lib/format";

describe("sanitizeSummary", () => {
  it("keeps nested parentheses balanced", () => {
    expect(sanitizeSummary("(Bodrum (%68))")).toBe("(Bodrum (%68))");
    expect(sanitizeSummary("3. Barajlar (%80) ve (Menteşe (%55))")).toBe(
      "3. Barajlar (%80) ve (Menteşe (%55))"
    );
  });

  it("collapses an accidental double dot but keeps ellipsis intact", () => {
    expect(sanitizeSummary("Merhaba.. Dünya")).toBe("Merhaba. Dünya");
    expect(sanitizeSummary("bitiş... devam")).toBe("bitiş... devam");
    expect(sanitizeSummary("a..b...c..d")).toBe("a.b...c.d");
  });

  it("trims trailing space before punctuation", () => {
    expect(sanitizeSummary("Tamam . Bitti.")).toBe("Tamam. Bitti.");
  });

  it("returns empty string for empty input", () => {
    expect(sanitizeSummary("")).toBe("");
  });
});

describe("eaqiToBand", () => {
  it("returns consistent label + gauge/badge variant per EAQI band", () => {
    const cases: Array<{
      aqi: number;
      label: string;
      gaugeVariant: "primary" | "warning" | "destructive";
      badgeVariant: "active" | "warning" | "alert";
    }> = [
      { aqi: 10, label: "Çok İyi", gaugeVariant: "primary", badgeVariant: "active" },
      { aqi: 30, label: "İyi", gaugeVariant: "primary", badgeVariant: "active" },
      { aqi: 50, label: "Orta", gaugeVariant: "warning", badgeVariant: "warning" },
      { aqi: 70, label: "Hassas", gaugeVariant: "warning", badgeVariant: "warning" },
      { aqi: 90, label: "Kötü", gaugeVariant: "destructive", badgeVariant: "alert" },
      { aqi: 110, label: "Çok Kötü", gaugeVariant: "destructive", badgeVariant: "alert" },
    ];
    for (const c of cases) {
      const band = eaqiToBand(c.aqi);
      expect(band.label).toBe(c.label);
      expect(band.gaugeVariant).toBe(c.gaugeVariant);
      expect(band.badgeVariant).toBe(c.badgeVariant);
      // Gauge variant and badge variant must agree so the ring and badge never mismatch.
      expect(band.gaugeVariant === "primary").toBe(band.badgeVariant === "active");
    }
  });

  it("boundary values belong to the correct band", () => {
    expect(eaqiToBand(20).label).toBe("Çok İyi");
    expect(eaqiToBand(21).label).toBe("İyi");
    expect(eaqiToBand(40).label).toBe("İyi");
    expect(eaqiToBand(41).label).toBe("Orta");
    expect(eaqiToBand(60).label).toBe("Orta");
    expect(eaqiToBand(61).label).toBe("Hassas");
    expect(eaqiToBand(80).label).toBe("Hassas");
    expect(eaqiToBand(81).label).toBe("Kötü");
    expect(eaqiToBand(100).label).toBe("Kötü");
    expect(eaqiToBand(101).label).toBe("Çok Kötü");
  });
});

describe("budget display year", () => {
  it("uses live fiscal_year when present and valid", () => {
    expect(
      resolveBudgetDisplayYear({ fiscal_year: 2024, source: "Muğla BB 2024" }, null, 2026).year
    ).toBe(2024);
  });

  it("rejects future/invalid fiscal_year and falls back to seed", () => {
    expect(resolveBudgetDisplayYear({ fiscal_year: 2099 }, null, 2026).year).toBe(2026);
    expect(resolveBudgetDisplayYear({ fiscal_year: "abc" }, null, 2026).year).toBe(2026);
    expect(resolveBudgetDisplayYear({}, null, 2026).year).toBe(2026);
  });
});

describe("locale formatting", () => {
  it("formatDelta: TR '▲ %30,35', EN '+30.35%'", () => {
    expect(formatDelta(30.35, "tr")).toBe("▲ %30,35");
    expect(formatDelta(30.35, "en")).toBe("+30.35%");
    expect(formatDelta(-5.2, "tr")).toBe("▼ %5,20");
    expect(formatDelta(-5.2, "en")).toBe("-5.20%");
    expect(formatDelta(null, "tr")).toBe("—");
  });

  it("formatCompact: TR '1,07 Mn' / '3,74 Mn'", () => {
    expect(formatCompact(1_070_000, "tr")).toBe("1,07 Mn");
    expect(formatCompact(3_740_000, "tr")).toBe("3,74 Mn");
    expect(formatCompact(1_070_000, "en")).toBe("1.07M");
  });

  it("formatPercent: TR '%30,35', EN '30.35%'", () => {
    expect(formatPercent(30.35, "tr", 2)).toBe("%30,35");
    expect(formatPercent(30.35, "en", 2)).toBe("30.35%");
  });

  it("formatNumber: TR '2.840' / '4.200', EN '2,840' / '4,200'", () => {
    expect(formatNumber(2840, "tr")).toBe("2.840");
    expect(formatNumber(4200, "tr")).toBe("4.200");
    expect(formatNumber(2840, "en")).toBe("2,840");
    expect(formatNumber(4200, "en")).toBe("4,200");
  });
});
