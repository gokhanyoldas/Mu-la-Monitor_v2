import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "../..");

function read(rel: string): string {
  return fs.readFileSync(path.join(ROOT, rel), "utf8");
}

describe("P1 citizen UX — MultimodalRoutePlanner geocoding / GPS / walking mode", () => {
  it("has a 'Konumumu kullan' button on the origin input using navigator.geolocation", () => {
    const src = read("src/components/dashboard/sections/MultimodalRoutePlanner.tsx");
    expect(src).toContain("Konumumu kullan");
    expect(src).toContain("navigator.geolocation");
    expect(src).toContain('data-testid="use-my-location-origin"');
  });

  it("exposes a Yürüyüş (foot) mode alongside Özel Araç (driving)", () => {
    const src = read("src/components/dashboard/sections/MultimodalRoutePlanner.tsx");
    expect(src).toContain('data-testid="mode-walk"');
    expect(src).toContain('tr("Walking", "Yürüyüş")');
    expect(src).toContain('travelMode === "walk" ? "foot" : "driving"');
    expect(src).toContain('osrmMode: "driving" | "foot"');
  });

  it("geocoding search is debounced 400ms and bounded to Muğla with an 8s AbortSignal.timeout", () => {
    const planner = read("src/components/dashboard/sections/MultimodalRoutePlanner.tsx");
    expect(planner).toMatch(/\}, 400\);/);
    const geo = read("src/utils/geo.ts");
    expect(geo).toContain("AbortSignal.timeout(8000)");
    expect(geo).toContain('set("bounded", "1")');
  });

  it("labels the OSRM estimate 'OSRM Açık Harita Tahmini' (typo fixed)", () => {
    const planner = read("src/components/dashboard/sections/MultimodalRoutePlanner.tsx");
    expect(planner).toContain("OSRM Açık Harita Tahmini");
    expect(planner).not.toContain("OSRM Açık Harita Tahimi");
  });
});

describe("P1 data-honesty — Economy/Tourism/Security sections", () => {
  it("EconomySection and TourismSection use REFERANS VERİ and never CANLI VERİ", () => {
    const economySrc = read("src/components/dashboard/sections/EconomySection.tsx");
    const tourismSrc = read("src/components/dashboard/sections/TourismSection.tsx");
    expect(economySrc).toContain('<DataOriginBadge origin="reference" className="mb-2" />');
    for (const src of [economySrc, tourismSrc]) {
      expect(src).toContain("REFERANS VERİ");
      expect(src).not.toContain("CANLI VERİ");
    }
  });

  it("SecuritySection never shows GÜNCEL/CANLI VERİ for stale earthquake data", () => {
    const src = read("src/components/dashboard/sections/SecuritySection.tsx");
    expect(src).toContain("isTimestampStale");
    expect(src).toContain('"ÖNBELLEK"');
    expect(src).not.toContain('badge={hasVerifiedLiveData ? "GÜNCEL" : "ÖLÇÜM BEKLENİYOR"}');
  });
});

describe("P1 — FireRiskIndicator never renders an empty card frame", () => {
  it("shows the no-data status with retry, not the empty card", () => {
    const src = read("src/components/FireRiskIndicator.tsx");
    expect(src).toContain("Veri bekleniyor / Son ölçüm bulunamadı");
    expect(src).toContain('data-testid="fire-risk-no-data"');
    expect(src).not.toContain("Veri alınamadı");
  });
});

describe("P1 — DistrictPage top breadcrumb and feed cleanup", () => {
  it("has a top breadcrumb and a '← Ana Panele Dön' button", () => {
    const src = read("src/pages/DistrictPage.tsx");
    expect(src).toContain("Ana Panele Dön");
    expect(src).toContain("Üst breadcrumb");
  });

  it("feed shows clean source name, relative time and 'Resmî duyuru değildir', not raw RSS URLs", () => {
    const src = read("src/pages/DistrictPage.tsx");
    expect(src).toContain("cleanSourceName");
    expect(src).toContain("Resmî duyuru değildir");
    expect(src).not.toContain("🔗 {p.url}");
  });

  it("deduplicates repeated titles", () => {
    const src = read("src/pages/DistrictPage.tsx");
    expect(src).toContain('const key = title.length > 0 ? title.toLocaleLowerCase("tr-TR")');
  });
});
