import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import React from "react";
import { render, screen, waitFor, cleanup } from "@testing-library/react";
import { Routes, Route, MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AuthProvider, useAuth } from "@/hooks/useAuth";
import { I18nProvider } from "@/hooks/useTranslation";
import { ProtectedRoute, AnalystOrAdminRoute } from "@/components/auth/RouteGuards";
import { DashboardHeader } from "@/components/dashboard/DashboardHeader";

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

// Fix 1: Use importOriginal to preserve all real exports (translateText, I18nProvider, etc.)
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

// Fix: Properly mock useMonitorStore - call selector with full state object
vi.mock("@/store/useMonitorStore", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/store/useMonitorStore")>();
  const initialState = actual.useMonitorStore.getState();
  return {
    ...actual,
    useMonitorStore: vi.fn((selector: any) => selector(initialState)),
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
  await waitFor(() => {
    expect(screen.queryByText(/Yetki kontrol ediliyor/i)).not.toBeInTheDocument();
  }, { timeout: 5000 });
};

describe("Routing Access Control — Dual Layer Architecture", () => {
  beforeEach(() => {
    vi.resetModules();
    localStorage.clear();
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  describe("Public Citizen Route (/) — Guest Access", () => {
    it("renders Index page for guest users without authentication", async () => {
      localStorage.setItem("mugla-guest", "true");

      const { useAuth: useTestAuth } = await import("@/hooks/useAuth");
      const Index = (await import("@/pages/Index")).default;

      const capturedAuth: { current: ReturnType<typeof useTestAuth> | null } = { current: null };
      function AuthProbe() {
        capturedAuth.current = useTestAuth();
        return null;
      }

      renderWithProviders(
        React.createElement(
          Routes,
          null,
          React.createElement(Route, { path: "/", element: React.createElement(Index) }),
          React.createElement(Route, { path: "*", element: <div data-testid="not-found">404</div> })
        )
      );

      await waitForAuthSettled();

      expect(capturedAuth.current?.isGuest).toBe(true);
      expect(capturedAuth.current?.hasDashboardAccess).toBe(true);
      expect(capturedAuth.current?.isAuthenticated).toBe(false);
      expect(capturedAuth.current?.role).toBe("guest");

      // Index page should render (check for a known element)
      expect(screen.queryByText(/Muğla Monitör|Bölgesel İstihbarat/i)).toBeInTheDocument();
    });

    it("shows DashboardHeader with tab navigation for guests", async () => {
      localStorage.setItem("mugla-guest", "true");

      renderWithProviders(
        React.createElement(DashboardHeader, {
          activeTab: "genel",
          onTabChange: vi.fn(),
        })
      );

      await waitFor(() => {
        expect(screen.getByText("Genel Bakış")).toBeInTheDocument();
        expect(screen.getByText("Ekonomi")).toBeInTheDocument();
        expect(screen.getByText("Sosyal")).toBeInTheDocument();
      });

      // Guest should NOT see management link
      expect(screen.queryByText(/Yönetim Paneli/i)).not.toBeInTheDocument();
    });
  });

  describe("Institutional Route (/yonetim) — Protected Access", () => {
    it("blocks guest users from accessing /yonetim", async () => {
      localStorage.setItem("mugla-guest", "true");

      const { useAuth: useTestAuth } = await import("@/hooks/useAuth");

      const capturedAuth: { current: ReturnType<typeof useTestAuth> | null } = { current: null };
      function AuthProbe() {
        capturedAuth.current = useTestAuth();
        return null;
      }

      renderWithProviders(
        <ProtectedRoute allowedRoles={["admin", "analyst"]}>
          <AuthProbe />
        </ProtectedRoute>,
        "/yonetim"
      );

      await waitForAuthSettled();

      // Wait for auth state to settle and role to be resolved
      await waitFor(() => {
        expect(capturedAuth.current?.role).toBe("guest");
        expect(capturedAuth.current?.isGuest).toBe(true);
      });

      // Should show access denied notice for guest
      expect(screen.getByText(/Bu Alan Yetkili Kullanıcılara Açık/i)).toBeInTheDocument();
      // Fix: Use getByRole for buttons to avoid collision with paragraph text
      expect(screen.getByRole("button", { name: /Giriş Yap/i })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Ana Sayfaya Dön/i })).toBeInTheDocument();
    });

    it("blocks regular authenticated users (role: user) from /yonetim", async () => {
      // Mock authenticated user with 'user' role
      const { supabase } = await import("@/integrations/supabase/client");
      (supabase.auth.getSession as any).mockResolvedValueOnce({
        data: {
          session: {
            user: { id: "test-user", app_metadata: { role: "user" } },
            access_token: "mock-token",
          },
        },
      });

      const { useAuth: useTestAuth } = await import("@/hooks/useAuth");

      const capturedAuth: { current: ReturnType<typeof useTestAuth> | null } = { current: null };
      function AuthProbe() {
        capturedAuth.current = useTestAuth();
        return null;
      }

      renderWithProviders(
        <ProtectedRoute allowedRoles={["admin", "analyst"]}>
          <AuthProbe />
        </ProtectedRoute>,
        "/yonetim"
      );

      await waitForAuthSettled();

      // Fix 2: Wait for auth state to settle with role="user"
      await waitFor(() => {
        expect(capturedAuth.current?.role).toBe("user");
        expect(capturedAuth.current?.isAuthenticated).toBe(true);
      });

      // Should show access denied notice for authenticated non-authorized user
      expect(screen.getByText(/Yetkisiz Erişim/i)).toBeInTheDocument();
      expect(screen.getByText(/Sadece yönetici ve analist rolleri/i)).toBeInTheDocument();
      // Fix: Use getByRole for the "Vatandaş Görünümüne Dön" button
      expect(screen.getByRole("button", { name: /Vatandaş Görünümüne Dön/i })).toBeInTheDocument();
    });

    it("allows admin users to access /yonetim", async () => {
      const { supabase } = await import("@/integrations/supabase/client");
      (supabase.auth.getSession as any).mockResolvedValueOnce({
        data: {
          session: {
            user: { id: "test-admin", app_metadata: { role: "admin" } },
            access_token: "mock-token",
          },
        },
      });

      const { useAuth: useTestAuth } = await import("@/hooks/useAuth");

      const capturedAuth: { current: ReturnType<typeof useTestAuth> | null } = { current: null };
      function AuthProbe() {
        capturedAuth.current = useTestAuth();
        return <div data-testid="admin-content">Admin Panel Content</div>;
      }

      renderWithProviders(
        <ProtectedRoute allowedRoles={["admin", "analyst"]}>
          <AuthProbe />
        </ProtectedRoute>,
        "/yonetim"
      );

      await waitForAuthSettled();

      // Fix 2: Wait for auth state to settle with role="admin"
      await waitFor(() => {
        expect(capturedAuth.current?.role).toBe("admin");
        expect(capturedAuth.current?.isAdmin).toBe(true);
        expect(capturedAuth.current?.canManageData).toBe(true);
      });

      // Should render the protected content
      expect(screen.getByTestId("admin-content")).toBeInTheDocument();
    });

    it("allows analyst users to access /yonetim", async () => {
      const { supabase } = await import("@/integrations/supabase/client");
      (supabase.auth.getSession as any).mockResolvedValueOnce({
        data: {
          session: {
            user: { id: "test-analyst", app_metadata: { role: "analyst" } },
            access_token: "mock-token",
          },
        },
      });

      const { useAuth: useTestAuth } = await import("@/hooks/useAuth");

      const capturedAuth: { current: ReturnType<typeof useTestAuth> | null } = { current: null };
      function AuthProbe() {
        capturedAuth.current = useTestAuth();
        return <div data-testid="analyst-content">Analyst Panel Content</div>;
      }

      renderWithProviders(
        <AnalystOrAdminRoute>
          <AuthProbe />
        </AnalystOrAdminRoute>,
        "/yonetim"
      );

      await waitForAuthSettled();

      // Fix 2: Wait for auth state to settle with role="analyst"
      await waitFor(() => {
        expect(capturedAuth.current?.role).toBe("analyst");
        expect(capturedAuth.current?.canManageData).toBe(true);
        expect(capturedAuth.current?.isAdmin).toBe(false);
      });

      // Should render the protected content
      expect(screen.getByTestId("analyst-content")).toBeInTheDocument();
    });

    it("shows Turkish notice with 'Giriş Yap' / 'Ana Sayfaya Dön' for unauthorized users", async () => {
      localStorage.setItem("mugla-guest", "true");

      renderWithProviders(
        <ProtectedRoute allowedRoles={["admin", "analyst"]}>
          <div data-testid="protected-content">Should not render</div>
        </ProtectedRoute>,
        "/yonetim"
      );

      await waitFor(() => {
        expect(screen.getByText(/Bu Alan Yetkili Kullanıcılara Açık/i)).toBeInTheDocument();
      });

      // Fix: Use getByRole for buttons
      expect(screen.getByRole("button", { name: /Giriş Yap/i })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Ana Sayfaya Dön/i })).toBeInTheDocument();
      expect(screen.queryByTestId("protected-content")).not.toBeInTheDocument();
    });
  });

  describe("DashboardHeader — Role-based Navigation", () => {
    it("shows 'Yönetim Paneli' link for admin users", async () => {
      const { supabase } = await import("@/integrations/supabase/client");
      (supabase.auth.getSession as any).mockResolvedValueOnce({
        data: {
          session: {
            user: { id: "test-admin", app_metadata: { role: "admin" } },
            access_token: "mock-token",
          },
        },
      });

      renderWithProviders(
        React.createElement(DashboardHeader, {
          activeTab: "genel",
          onTabChange: vi.fn(),
        })
      );

      await waitFor(() => {
        expect(screen.getByText(/Yönetim Paneli/i)).toBeInTheDocument();
      });

      const managementLink = screen.getByText(/Yönetim Paneli/i).closest("a");
      expect(managementLink).toHaveAttribute("href", "/yonetim");
    });

    it("shows 'Yönetim Paneli' link for analyst users", async () => {
      const { supabase } = await import("@/integrations/supabase/client");
      (supabase.auth.getSession as any).mockResolvedValueOnce({
        data: {
          session: {
            user: { id: "test-analyst", app_metadata: { role: "analyst" } },
            access_token: "mock-token",
          },
        },
      });

      renderWithProviders(
        React.createElement(DashboardHeader, {
          activeTab: "genel",
          onTabChange: vi.fn(),
        })
      );

      await waitFor(() => {
        expect(screen.getByText(/Yönetim Paneli/i)).toBeInTheDocument();
      });
    });

    it("does NOT show 'Yönetim Paneli' link for regular users", async () => {
      const { supabase } = await import("@/integrations/supabase/client");
      (supabase.auth.getSession as any).mockResolvedValueOnce({
        data: {
          session: {
            user: { id: "test-user", app_metadata: { role: "user" } },
            access_token: "mock-token",
          },
        },
      });

      renderWithProviders(
        React.createElement(DashboardHeader, {
          activeTab: "genel",
          onTabChange: vi.fn(),
        })
      );

      await waitFor(() => {
        expect(screen.queryByText(/Yönetim Paneli/i)).not.toBeInTheDocument();
      });
    });

    it("does NOT show 'Yönetim Paneli' link for guest users", async () => {
      localStorage.setItem("mugla-guest", "true");

      renderWithProviders(
        React.createElement(DashboardHeader, {
          activeTab: "genel",
          onTabChange: vi.fn(),
        })
      );

      await waitFor(() => {
        expect(screen.queryByText(/Yönetim Paneli/i)).not.toBeInTheDocument();
      });
    });
  });

  describe("ProtectedRoute Component", () => {
    it("renders children when user has allowed role", async () => {
      const { supabase } = await import("@/integrations/supabase/client");
      (supabase.auth.getSession as any).mockResolvedValueOnce({
        data: {
          session: {
            user: { id: "test-admin", app_metadata: { role: "admin" } },
            access_token: "mock-token",
          },
        },
      });

      renderWithProviders(
        <ProtectedRoute allowedRoles={["admin", "analyst"]}>
          <div data-testid="guarded-content">Guarded Content</div>
        </ProtectedRoute>
      );

      await waitFor(() => {
        expect(screen.getByTestId("guarded-content")).toBeInTheDocument();
      });
    });

    // Fix: Test authenticated non-authorized role (user) showing "Yetkisiz Erişim"
    it("shows access denied when authenticated user lacks allowed role", async () => {
      const { supabase } = await import("@/integrations/supabase/client");
      (supabase.auth.getSession as any).mockResolvedValueOnce({
        data: {
          session: {
            user: { id: "test-user", app_metadata: { role: "user" } },
            access_token: "mock-token",
          },
        },
      });

      renderWithProviders(
        <ProtectedRoute allowedRoles={["admin", "analyst"]}>
          <div data-testid="guarded-content">Guarded Content</div>
        </ProtectedRoute>,
        "/yonetim"
      );

      await waitFor(() => {
        // Match exact text for authenticated non-authorized user
        expect(screen.getByText(/Yetkisiz Erişim/i)).toBeInTheDocument();
      });

      expect(screen.queryByTestId("guarded-content")).not.toBeInTheDocument();
    });

    // Additional test: guest shows "Bu Alan Yetkili Kullanıcılara Açık"
    it("shows guest notice when guest user lacks allowed role", async () => {
      localStorage.setItem("mugla-guest", "true");

      renderWithProviders(
        <ProtectedRoute allowedRoles={["admin", "analyst"]}>
          <div data-testid="guarded-content">Guarded Content</div>
        </ProtectedRoute>,
        "/yonetim"
      );

      await waitFor(() => {
        expect(screen.getByText(/Bu Alan Yetkili Kullanıcılara Açık/i)).toBeInTheDocument();
      });

      expect(screen.queryByTestId("guarded-content")).not.toBeInTheDocument();
    });
  });
});