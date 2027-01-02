import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { I18nProvider } from "@/hooks/useTranslation";
import {
  extractSourceYear,
  DemographicsPanel,
  EducationPanel,
  HealthPanel,
} from "@/components/dashboard/sections/SocialSection";

vi.mock("@/hooks/useLiveData", () => ({
  useLiveData: (key: string) => {
    if (key === "demographics") {
      return { data: { source: "TÜİK Adrese Dayalı Nüfus Kayıt Sistemi 2023" }, isLoading: false };
    }
    if (key === "education") {
      return { data: { source: "MEB İstatistikleri 2023-2024" }, isLoading: false };
    }
    if (key === "health") {
      return { data: { source: "T.C. Sağlık Bakanlığı 2023" }, isLoading: false };
    }
    return { data: null, isLoading: false };
  },
}));

describe("SocialSection honest source-year badges", () => {
  it("extractSourceYear extracts single year and year ranges, with fallback", () => {
    expect(extractSourceYear("TÜİK ADNKS 2023", "2024")).toBe("2023");
    expect(extractSourceYear("MEB İstatistikleri 2023-2024", "2024")).toBe("2023-2024");
    expect(extractSourceYear(undefined, "2024")).toBe("2024");
  });

  it("aligns Demographics, Education, and Health badges with cached source years", () => {
    render(
      <I18nProvider>
        <DemographicsPanel />
        <EducationPanel />
        <HealthPanel />
      </I18nProvider>
    );
    expect(screen.getByText("TÜİK 2023")).toBeTruthy();
    expect(screen.getByText("MEB / MSKÜ 2023-2024")).toBeTruthy();
    expect(screen.getByText("İl Sağlık 2023")).toBeTruthy();
  });
});
