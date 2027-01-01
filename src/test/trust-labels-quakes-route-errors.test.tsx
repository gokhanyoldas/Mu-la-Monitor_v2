import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TooltipProvider } from "@/components/ui/tooltip";
import { I18nProvider } from "@/hooks/useTranslation";
import { mergeSecurityIntelligence } from "@/services/topicGroundingService";
import { readFileSync } from "node:fs";
import path from "node:path";

vi.mock("@/hooks/useLiveData", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/hooks/useLiveData")>();
  return {
    ...actual,
    useLiveData: (type: string) => {
      if (type === "gastronomy") {
        return {
          isLoading: false,
          data: {
            source: "Michelin & MTSO 2024",
            districts: [
              {
                name: "Muğla Merkez",
                restaurants: [
                  { name: "Test Lokantası", rating: 4.6, cuisine: "Ege", priceRange: "₺₺" },
                ],
              },
            ],
          },
        };
      }
      return { isLoading: false, data: null };
    },
  };
});

vi.mock("@/queries/dashboardQueries", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/queries/dashboardQueries")>();
  return {
    ...actual,
    useOpenMeteoFireRiskQuery: () => ({
      data: null,
      isLoading: false,
      refetch: vi.fn(),
    }),
  };
});

import { GastronomySection } from "@/components/dashboard/sections/GastronomySection";
import { FireRiskIndicator } from "@/components/FireRiskIndicator";

function wrap(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <I18nProvider>
        <TooltipProvider>{ui}</TooltipProvider>
      </I18nProvider>
    </QueryClientProvider>
  );
}

describe("PR 3 — Trust labels, M3.0 earthquake threshold & route error handling", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
  });

  it("mergeSecurityIntelligence excludes micro-earthquakes below M 3.0", () => {
    const now = new Date().toISOString();
    const result = mergeSecurityIntelligence({
      earthquakeCache: {
        earthquakes: [
          { id: "q1", magnitude: 1.6, location: "Gökova Körfezi", time: now, lat: 37.0, lng: 28.0 },
          { id: "q2", magnitude: 2.8, location: "Milas", time: now, lat: 37.3, lng: 27.8 },
          { id: "q3", magnitude: 3.4, location: "Datça Açıkları", time: now, lat: 36.7, lng: 27.7 },
        ],
      },
    });

    expect(result.quakes).toHaveLength(1);
    expect(result.quakes[0].magnitude).toBe(3.4);
    expect(result.latestQuake?.id).toBe("q3");
  });

  it("GastronomySection shows REFERANS VERİ (never CANLI) and normalizes Muğla Merkez to Menteşe", () => {
    wrap(<GastronomySection />);

    expect(screen.getByText("REFERANS VERİ")).toBeInTheDocument();
    expect(screen.queryByText("CANLI")).toBeNull();
    expect(screen.getByText("Menteşe")).toBeInTheDocument();
    expect(screen.queryByText("Muğla Merkez")).toBeNull();
  });

  it("FireRiskIndicator displays its heading even in the no-data state", () => {
    wrap(<FireRiskIndicator />);

    expect(screen.getByTestId("fire-risk-no-data")).toBeInTheDocument();
    expect(screen.getByText("Orman Yangın Risk Göstergesi")).toBeInTheDocument();
    expect(screen.getByText("Veri bekleniyor / Son ölçüm bulunamadı")).toBeInTheDocument();
  });

  it("EnvironmentSection uses DSİ / MUSKİ (not ADM / MUSKİ) and CultureAgriSection has no Muğla Merkez", () => {
    const envSrc = readFileSync(
      path.resolve(process.cwd(), "src/components/dashboard/sections/EnvironmentSection.tsx"),
      "utf8"
    );
    expect(envSrc).toContain('source="DSİ / MUSKİ"');
    expect(envSrc).not.toContain('source="ADM / MUSKİ"');

    const cultureSrc = readFileSync(
      path.resolve(process.cwd(), "src/components/dashboard/sections/CultureAgriSection.tsx"),
      "utf8"
    );
    expect(cultureSrc).not.toContain("Muğla Merkez");
  });
});
