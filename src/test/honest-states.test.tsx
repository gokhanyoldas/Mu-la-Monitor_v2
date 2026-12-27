import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, cleanup, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { TooltipProvider } from "@/components/ui/tooltip";
import { I18nProvider } from "@/hooks/useTranslation";
import { UnifiedIntelligenceProvider } from "@/contexts/UnifiedIntelligenceContext";
import { useMonitorStore } from "@/store/useMonitorStore";
import { LEXICON_STORAGE_KEY } from "@/services/livingLexiconService";

let mockSecurityResult: any;
let mockSocialPosts: any[] = [];

// Hoisted mock factories reference these `mock*`-prefixed bindings lazily.
vi.mock("@/services/topicGroundingService", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/services/topicGroundingService")>();
  return {
    ...actual,
    useSecurityIntelligence: () => mockSecurityResult,
  };
});

vi.mock("@/hooks/useLiveData", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/hooks/useLiveData")>();
  return {
    ...actual,
    useLiveData: (type: any, options?: any) =>
      type === "trends" ? { data: null, isLoading: false } : actual.useLiveData(type, options),
  };
});

vi.mock("@/queries/dashboardQueries", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/queries/dashboardQueries")>();
  return {
    ...actual,
    useSocialPostsQuery: () => ({ data: mockSocialPosts, isLoading: false }),
  };
});

import { EmergencyPanel } from "@/components/dashboard/sections/SecuritySection";
import { SocialIntelSection } from "@/components/dashboard/sections/SocialIntelSection";
import DistrictPage from "@/pages/DistrictPage";

function renderWithProviders(ui: React.ReactElement, route = "/") {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 0 } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[route]}>
        <I18nProvider>
          <TooltipProvider>
            <UnifiedIntelligenceProvider>{ui}</UnifiedIntelligenceProvider>
          </TooltipProvider>
        </I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

function renderDistrictPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 0 } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={["/ilce/bodrum"]}>
        <I18nProvider>
          <TooltipProvider>
            <UnifiedIntelligenceProvider>
              <Routes>
                <Route path="/ilce/:slug" element={<DistrictPage />} />
              </Routes>
            </UnifiedIntelligenceProvider>
          </TooltipProvider>
        </I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe("Honest data states & mobile KPI — item 1 (SecuritySection)", () => {
  beforeEach(() => {
    localStorage.clear();
    useMonitorStore.getState().resetStore();
    mockSecurityResult = {
      quakes: [],
      publicOrderEvents: [],
      fireEvents: [],
      trafficAccidentEvents: [],
      fireRiskLevel: "DÜŞÜK",
      quakeRiskLevel: "DÜŞÜK",
      activeAlertCount: 0,
      hasVerifiedLiveData: false,
      latestSourceSummary:
        "Canlı AFAD/Kandilli veya asayiş/yangın verisi yok · Tarama bekleniyor",
      latestMeasuredAt: null,
      isLoading: false,
    };
  });

  afterEach(() => {
    cleanup();
  });

  it("EmergencyPanel: doğrulanmış canlı veri yoksa nötr 'veri yok' gösterir ve DÜŞÜK/NORMAL kullanmaz", async () => {
    renderWithProviders(<EmergencyPanel />);

    await waitFor(() => expect(screen.getByTestId("emergency-panel")).toBeInTheDocument());
    const panel = screen.getByTestId("emergency-panel");

    expect(within(panel).getByText("VERİ YOK")).toBeInTheDocument();
    expect(within(panel).getAllByText("veri yok").length).toBeGreaterThanOrEqual(4);
    expect(panel.textContent).not.toContain("DÜŞÜK");
    expect(panel.textContent).not.toContain("NORMAL");
  });

  it("EmergencyPanel: doğrulanmış veri varsa risk düzeylerini normal şekilde gösterir", async () => {
    mockSecurityResult = {
      ...mockSecurityResult,
      hasVerifiedLiveData: true,
      latestMeasuredAt: new Date().toISOString(),
      fireRiskLevel: "DÜŞÜK",
      quakeRiskLevel: "DÜŞÜK",
      activeAlertCount: 0,
      latestSourceSummary: "AFAD / USGS · canlı",
    };

    renderWithProviders(<EmergencyPanel />);

    await waitFor(() => expect(screen.getByTestId("emergency-panel")).toBeInTheDocument());
    const panel = screen.getByTestId("emergency-panel");
    expect(panel.textContent).toContain("DÜŞÜK");
    expect(panel.textContent).not.toContain("VERİ YOK");
  });
});

describe("Honest data states & mobile KPI — item 2 (DistrictPage)", () => {
  beforeEach(() => {
    localStorage.clear();
    useMonitorStore.getState().resetStore();
    mockSocialPosts = [];
  });

  afterEach(() => {
    cleanup();
  });

  it("DistrictPage: yalnızca örnek içerik varsa CANLI yok, ÖRNEK etiketi ve sıfır canlı duygu sayısı", async () => {
    renderDistrictPage();

    await waitFor(() =>
      expect(screen.getByText(/Bodrum Sosyal Medya Akışı/)).toBeInTheDocument()
    );

    expect(screen.getAllByText("ÖRNEK").length).toBeGreaterThan(0);
    expect(screen.getAllByText("ÖRNEK İÇERİK").length).toBeGreaterThan(0);
    expect(screen.queryByText("CANLI")).toBeNull();
    expect(screen.getByTestId("district-no-live-sentiment")).toBeInTheDocument();
    expect(screen.getByTestId("district-sentiment-positive").textContent).toBe("0");
    expect(screen.getByTestId("district-sentiment-neutral").textContent).toBe("0");
    expect(screen.getByTestId("district-sentiment-negative").textContent).toBe("0");

    // Örnek içerik sayısı "Toplam Gönderi" sayaçına girmemeli.
    expect(
      screen.getByText("Toplam Gönderi").parentElement?.parentElement?.textContent
    ).toContain("veri yok");
  });

  it("DistrictPage: canlı gönderi duygu sayımına girer, örnek içerik girmez", async () => {
    mockSocialPosts = [
      {
        id: "sp-live-1",
        content:
          "Bodrum Torba yerleşiminde altyapı çalışması ve yol bakımı hakkında bilgisi yayımlandı",
        platform: "news",
        sentiment: "positive",
        published_at: new Date().toISOString(),
        url: "https://example.com/live-bodrum",
        author: "Test Haber",
      },
    ];

    renderDistrictPage();

    await waitFor(() => expect(screen.getByText("1 POST")).toBeInTheDocument());
    expect(screen.getByTestId("district-sentiment-positive").textContent).toBe("1");
    expect(screen.getByTestId("district-sentiment-neutral").textContent).toBe("0");
    expect(screen.getByTestId("district-sentiment-negative").textContent).toBe("0");
    expect(screen.queryByTestId("district-no-live-sentiment")).toBeNull();
  });
});

describe("Honest data states & mobile KPI — item 4 (SocialIntelSection)", () => {
  beforeEach(() => {
    localStorage.clear();
    useMonitorStore.getState().resetStore();
  });

  afterEach(() => {
    cleanup();
  });

  it("SocialIntelSection: veri yoksa AKTİF badge ve lexicon büyüklüğüne dayalı '138+ konu' göstermez", async () => {
    // Lexicon 138+ düzeyinde olsa bile veri yoksa konu sayısı "—" olmalı.
    const entries = Array.from({ length: 138 }, (_, i) => ({
      term: `test terim ${i}`,
      normalized: `test terim ${i}`,
      layer: "field_jargon" as const,
      addedAt: new Date().toISOString(),
      source: "manual" as const,
      isNewlyLearned: true,
      hitCount: 1,
    }));
    localStorage.setItem(LEXICON_STORAGE_KEY, JSON.stringify(entries));

    renderWithProviders(<SocialIntelSection />);

    await waitFor(() =>
      expect(screen.getByText(/Sosyal Medya Gündemi/)).toBeInTheDocument()
    );

    const card = screen.getByTestId("social-tracked-topics-card");
    expect(card.textContent).toContain("—");
    expect(card.textContent).not.toMatch(/\d+\+/);
    expect(screen.queryByText("AKTİF")).toBeNull();
    expect(screen.getByText("VERİ YOK")).toBeInTheDocument();
  });
});