import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import React from "react";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AuthProvider, useAuth } from "@/hooks/useAuth";
import { I18nProvider } from "@/hooks/useTranslation";
import { CityMap, OSM_TILE_URL } from "@/components/map/CityMap";

// Mock Supabase client
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getSession: vi.fn().mockResolvedValue({ data: { session: null } }),
      onAuthStateChange: vi.fn(() => ({
        data: { subscription: { unsubscribe: vi.fn() } }
      })),
      signOut: vi.fn().mockResolvedValue({ error: null }),
    },
    from: vi.fn(() => ({
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
    })),
    functions: {
      invoke: vi.fn().mockResolvedValue({ data: null, error: null }),
    },
  },
  isSupabaseClientConfigured: false,
}));

// Mock hooks that have external dependencies
vi.mock("@/hooks/useLiveData", () => ({
  useLiveData: () => ({ data: null }),
}));

vi.mock("@/hooks/useTranslation", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/hooks/useTranslation")>();
  return {
    ...actual,
    useTranslation: () => ({
      lang: "tr" as const,
      t: (key: string) => key,
      translate: (text: any) => (typeof text === "string" ? text : String(text ?? "")),
    }),
    I18nProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  };
});

// Mock useMonitorStore to avoid Zustand persistence side effects in tests
vi.mock("@/store/useMonitorStore", () => {
  const setActiveDistrict = vi.fn();
  return {
    useMonitorStore: vi.fn((selector: any) => {
      if (selector.name === "setActiveDistrict") return setActiveDistrict;
      if (selector.name === "activeDistrict") return null;
      return selector({ activeDistrict: null, setActiveDistrict } as any);
    }),
    __setActiveDistrictMock: setActiveDistrict,
  };
});

const renderWithProviders = (ui: React.ReactNode) => {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  return render(
    React.createElement(
      QueryClientProvider,
      { client: qc },
      React.createElement(
        I18nProvider,
        null,
        React.createElement(
          AuthProvider,
          null,
          ui
        )
      )
    )
  );
};

const CARTO_FORBIDDEN = /carto\.com|cartocdn/;

describe("CityMap — Unified Leaflet Map Core", () => {
  beforeEach(() => {
    vi.resetModules();
    localStorage.clear();
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  describe("basemap (no API key)", () => {
    it("uses keyless OpenStreetMap tiles (no carto.com / cartocdn)", () => {
      expect(OSM_TILE_URL).toBe("https://tile.openstreetmap.org/{z}/{x}/{y}.png");
      expect(OSM_TILE_URL).not.toMatch(CARTO_FORBIDDEN);
    });
  });

  describe("rendering", () => {
    it("renders public variant (light basemap) without crashing", () => {
      renderWithProviders(<CityMap variant="public" height="300px" />);

      expect(screen.getByTestId("city-map-container")).toBeInTheDocument();
      expect(screen.getByTestId("city-map-variant-badge")).toBeInTheDocument();
      expect(screen.getByTestId("map-layer-toggle-deprem")).toBeInTheDocument();
      expect(screen.getByTestId("map-layer-toggle-yangin")).toBeInTheDocument();
      expect(screen.getByTestId("map-layer-toggle-trafik")).toBeInTheDocument();
      expect(screen.getByTestId("map-layer-toggle-kesintiler")).toBeInTheDocument();
    });

    it("renders institutional variant (dark basemap) without crashing", () => {
      renderWithProviders(<CityMap variant="institutional" height="400px" />);

      expect(screen.getByTestId("city-map-container")).toBeInTheDocument();
      expect(screen.getByTestId("city-map-variant-badge")).toBeInTheDocument();
      expect(screen.getByTestId("map-layer-toggle-deprem")).toBeInTheDocument();
      expect(screen.getByTestId("map-layer-toggle-yangin")).toBeInTheDocument();
      expect(screen.getByTestId("map-layer-toggle-trafik")).toBeInTheDocument();
      expect(screen.getByTestId("map-layer-toggle-kesintiler")).toBeInTheDocument();
    });

    it("renders with heatPoints without crashing (traffic overlay)", () => {
      const heatPoints: [number, number, number][] = [
        [37.0344, 27.4305, 0.8],
        [36.855, 28.2742, 0.5],
      ];

      renderWithProviders(
        <CityMap variant="public" height="300px" heatPoints={heatPoints} trafficHeatEnabled={true} />
      );

      expect(screen.getByTestId("city-map-container")).toBeInTheDocument();
    });

    it("renders with trafficHeatEnabled=false and empty heatPoints without crashing", () => {
      renderWithProviders(
        <CityMap variant="public" height="300px" heatPoints={[]} trafficHeatEnabled={false} />
      );

      expect(screen.getByTestId("city-map-container")).toBeInTheDocument();
    });

    it("district selection works without crashing (initialDistrict prop)", () => {
      renderWithProviders(<CityMap variant="public" height="300px" initialDistrict="bodrum" />);

      expect(screen.getByTestId("city-map-container")).toBeInTheDocument();
      expect(screen.getByText("Bodrum")).toBeInTheDocument();
    });

    it("syncStore prop renders without crashing", () => {
      renderWithProviders(<CityMap variant="public" height="300px" syncStore={true} />);

      expect(screen.getByTestId("city-map-container")).toBeInTheDocument();
    });

    it("does not expose raw internal telemetry in citizen-facing badges", () => {
      renderWithProviders(<CityMap variant="public" height="300px" />);

      const bodyText = document.body.textContent ?? "";
      expect(bodyText).not.toMatch(/baseline/i);
      expect(bodyText).not.toMatch(/spike.?scanner/i);
      expect(bodyText).not.toMatch(/sentiment float/i);
    });
  });

  describe("on-demand layer toggles", () => {
    it("layer toggles activate and deactivate safely with empty data", () => {
      renderWithProviders(<CityMap variant="public" height="300px" />);

      const depremToggle = screen.getByTestId("map-layer-toggle-deprem");
      expect(depremToggle).toHaveAttribute("aria-pressed", "false");

      // Toggle ON
      fireEvent.click(depremToggle);
      expect(depremToggle).toHaveAttribute("aria-pressed", "true");
      expect(screen.getByTestId("map-layer-active-deprem")).toBeInTheDocument();

      // Toggle OFF
      fireEvent.click(depremToggle);
      expect(depremToggle).toHaveAttribute("aria-pressed", "false");
      expect(screen.queryByTestId("map-layer-active-deprem")).not.toBeInTheDocument();
    });

    it("all four layer toggles work independently", () => {
      renderWithProviders(<CityMap variant="public" height="300px" />);

      for (const layerId of ["deprem", "yangin", "trafik", "kesintiler"]) {
        const toggle = screen.getByTestId(`map-layer-toggle-${layerId}`);
        fireEvent.click(toggle);
        expect(toggle).toHaveAttribute("aria-pressed", "true");
        expect(screen.getByTestId(`map-layer-active-${layerId}`)).toBeInTheDocument();
      }

      // All four should be active now
      expect(screen.getByTestId("map-layer-active-deprem")).toBeInTheDocument();
      expect(screen.getByTestId("map-layer-active-yangin")).toBeInTheDocument();
      expect(screen.getByTestId("map-layer-active-trafik")).toBeInTheDocument();
      expect(screen.getByTestId("map-layer-active-kesintiler")).toBeInTheDocument();
    });
  });
});
