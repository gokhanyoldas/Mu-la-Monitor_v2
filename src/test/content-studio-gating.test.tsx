import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import React from "react";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const { fetchContentStudioSourcesMock, writeTextMock } = vi.hoisted(() => ({
  fetchContentStudioSourcesMock: vi.fn(),
  writeTextMock: vi.fn().mockResolvedValue(undefined),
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

vi.mock("@/components/investigation/InvestigationEvidenceCards", () => ({
  InvestigationEvidenceCards: () => <div data-testid="mock-evidence-cards" />,
}));
vi.mock("@/components/investigation/InterrogationRoomConsole", () => ({
  InterrogationRoomConsole: () => <div data-testid="mock-console" />,
}));
vi.mock("@/components/investigation/LiveCivicGraph", () => ({
  LiveCivicGraph: () => <div data-testid="mock-civic" />,
}));
vi.mock("@/services/liveDiagramBuilder", () => ({
  fetchLiveDiagramSources: vi.fn(async () => ({ posts: [], alerts: [], protocolMembers: [] })),
  buildLiveDiagramGraph: () => ({
    nodes: [],
    links: [],
    dossiers: [],
    posts: [],
    alerts: [],
    protocolMembers: [],
    fetchedAt: new Date().toISOString(),
  }),
}));
vi.mock("@/contexts/UnifiedIntelligenceContext", () => ({
  useUnifiedIntelligence: () => ({
    dynamicDossiers: [],
    activeDynamicDossierId: null,
    setActiveDynamicDossierId: vi.fn(),
  }),
}));

import { AuthProvider } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { ContentStudio } from "@/components/content/ContentStudio";
import { InvestigationHub } from "@/components/investigation/InvestigationHub";
import type { StudioSource } from "@/lib/contentStudio";

const fixtureSources: StudioSource[] = [
  {
    id: "alert-1",
    kind: "alert",
    title: "Bodrum'da 4.2 büyüklüğünde deprem görüldü",
    summary: "AFAD bilgi verdi; hasar bildirimi alınmadı.",
    source: "AFAD",
    publishedAt: "2026-12-20T09:00:00Z",
    verification: "verified",
  },
  {
    id: "social-1",
    kind: "social",
    title: "Fethiye sahilinde yoğunluk yüksek.",
    summary: "Fethiye sahilinde yoğunluk yüksek. Deniz sıcaklığı 21 derece.",
    source: "mugla-local",
    publishedAt: "2026-12-20T06:00:00Z",
    verification: "verified",
  },
  {
    id: "metric-1",
    kind: "metric",
    title: "Nüfus (TÜİK ADNKS 2024)",
    summary: "Nüfus: 1.066.736 kişi · TÜİK ADNKS 2024. Kaynak: TÜİK ADNKS.",
    source: "TÜİK ADNKS",
    publishedAt: "2026-12-20T03:00:00Z",
    verification: "auto_approved",
  },
];

const setSessionRole = (role: "admin" | "analyst" | "user" | "guest") => {
  (supabase.auth.getSession as any).mockResolvedValue({
    data: {
      session:
        role === "guest"
          ? null
          : {
              user: { id: "test-user", app_metadata: { role } },
              access_token: "mock-token",
            },
    },
  });
};

const renderStudio = (role: "admin" | "analyst" | "user" | "guest") => {
  localStorage.setItem("mugla-guest", role === "guest" ? "true" : "false");
  setSessionRole(role);
  return render(
    <AuthProvider>
      <ContentStudio />
    </AuthProvider>
  );
};

const waitForSourcesReady = async () => {
  await waitFor(() => expect(screen.getByRole("button", { name: "Tümü" })).toBeInTheDocument());
};

const renderHub = (params: {
  role: "admin" | "analyst" | "user" | "guest";
  canAccessStudio?: boolean;
}) => {
  localStorage.setItem("mugla-guest", params.role === "guest" ? "true" : "false");
  setSessionRole(params.role);
  return render(
    <AuthProvider>
      <MemoryRouter initialEntries={["/?tab=diyagram&view=studio"]}>
        <InvestigationHub />
      </MemoryRouter>
    </AuthProvider>
  );
};

describe("İçerik Stüdyosu — admin-only gate", () => {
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
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: writeTextMock },
      configurable: true,
    });
  });

  afterEach(() => {
    cleanup();
    window.innerWidth = 1024;
  });

  it("admin stüdyoyu görur, kaynak seçer ve X flood'ta her tweet <= 280 karakterdir", async () => {
    renderStudio("admin");

    await waitFor(() => expect(screen.getByTestId("content-studio-root")).toBeInTheDocument());
    await waitForSourcesReady();
    expect(screen.getByText("Bugünün Kaynakları")).toBeInTheDocument();
    expect(screen.getAllByText(/Bodrum'da 4\.2/).length).toBeGreaterThan(0);

    fireEvent.click(screen.getByTestId("studio-output-tab-x"));
    await waitFor(() => expect(screen.getByTestId("studio-output-x")).toBeInTheDocument());

    const counters = screen.getAllByTestId(/^x-counter-/);
    expect(counters.length).toBeGreaterThanOrEqual(3);
    expect(counters.length).toBeLessThanOrEqual(4);
    for (const counter of counters) {
      const match = counter.textContent?.match(/^(\d+)\/280$/);
      expect(match).toBeTruthy();
      expect(Number(match?.[1])).toBeLessThanOrEqual(280);
    }

    fireEvent.click(screen.getByTestId("studio-x-copy-1"));
    await waitFor(() => expect(writeTextMock).toHaveBeenCalled());
    const copied = writeTextMock.mock.calls[0]?.[0];
    expect(typeof copied === "string").toBe(true);
    expect((copied as string).length).toBeLessThanOrEqual(280);
  });

  it.each(["analyst", "user", "guest"] as const)(
    "%s rolünde stüdyo görünmez ve veri çekilmez",
    async (role) => {
      renderStudio(role);
      await new Promise((resolve) => setTimeout(resolve, 50));

      expect(screen.queryByTestId("content-studio-root")).not.toBeInTheDocument();
      expect(screen.queryByTestId("studio-step-switcher")).not.toBeInTheDocument();
      expect(fetchContentStudioSourcesMock).not.toHaveBeenCalled();
    }
  );

  it("InvestigationHub admin için stüdyo butonu gösterir ve açılışta stüdyo render eder", async () => {
    renderHub({ role: "admin" });
    await waitFor(() => expect(screen.getByTestId("hub-toggle-studio")).toBeInTheDocument());
    await waitFor(() => expect(screen.getByTestId("content-studio-root")).toBeInTheDocument());
    expect(screen.queryByTestId("mock-civic")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "Canlı İlişki Ağı" }));
    await waitFor(() => expect(screen.getByTestId("mock-civic")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("tab", { name: "İçerik Stüdyosu" }));
    await waitFor(() => expect(screen.getByTestId("content-studio-root")).toBeInTheDocument());
  });

  it("InvestigationHub analist için stüdyo butonu göstermez ve ?view=studio ile canlı ağa düşer", async () => {
    renderHub({ role: "analyst", canAccessStudio: false });
    await waitFor(() => expect(screen.getByTestId("mock-civic")).toBeInTheDocument());
    expect(screen.queryByTestId("hub-toggle-studio")).not.toBeInTheDocument();
    expect(screen.queryByTestId("content-studio-root")).not.toBeInTheDocument();
    expect(screen.queryByTestId("mock-evidence-cards")).not.toBeInTheDocument();
  });
});

describe("İçerik Stüdyosu — dürüst boş durumlar", () => {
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
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: writeTextMock },
      configurable: true,
    });
  });

  afterEach(() => {
    cleanup();
  });

  it("kaynak yüklenemezse uydurma haber/istatistik üretmez", async () => {
    fetchContentStudioSourcesMock.mockResolvedValue({
      sources: [],
      loadedAlerts: 0,
      loadedSocialPosts: 0,
      loadedMetricProposals: 0,
      error: null,
    });
    renderStudio("admin");

    await waitFor(() => expect(screen.getByTestId("studio-empty-sources")).toBeInTheDocument());
    expect(screen.queryByTestId("studio-output-x")).not.toBeInTheDocument();
    expect(screen.queryByText(/Tweet 1\/3/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Japan|Indonesia/)).not.toBeInTheDocument();
  });

  it("hiç kaynak seçilmezse boş seçim durumudur ve çıktı üretilmez", async () => {
    renderStudio("admin");
    await waitFor(() => expect(screen.getByTestId("content-studio-root")).toBeInTheDocument());
    await waitForSourcesReady();

    fireEvent.click(screen.getByRole("button", { name: "Temizle" }));
    expect(screen.getByTestId("studio-empty-selection")).toBeInTheDocument();
    expect(screen.queryByTestId("studio-output-x")).not.toBeInTheDocument();
    expect(screen.queryByText(/Tweet 1\/3/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Tümünü Seç" }));
    fireEvent.click(screen.getByTestId("studio-output-tab-x"));
    await waitFor(() => expect(screen.getByTestId("studio-output-x")).toBeInTheDocument());
    expect(screen.getAllByTestId(/^x-counter-/).length).toBeGreaterThanOrEqual(3);
  });
});

describe("İçerik Stüdyosu — 390px mobil akış", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    window.innerWidth = 390;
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
    window.innerWidth = 1024;
  });

  it("tek satır 3 adım switcher'ı yatay taşmadan adımlar arasında geçiş yapar", async () => {
    renderStudio("admin");
    await waitFor(() => expect(screen.getByTestId("content-studio-root")).toBeInTheDocument());

    const switcher = screen.getByTestId("studio-step-switcher");
    expect(switcher.children).toHaveLength(3);
    expect(switcher.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);

    const sourcesPanel = screen.getByTestId("studio-panel-sources");
    const outputsPanel = screen.getByTestId("studio-panel-outputs");
    expect(sourcesPanel.className).not.toContain("hidden");
    expect(outputsPanel.className).toContain("hidden");

    fireEvent.click(screen.getByTestId("studio-step-3"));
    expect(outputsPanel.className).not.toContain("hidden");
    expect(sourcesPanel.className).toContain("hidden");

    fireEvent.click(screen.getByTestId("studio-step-2"));
    expect(screen.getByTestId("studio-headline-input")).toBeInTheDocument();
    expect(screen.getByTestId("studio-summary-input")).toBeInTheDocument();
  });
});