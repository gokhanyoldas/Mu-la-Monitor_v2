import { describe, expect, it } from "vitest";
import { resolveBudgetDisplayYear } from "@/components/dashboard/sections/LocalGovBudgetSection";

describe("LocalGovBudgetSection yıl/rozo", () => {
  it("2024 canlı bütçe raporunun fiscal_year değerini kullanır (sabit 2026 yazmaz)", () => {
    const result = resolveBudgetDisplayYear(
      {
        fiscal_year: 2024,
        source: "Muğla Büyükşehir Belediyesi 2024 Bütçe Raporu",
      },
      2026,
      2026,
    );
    expect(result.year).toBe(2024);
    expect(result.hasLiveFiscalYear).toBe(true);
    expect(result.source).toContain("2024 Bütçe Raporu");
  });

  it("canlı fiscal_year yoksa grounded/seed yılına düşer", () => {
    expect(resolveBudgetDisplayYear({}, 2026, 2026).year).toBe(2026);
    expect(resolveBudgetDisplayYear({ fiscal_year: null }, null, 2026).year).toBe(2026);
  });

  it("gelecek/ geçersiz fiscal_year'i kabul etmez", () => {
    expect(resolveBudgetDisplayYear({ fiscal_year: 2099 }, 2026, 2026).year).toBe(2026);
    expect(resolveBudgetDisplayYear({ fiscal_year: "abc" }, null, 2026).year).toBe(2026);
  });
});