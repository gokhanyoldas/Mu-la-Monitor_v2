import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import React from "react";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { TooltipProvider } from "@/components/ui/tooltip";
import { I18nProvider } from "@/hooks/useTranslation";
import { UnifiedIntelligenceProvider } from "@/contexts/UnifiedIntelligenceContext";
import { AISummaryCard } from "@/components/AISummaryCard";

vi.mock("@/hooks/useAISummary", () => ({
  useAISummary: vi.fn(),
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: vi.fn(() => ({ canGenerateAI: true })),
}));

import { useAISummary } from "@/hooks/useAISummary";
import { useAuth } from "@/hooks/useAuth";

const mockedUseAISummary = vi.mocked(useAISummary);
const mockedUseAuth = vi.mocked(useAuth);

// 5 dakika önce ⇒ DataFreshnessBadge tarihini "5 dakika önce" olarak gösterir.
const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000).toISOString();

function renderWithProviders(ui: React.ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <TooltipProvider>
          <I18nProvider>
            <UnifiedIntelligenceProvider>{ui}</UnifiedIntelligenceProvider>
          </I18nProvider>
        </TooltipProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  localStorage.removeItem("mugla-lang");
  vi.resetAllMocks();
  mockedUseAuth.mockReturnValue({ canGenerateAI: true } as any);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("AISummaryCard — partly live badge", () => {
  it("shows 'KISMEN CANLI' + time, never a separate 'CANLI', when summary is partly live (tr)", () => {
    mockedUseAISummary.mockReturnValue({
      data: {
        type: "pulse",
        summary: "Özet metni.",
        generated_at: fiveMinutesAgo,
        sourceLabel: "KISMEN CANLI",
        isPartlyLive: true,
      },
      isLoading: false,
      error: null,
      refresh: vi.fn(),
    });

    renderWithProviders(<AISummaryCard type="pulse" />);

    // Parçalı canlı etiketi gösterilir.
    expect(screen.getByText("KISMEN CANLI")).toBeInTheDocument();
    // Zaman damgası mevcut.
    expect(screen.getByText("5 dakika önce")).toBeInTheDocument();
    // Ayrı bir "CANLI" rozeti gösterilmez (tam-metin eşleşme; "KISMEN CANLI" değildir).
    expect(screen.queryAllByText("CANLI")).toHaveLength(0);
  });

  it("shows 'PARTLY LIVE' + time in English", () => {
    localStorage.setItem("mugla-lang", "en");
    mockedUseAISummary.mockReturnValue({
      data: {
        type: "pulse",
        summary: "Summary text.",
        generated_at: fiveMinutesAgo,
        sourceLabel: "PARTLY LIVE",
        isPartlyLive: true,
      },
      isLoading: false,
      error: null,
      refresh: vi.fn(),
    });

    renderWithProviders(<AISummaryCard type="pulse" />);

    expect(screen.getByText("PARTLY LIVE")).toBeInTheDocument();
    expect(screen.queryAllByText("LIVE")).toHaveLength(0);
  });

  it("shows 'TEILWEISE LIVE' + time in German", () => {
    localStorage.setItem("mugla-lang", "de");
    mockedUseAISummary.mockReturnValue({
      data: {
        type: "pulse",
        summary: "Zusammenfassung.",
        generated_at: fiveMinutesAgo,
        sourceLabel: "TEILWEISE LIVE",
        isPartlyLive: true,
      },
      isLoading: false,
      error: null,
      refresh: vi.fn(),
    });

    renderWithProviders(<AISummaryCard type="pulse" />);

    expect(screen.getByText("TEILWEISE LIVE")).toBeInTheDocument();
    expect(screen.queryAllByText("LIVE")).toHaveLength(0);
  });

  it("regular live summary still shows 'CANLI' (no regression)", () => {
    mockedUseAISummary.mockReturnValue({
      data: {
        type: "daily",
        summary: "Günlük özet.",
        generated_at: fiveMinutesAgo,
        sourceLabel: "Gemini 3.5 Flash Lite",
      },
      isLoading: false,
      error: null,
      refresh: vi.fn(),
    });

    renderWithProviders(<AISummaryCard type="daily" />);

    expect(screen.getByText("CANLI")).toBeInTheDocument();
    expect(screen.queryByText("KISMEN CANLI")).not.toBeInTheDocument();
  });
});
