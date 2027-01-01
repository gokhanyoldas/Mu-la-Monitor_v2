import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import React from "react";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import { Routes, Route, MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { AuthProvider, useAuth } from "@/hooks/useAuth";
import { I18nProvider } from "@/hooks/useTranslation";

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

vi.mock("@/lib/time-utils", () => ({
  formatRelativeTime: () => "az önce",
}));

vi.mock("@/lib/istanbulTime", () => ({
  toIstanbul: (d: Date) => d,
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

// Mock internal panels so they render without UnifiedIntelligenceProvider in tests
vi.mock("@/components/investigation/InvestigationHub", () => ({
  InvestigationHub: () => <div data-testid="diagram-live-signals">Investigation Hub</div>,
}));

vi.mock("@/components/dashboard/sections/ProtocolSection", () => ({
  ProtocolSection: () => <div data-testid="protocol-source-note">Protocol Section</div>,
}));

vi.mock("@/components/dashboard/sections/SocialIntelSection", () => ({
  SocialIntelSection: () => <div data-testid="social-intel-test-panel" />,
}));

const renderIndex = async (route: string) => {
  // Dynamic import after vi.resetModules() so mocked modules (incl. React.lazy
  // dynamic imports such as ProtocolSection) resolve through vi.mock.
  const { default: Index } = await import("@/pages/Index");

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
            React.createElement(
              Routes,
              null,
              React.createElement(Route, { path: "/", element: React.createElement(Index) }),
              React.createElement(Route, { path: "*", element: <div data-testid="not-found">404</div> })
            )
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

// Set the mocked Supabase session role for the next getSession call.
// Uses the top-level `supabase` mock (the same instance Index resolves via
// vi.mock); no vi.resetModules runs between, so mockResolvedValueOnce applies.
const setSessionRole = (role: "admin" | "analyst" | "user" | null) => {
  (supabase.auth.getSession as any).mockResolvedValueOnce({
    data: {
      session: role
        ? {
            user: { id: "test-user", app_metadata: { role } },
            access_token: "mock-token",
          }
        : null,
    },
  });
};

describe("Public Citizen Tab Gating — Mutfak/Salon Separation", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    // Re-establish default guest (no session) behavior on the shared supabase mock.
    (supabase.auth.getSession as any).mockResolvedValue({ data: { session: null } });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  describe("Guest on / (public citizen view)", () => {
    it("does NOT show Diyagram, Muğla Protokol tabs or Sistem Durumu button", async () => {
      localStorage.setItem("mugla-guest", "true");

      await renderIndex("/");

      await waitForAuthSettled();

      // The merged Social tab is the sole public landing tab.
      expect(screen.getByRole("button", { name: "Sosyal" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Genel Bakış" })).not.toBeInTheDocument();

      // Internal tabs are hidden from guests
      expect(screen.queryByText("Diyagram")).not.toBeInTheDocument();
      expect(screen.queryByText("Muğla Protokol")).not.toBeInTheDocument();

      // Management link and Sistem Durumu button are hidden from guests
      expect(screen.queryByText(/Yönetim Paneli/i)).not.toBeInTheDocument();
      expect(screen.queryByTestId("footer-system-status-btn")).not.toBeInTheDocument();
    });
  });

  describe("Guest visits /?tab=diyagram or /?tab=protokol", () => {
    it("does not render InvestigationHub and falls back to overview", async () => {
      localStorage.setItem("mugla-guest", "true");

      await renderIndex("/?tab=diyagram");

      await waitForAuthSettled();

      // Internal panel must not render
      expect(screen.queryByTestId("diagram-live-signals")).not.toBeInTheDocument();
      expect(screen.queryByTestId("protocol-source-note")).not.toBeInTheDocument();

      // Page still renders (fell back to public overview)
      expect(screen.getAllByText(/Muğla Monitör|Bölgesel İstihbarat/i).length).toBeGreaterThan(0);
    });

    it("does not render ProtocolSection and falls back to overview", async () => {
      localStorage.setItem("mugla-guest", "true");

      await renderIndex("/?tab=protokol");

      await waitForAuthSettled();

      expect(screen.queryByTestId("protocol-source-note")).not.toBeInTheDocument();
      expect(screen.queryByTestId("diagram-live-signals")).not.toBeInTheDocument();

      // Page still renders (fell back to public overview)
      expect(screen.getAllByText(/Muğla Monitör|Bölgesel İstihbarat/i).length).toBeGreaterThan(0);
    });
  });

  describe("Guest visits /?tab=sosyal", () => {
    it("still works for guests", async () => {
      localStorage.setItem("mugla-guest", "true");

      await renderIndex("/?tab=sosyal");

      await waitForAuthSettled();

      // Sosyal tab is visible and active
      expect(screen.getByRole("button", { name: "Sosyal" })).toBeInTheDocument();
      // Page renders without crashing
      expect(screen.getAllByText(/Muğla Monitör|Bölgesel İstihbarat/i).length).toBeGreaterThan(0);
    });
  });

  describe("Plain user role (non-staff)", () => {
    it("does NOT show Diyagram tab or panel and falls back to overview", async () => {
      localStorage.setItem("mugla-guest", "false");
      await setSessionRole("user");

      await renderIndex("/?tab=diyagram");
      await waitForAuthSettled();

      expect(screen.queryByText("Diyagram")).not.toBeInTheDocument();
      expect(screen.queryByTestId("diagram-live-signals")).not.toBeInTheDocument();
      expect(screen.getAllByText(/Muğla Monitör|Bölgesel İstihbarat/i).length).toBeGreaterThan(0);
    });

    it("does NOT show Muğla Protokol tab or panel and falls back to overview", async () => {
      localStorage.setItem("mugla-guest", "false");
      await setSessionRole("user");

      await renderIndex("/?tab=protokol");
      await waitForAuthSettled();

      expect(screen.queryByText("Muğla Protokol")).not.toBeInTheDocument();
      expect(screen.queryByTestId("protocol-source-note")).not.toBeInTheDocument();
      expect(screen.getAllByText(/Muğla Monitör|Bölgesel İstihbarat/i).length).toBeGreaterThan(0);
    });
  });

  describe("Authorized admin/analyst users", () => {
    it("admin sees Diyagram, Muğla Protokol tabs and Sistem Durumu button", async () => {
      localStorage.setItem("mugla-guest", "false");
      await setSessionRole("admin");

      await renderIndex("/?tab=diyagram");

      await waitForAuthSettled();

      // Internal tabs are visible to staff (appear after auth session loads)
      await waitFor(() => {
        expect(screen.getByText("Diyagram")).toBeInTheDocument();
        expect(screen.getByText("Muğla Protokol")).toBeInTheDocument();
        expect(screen.getByTestId("footer-system-status-btn")).toBeInTheDocument();
        expect(screen.getByTestId("diagram-live-signals")).toBeInTheDocument();
      });
    });

    it("analyst sees Diyagram, Muğla Protokol tabs and Sistem Durumu button", async () => {
      localStorage.setItem("mugla-guest", "false");
      await setSessionRole("analyst");

      await renderIndex("/?tab=protokol");

      await waitForAuthSettled();

      // Internal tabs are visible to staff (appear after auth session loads)
      await waitFor(() => {
        expect(screen.getByText("Diyagram")).toBeInTheDocument();
        expect(screen.getByText("Muğla Protokol")).toBeInTheDocument();
        expect(screen.getByTestId("footer-system-status-btn")).toBeInTheDocument();
        expect(screen.getByTestId("protocol-source-note")).toBeInTheDocument();
      });
    });
  });
});
