import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { I18nProvider } from "@/hooks/useTranslation";
import { LOCAL_MARKETS, filterLocalMarkets } from "@/data/localMarkets";
import { LocalMarketsEventsPanel } from "@/components/dashboard/sections/LocalMarketsEventsPanel";

vi.mock("@/store/useMonitorStore", () => ({
  useMonitorStore: (selector: (s: unknown) => unknown) => selector({ activeDistrict: null }),
  selectActiveDistrict: (s: { activeDistrict: string | null }) => s.activeDistrict,
}));

describe("Faz B — 13-district village markets & local producers showcase", () => {
  it("covers all 13 canonical Muğla districts including Menteşe and Datça", () => {
    expect(LOCAL_MARKETS).toHaveLength(13);
    const districts = LOCAL_MARKETS.map((m) => m.district);
    expect(districts).toEqual(
      expect.arrayContaining(["Menteşe", "Datça", "Kavaklıdere", "Seydikemer", "Ula", "Bodrum"])
    );
    expect(districts).not.toContain("Muğla Merkez");
  });

  it("filters markets by dayIndex (Saturday opens Datça & Dalaman) and districtSlug", () => {
    const saturday = filterLocalMarkets({ onlyOpenToday: true, dayIndex: 6 });
    expect(saturday.map((m) => m.district)).toEqual(expect.arrayContaining(["Datça", "Dalaman"]));

    const datca = filterLocalMarkets({ districtSlug: "datca" });
    expect(datca).toHaveLength(1);
    expect(datca[0].localProduceTr).toContain("Datça Bademi");
  });

  it("renders LocalMarketsEventsPanel with ad-free badge and Open Today filter", () => {
    render(
      <I18nProvider>
        <LocalMarketsEventsPanel />
      </I18nProvider>
    );

    expect(screen.getByTestId("local-markets-panel")).toBeTruthy();
    expect(screen.getByText("13 İLÇE · REKLAMSIZ")).toBeTruthy();
    expect(screen.getByText(/Datça Cumartesi Üretici Pazarı/i)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Bugün Açık/i }));
    expect(screen.getByTestId("local-markets-panel")).toBeTruthy();
  });
});
