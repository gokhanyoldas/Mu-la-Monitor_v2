import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import React from "react";
import { render, screen, cleanup } from "@testing-library/react";
import { Routes, Route, MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AuthProvider, useAuth } from "@/hooks/useAuth";
import { I18nProvider } from "@/hooks/useTranslation";
import { DataFreshnessBadge } from "@/components/common/DataFreshnessBadge";

// Mock Supabase client
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getSession: vi.fn().mockResolvedValue({ data: { session: null } }),
      onAuthStateChange: vi.fn(() => ({
        data: { subscription: { unsubscribe: vi.fn() } },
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

vi.mock("@/lib/time-utils", () => ({
  formatRelativeTime: (d: any) => (d ? "12 dk önce" : "—"),
}));

vi.mock("@/data/districts", () => ({
  DISTRICTS: [],
  getDistrictBySlug: () => undefined,
}));

vi.mock("@/components/dashboard/AlertPanel", () => ({
  AlertPanel: () => null,
}));

vi.mock("@/components/dashboard/AccessibilityToolbar", () => ({
  AccessibilityToolbar: () => null,
}));

vi.mock("@/components/LanguageSwitcher", () => ({
  LanguageSwitcher: () => null,
}));

vi.mock("@/components/dashboard/AccountMenu", () => ({
  AccountMenu: () => null,
}));

vi.mock("@/components/NotificationBell", () => ({
  NotificationBell: () => null,
}));

const renderWithProviders = (ui: React.ReactNode, route = "/") => {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  return render(
    React.createElement(
      QueryClientProvider,
      { client: qc },
      React.createElement(
        MemoryRouter,
        { initialEntries: [route] },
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
    )
  );
};

// Helper to wait for auth loading to complete (UI-based)
const waitForAuthSettled = async () => {
  await new Promise((resolve) => setTimeout(resolve, 0));
};

describe("DataFreshnessBadge", () => {
  beforeEach(() => {
    vi.resetModules();
    localStorage.clear();
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders Canlı mode with source and relative time", () => {
    renderWithProviders(
      <DataFreshnessBadge source="AFAD" lastUpdated={Date.now() - 12 * 60 * 1000} mode="Canlı" />
    );

    expect(screen.getByText("CANLI")).toBeInTheDocument();
    expect(screen.getByText("AFAD")).toBeInTheDocument();
    expect(screen.getByText("12 dk önce")).toBeInTheDocument();
  });

  it("renders Önbellek mode", () => {
    renderWithProviders(
      <DataFreshnessBadge source="Meteoroloji" lastUpdated={Date.now() - 2 * 60 * 60 * 1000} mode="Önbellek" />
    );

    expect(screen.getByText("ÖNBELLEK")).toBeInTheDocument();
    expect(screen.getByText("Meteoroloji")).toBeInTheDocument();
  });

  it("renders Tahmini mode", () => {
    renderWithProviders(
      <DataFreshnessBadge source="ADM / MUSKİ" lastUpdated={null} mode="Tahmini" />
    );

    expect(screen.getByText("TAHMİNİ")).toBeInTheDocument();
    expect(screen.getByText("ADM / MUSKİ")).toBeInTheDocument();
  });

  it("safely handles missing timestamp without Invalid Date or NaN", () => {
    renderWithProviders(
      <DataFreshnessBadge source="TomTom" lastUpdated={null} mode="Canlı" />
    );

    // Timestamp yok ⇒ CANLI iddiası yapılamaz, Önbellek gösterilir.
    expect(screen.getByText("ÖNBELLEK")).toBeInTheDocument();
    expect(screen.getByText("TomTom")).toBeInTheDocument();
    // Should not render "Invalid Date" or "NaN"
    expect(screen.queryByText(/Invalid Date/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/NaN/i)).not.toBeInTheDocument();
  });

  it("safely handles invalid timestamp string", () => {
    renderWithProviders(
      <DataFreshnessBadge source="Muğla Monitör" lastUpdated="not-a-date" mode="Önbellek" />
    );

    expect(screen.getByText("ÖNBELLEK")).toBeInTheDocument();
    expect(screen.queryByText(/Invalid Date/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/NaN/i)).not.toBeInTheDocument();
  });

  it("renders fallback for undefined timestamp", () => {
    renderWithProviders(
      <DataFreshnessBadge source="AFAD" lastUpdated={undefined} mode="Canlı" />
    );

    // Timestamp yok ⇒ CANLI iddiası yapılamaz, Önbellek gösterilir.
    expect(screen.getByText("ÖNBELLEK")).toBeInTheDocument();
    expect(screen.getByText("AFAD")).toBeInTheDocument();
  });
});

describe("/vatandas Route Alias", () => {
  beforeEach(() => {
    vi.resetModules();
    localStorage.clear();
    vi.clearAllMocks();
    localStorage.setItem("mugla-guest", "true");
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders the public citizen view at /vatandas", async () => {
    const Index = (await import("@/pages/Index")).default;

    renderWithProviders(
      React.createElement(
        Routes,
        null,
        React.createElement(Route, { path: "/vatandas", element: React.createElement(Index) }),
        React.createElement(Route, { path: "*", element: <div data-testid="not-found">404</div> })
      ),
      "/vatandas"
    );

    await waitForAuthSettled();

    // Same public citizen content as "/" should render at /vatandas
    expect(screen.queryByText(/Muğla Monitör/i)).toBeInTheDocument();
    expect(screen.queryByTestId("not-found")).not.toBeInTheDocument();
  });

  it("preserves query params at /vatandas", async () => {
    const Index = (await import("@/pages/Index")).default;

    renderWithProviders(
      React.createElement(
        Routes,
        null,
        React.createElement(Route, { path: "/vatandas", element: React.createElement(Index) }),
        React.createElement(Route, { path: "*", element: <div data-testid="not-found">404</div> })
      ),
      "/vatandas?tab=sosyal"
    );

    await waitForAuthSettled();

    expect(screen.queryByText(/Muğla Monitör/i)).toBeInTheDocument();
    expect(screen.queryByTestId("not-found")).not.toBeInTheDocument();
  });
});
