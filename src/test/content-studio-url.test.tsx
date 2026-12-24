import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import React from "react";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import { Routes, Route, MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AuthProvider } from "@/hooks/useAuth";
import { I18nProvider } from "@/hooks/useTranslation";
import { supabase } from "@/integrations/supabase/client";

const { fetchContentStudioSourcesMock } = vi.hoisted(() => ({
  fetchContentStudioSourcesMock: vi.fn(),
}));

vi.mock("@/services/contentStudioData", () => ({
  fetchContentStudioSources: fetchContentStudioSourcesMock,
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getSession: vi.fn(),
      onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
      signOut: vi.fn().mockResolvedValue({ error: null }),
    },
    from: vi.fn(() => ({
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
    })),
  },
  isSupabaseClientConfigured: false,
}));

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
      translate: (text: unknown) => (typeof text === "string" ? text : String(text ?? "")),
    }),
    I18nProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  };
});

vi.mock("@/lib/time-utils", () => ({
  formatRelativeTime: () => "az önce",
}));

vi.mock("@/lib/istanbulTime", () => ({
  toIstanbul: (date: Date) => date,
}));

vi.mock("@/data/districts", () => ({
  DISTRICTS: [],
  getDistrictBySlug: () => undefined,
}));

vi.mock("@/components/dashboard/AlertPanel", () => ({ AlertPanel: () => null }));
vi.mock("@/components/dashboard/AccessibilityToolbar", () => ({ AccessibilityToolbar: () => null }));
vi.mock("@/components/LanguageSwitcher", () => ({ LanguageSwitcher: () => null }));
vi.mock("@/components/dashboard/AccountMenu", () => ({ AccountMenu: () => null }));
vi.mock("@/components/NotificationBell", () => ({ NotificationBell: () => null }));
vi.mock("@/components/dashboard/sections/ProtocolSection", () => ({
  ProtocolSection: () => <div data-testid="protocol-source-note">Protocol Section</div>,
}));
vi.mock("@/components/AISummaryCard", () => ({ AISummaryCard: () => null }));
vi.mock("@/components/dashboard/NewsletterSignupWidget", () => ({
  NewsletterSignupWidget: () => null,
}));
vi.mock("@/components/PublicFooterLegal", () => ({ PublicFooterLegal: () => null }));
vi.mock("@/components/EarthquakeAlertBanner", () => ({ EarthquakeAlertBanner: () => null }));

// Stub: keep this test focused on Index URL routing and role gating.
vi.mock("@/components/investigation/InvestigationHub", async () => {
  const { ContentStudio } = await import("@/components/content/ContentStudio");
  const { useSearchParams } = await import("react-router-dom");
  const { useAuth } = await import("@/hooks/useAuth");
  return {
    InvestigationHub: () => {
      const [searchParams] = useSearchParams();
      const { canRunAdminActions } = useAuth();
      return canRunAdminActions && searchParams.get("view") === "studio" ? (
        <ContentStudio />
      ) : (
        <div data-testid="mock-civic">Canlı İlişki Ağı</div>
      );
    },
  };
});

const fixtureSources = [
  {
    id: "alert-1",
    kind: "alert" as const,
    title: "Bodrum'da 4.2 büyüklüğünde deprem görüldü",
    summary: "AFAD bilgi verdi; hasar bildirimi alınmadı.",
    source: "AFAD",
    publishedAt: "2026-12-20T09:00:00Z",
    verification: "verified" as const,
  },
  {
    id: "social-1",
    kind: "social" as const,
    title: "Fethiye sahilinde yoğunluk yüksek.",
    summary: "Fethiye sahilinde yoğunluk yüksek. Deniz sıcaklığı 21 derece.",
    source: "mugla-local",
    publishedAt: "2026-12-20T06:00:00Z",
    verification: "verified" as const,
  },
  {
    id: "metric-1",
    kind: "metric" as const,
    title: "Nüfus (TÜİK ADNKS 2024)",
    summary: "Nüfus: 1.066.736 kişi · TÜİK ADNKS 2024. Kaynak: TÜİK ADNKS.",
    source: "TÜİK ADNKS",
    publishedAt: "2026-12-20T03:00:00Z",
    verification: "auto_approved" as const,
  },
];

const setSessionRole = (role: "admin" | "analyst" | "user" | "guest") => {
  (supabase.auth.getSession as any).mockResolvedValue({
    data: {
      session:
        role === "guest"
          ? null
          : { user: { id: "test-user", app_metadata: { role } }, access_token: "mock-token" },
    },
  });
};

const renderIndex = async (route: string, role: "admin" | "analyst" | "user" | "guest") => {
  localStorage.setItem("mugla-guest", role === "guest" ? "true" : "false");
  setSessionRole(role);
  const { default: Index } = await import("@/pages/Index");
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[route]}>
        <I18nProvider>
          <AuthProvider>
            <Routes>
              <Route path="/" element={<Index />} />
              <Route path="*" element={<div>404</div>} />
            </Routes>
          </AuthProvider>
        </I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
  await waitFor(() => expect(supabase.auth.getSession).toHaveBeenCalled());
};

describe("İçerik Stüdyosu — doğrudan URL erişimi", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    fetchContentStudioSourcesMock.mockResolvedValue({
      sources: fixtureSources,
      loadedAlerts: 1,
      loadedSocialPosts: 1,
      loadedMetricProposals: 1,
      error: null,
    });
  });

  afterEach(() => {
    cleanup();
  });

  it("admin ?tab=diyagram&view=studio ile stüdyoya girer ve kullanabilir", async () => {
    await renderIndex("/?tab=diyagram&view=studio", "admin");

    await waitFor(() => expect(screen.getByTestId("content-studio-root")).toBeInTheDocument());
    expect(screen.queryByTestId("hub-fallback")).not.toBeInTheDocument();
    expect(screen.getAllByText(/Bodrum'da 4\.2/).length).toBeGreaterThan(0);
  });

  it("analyst doğrudan URL ile de stüdyoya erişemez, verification'a düşer", async () => {
    await renderIndex("/?tab=diyagram&view=studio", "analyst");

    await waitFor(() => expect(screen.getByTestId("mock-civic")).toBeInTheDocument());
    expect(screen.queryByTestId("content-studio-root")).not.toBeInTheDocument();
    expect(screen.queryByTestId("studio-step-switcher")).not.toBeInTheDocument();
    expect(screen.queryByTestId("hub-fallback")).not.toBeInTheDocument();
  });

  it("user doğrudan URL ile de stüdyoya erişemez ve genel bakışa düşer", async () => {
    await renderIndex("/?tab=diyagram&view=studio", "user");

    await waitFor(() => expect(screen.getAllByText(/Muğla Monitör|Bölgesel İstihbarat/i).length).toBeGreaterThan(0));
    expect(screen.queryByTestId("hub-fallback")).not.toBeInTheDocument();
    expect(screen.queryByTestId("content-studio-root")).not.toBeInTheDocument();
  });

  it("guest doğrudan URL ile de stüdyoya erişemez ve genel bakışa düşer", async () => {
    await renderIndex("/?tab=diyagram&view=studio", "guest");

    await waitFor(() => expect(screen.getAllByText(/Muğla Monitör|Bölgesel İstihbarat/i).length).toBeGreaterThan(0));
    expect(screen.queryByTestId("content-studio-root")).not.toBeInTheDocument();
  });

  it("vatandaş sosyal sekmesi bozulmaz ve stüdyo görünmez", async () => {
    await renderIndex("/?tab=sosyal", "user");

    await waitFor(() => expect(screen.getByRole("button", { name: "Sosyal" })).toBeInTheDocument());
    expect(screen.queryByTestId("content-studio-root")).not.toBeInTheDocument();
  });
});