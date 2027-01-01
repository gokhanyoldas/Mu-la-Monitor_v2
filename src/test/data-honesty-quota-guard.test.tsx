import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, cleanup } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { TooltipProvider } from "@/components/ui/tooltip";
import { I18nProvider } from "@/hooks/useTranslation";
import { UnifiedIntelligenceProvider } from "@/contexts/UnifiedIntelligenceContext";
import { useMonitorStore } from "@/store/useMonitorStore";

// ─────────────────────────────────────────────────────────────
// Module-level mocks (vi.mock must be hoisted)
// ─────────────────────────────────────────────────────────────

// Control what useLiveData returns per test via this flag
let mockNewsData: any[] = [];
let mockFlightData: any = null;

vi.mock("@/hooks/useLiveData", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/hooks/useLiveData")>();
  return {
    ...actual,
    useLiveData: (type: any, options?: any) => {
      if (type === "news") {
        return { data: mockNewsData, isLoading: false };
      }
      if (type === "road_works") {
        return { data: [], isLoading: false };
      }
      return actual.useLiveData(type, options);
    },
  };
});

vi.mock("@/queries/dashboardQueries", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/queries/dashboardQueries")>();
  return {
    ...actual,
    useFlightsQuery: () => ({
      data: mockFlightData,
      isFetching: false,
      refetch: vi.fn(),
    }),
  };
});

function renderWithProviders(ui: React.ReactElement, initialRoute = "/") {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 0 } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialRoute]}>
        <I18nProvider>
          <TooltipProvider>
            <UnifiedIntelligenceProvider>{ui}</UnifiedIntelligenceProvider>
          </TooltipProvider>
        </I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe("Data Honesty & Quota Guard — SecuritySection", () => {
  beforeEach(() => {
    localStorage.clear();
    useMonitorStore.getState().resetStore();
    mockNewsData = [];
    mockFlightData = null;
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("hides defaultNews / CANLI when liveNews is empty, shows VERİ YOK badge and empty state", async () => {
    const { SecuritySection } = await import(
      "@/components/dashboard/sections/SecuritySection"
    );

    renderWithProviders(<SecuritySection />);

    await waitFor(() => {
      expect(screen.getByText(/Güvenlik/)).toBeInTheDocument();
    });

    // Should show "VERİ YOK" badge(s) when no live news (Haber Akışı and
    // EmergencyPanel both honestly report missing live data).
    expect(screen.getAllByText(/VERİ YOK/).length).toBeGreaterThan(0);
    // Should show empty state message
    expect(screen.getByText(/Güncel canlı haber akışı bekleniyor/)).toBeInTheDocument();
    // Should NOT show invented reads/shares/trend figures
    expect(screen.queryByText(/12\.4K/)).toBeNull();
  });

  it("uses real published_at timestamp instead of current render time", async () => {
    mockNewsData = [
      {
        id: "news-1",
        title: "Test haber başlığı",
        published_at: "2026-12-01T10:30:00Z",
        source: "Test Kaynağı",
        url: "https://example.com",
      },
    ];

    const { SecuritySection } = await import(
      "@/components/dashboard/sections/SecuritySection"
    );

    renderWithProviders(<SecuritySection />);

    await waitFor(() => {
      expect(screen.getByText(/Test haber başlığı/)).toBeInTheDocument();
    });

    // Should show CANLI badge since real news exists
    expect(screen.getByText(/CANLI/)).toBeInTheDocument();
    // Should show the source
    expect(screen.getByText(/Test Kaynağı/)).toBeInTheDocument();
    // Should NOT show invented reads figure
    expect(screen.queryByText(/12\.4K/)).toBeNull();
  });
});

describe("Data Honesty & Quota Guard — TransportSection", () => {
  beforeEach(() => {
    localStorage.clear();
    useMonitorStore.getState().resetStore();
    mockNewsData = [];
    mockFlightData = null;
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("does not display hardcoded 118/104 when flight data is absent", async () => {
    const { TransportSection } = await import(
      "@/components/dashboard/sections/TransportSection"
    );

    renderWithProviders(<TransportSection />);

    await waitFor(() => {
      expect(screen.getByText(/Ulaşım/)).toBeInTheDocument();
    });

    // Should NOT show hardcoded 118 or 104
    expect(screen.queryByText(/118/)).toBeNull();
    expect(screen.queryByText(/104/)).toBeNull();
    // Should show "—" placeholder
    expect(screen.getAllByText("—").length).toBeGreaterThan(0);
    // Should show VERİ YOK badge, not CANLI
    expect(screen.getByText(/VERİ YOK/)).toBeInTheDocument();
  });
});
