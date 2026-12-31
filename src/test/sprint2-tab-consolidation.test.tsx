import { describe, it, expect, beforeEach, vi } from "vitest";
import React from "react";
import { cleanup, render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";

import { DashboardHeader } from "@/components/dashboard/DashboardHeader";
import { InvestigationHub } from "@/components/investigation/InvestigationHub";
import Index from "@/pages/Index";
import { supabase } from "@/integrations/supabase/client";
import { UnifiedIntelligenceProvider } from "@/contexts/UnifiedIntelligenceContext";
import { I18nProvider } from "@/hooks/useTranslation";
import { AuthProvider } from "@/hooks/useAuth";
import { AccessibilityProvider } from "@/contexts/AccessibilityContext";
import { TooltipProvider } from "@/components/ui/tooltip";
import { parseTabFromParams } from "@/hooks/useMonitorUrlState";
import { useMonitorStore, type MonitorSocialItem } from "@/store/useMonitorStore";

// Polyfill ResizeObserver for Recharts ResponsiveContainer in jsdom
class ResizeObserverMock {
  observe() {}
  unobserve() {}
  disconnect() {}
}
if (typeof globalThis.ResizeObserver === "undefined") {
  (globalThis as unknown as { ResizeObserver: typeof ResizeObserverMock }).ResizeObserver =
    ResizeObserverMock;
}

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getSession: vi.fn().mockResolvedValue({ data: { session: null }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
    },
    from: () => {
      const chain: Record<string, any> = {};
      chain.select = () => chain;
      chain.eq = () => chain;
      chain.gte = () => chain;
      chain.limit = () => chain;
      chain.order = async () => ({ data: [], error: null });
      chain.upsert = async () => ({ data: null, error: null });
      chain.maybeSingle = async () => ({ data: null, error: null });
      return chain;
    },
    functions: {
      invoke: async () => ({ data: null, error: null }),
    },
  },
  isSupabaseClientConfigured: false,
}));

const renderWithProviders = (node: React.ReactNode, initialEntries: string[] = ["/"]) => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <MemoryRouter initialEntries={initialEntries}>
      <QueryClientProvider client={qc}>
        <TooltipProvider>
          <AccessibilityProvider>
            <I18nProvider>
              <AuthProvider>
                <UnifiedIntelligenceProvider>{node}</UnifiedIntelligenceProvider>
              </AuthProvider>
            </I18nProvider>
          </AccessibilityProvider>
        </TooltipProvider>
      </QueryClientProvider>
    </MemoryRouter>
  );
};

const storedPost: MonitorSocialItem = {
  id: "social-test-post-1",
  platform: "Mastodon",
  content: "Bilgilendirme için citizen@example.com veya +90 555 123 4567; @gokhanYoldas, T.C. 12345678901, IBAN TR120006200119000006672315",
  sentiment: "neutral",
  districtSlug: "bodrum",
  author: "Gökhan Yoldaş",
  publishedAt: "2026-12-30T10:00:00.000Z",
};

const trendPosts: MonitorSocialItem[] = [
  ["bodrum-road", "bodrum", "Bodrum", "Bodrum'da ulaşım planlaması için güncel bilgilendirme #BodrumYolu"],
  ["bodrum-harbor", "bodrum", "Bodrum", "Bodrum liman çevresindeki çalışma hakkında bilgilendirme #BodrumLiman"],
  ["bodrum-market", "bodrum", "Bodrum", "Bodrum'daki yerel pazar düzenlemesi hakkında bilgilendirme #BodrumPazar"],
  ["bodrum-coast", "bodrum", "Bodrum", "Bodrum sahil hattındaki bakım çalışması hakkında bilgilendirme #BodrumSahil"],
  ["marmaris-coast", "marmaris", "Marmaris", "Marmaris sahil hattındaki bakım çalışması hakkında bilgilendirme #MarmarisSahil"],
].map(([id, districtSlug, districtName, content], index) => ({
  id,
  platform: "Mastodon",
  content,
  sentiment: "neutral",
  districtSlug,
  districtName,
  publishedAt: `2026-12-30T0${index + 1}:00:00.000Z`,
}));

describe("Sprint 2 — Birleşik Sosyal ana sayfa ve sekme mimarisi", () => {
  beforeEach(() => {
    cleanup();
    window.localStorage.clear();
    document.documentElement.removeAttribute("data-view-mode");
    // Default: guest (no session) so internal panels stay hidden for public view.
    (supabase.auth.getSession as any).mockResolvedValue({ data: { session: null }, error: null });
    useMonitorStore.getState().setSocialFeed({ items: [], totalMentions: 0, lastUpdatedAt: null });
    useMonitorStore.getState().setActiveDistrict(null);
  });

  it("üst navigasyonda Sosyal'i gösterir; genel bakış adlı ayrı sekmeyi göstermez ve iç sekmeleri yalnızca yetkiliye açar", async () => {
    // Diyagram / Muğla Protokol are staff-only; render as admin so they appear.
    (supabase.auth.getSession as any).mockResolvedValueOnce({
      data: { session: { user: { id: "admin", app_metadata: { role: "admin" } }, access_token: "t" } },
      error: null,
    });

    renderWithProviders(<DashboardHeader activeTab="sosyal" />);

    expect(screen.getByRole("button", { name: "Sosyal" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Genel Bakış" })).toBeNull();
    expect(screen.queryByText(/\(Test\)/i)).toBeNull();
    expect(screen.queryByText(/Protokol ve Veri Ağı/i)).toBeNull();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Diyagram" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "Muğla Protokol" })).toBeTruthy();
    });

    fireEvent.click(screen.getByTestId("view-mode-toggle"));
    expect(screen.getByRole("button", { name: "Olay Doğrulama" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "İl Yöneticileri" })).toBeTruthy();
  });

  it("InvestigationHub doğrudan Canlı İlişki Ağı'nı gösterir", async () => {
    renderWithProviders(<InvestigationHub />);

    await waitFor(() => {
      expect(screen.getByTestId("live-civic-graph")).toBeTruthy();
    });
    expect(screen.queryByText(/Haber Doğrulama/i)).toBeNull();
    expect(screen.queryByText(/13 İlçe Bağlantı Haritası/i)).toBeNull();
    expect(screen.queryByText(/\(Test\)/i)).toBeNull();
  });

  it("Sosyal açılışında uyarı şeridi, filtre çipleri, en fazla üç gündem konusu ve ana akış alanı bulunur", async () => {
    renderWithProviders(<Index />);

    const mainSocial = await screen.findByTestId("social-main-content");
    expect(screen.getByTestId("social-warning-strip")).toBeTruthy();
    expect(screen.getByTestId("social-district-filters")).toBeTruthy();
    expect(screen.getByTestId("district-filter-all")).toBeTruthy();
    expect(await screen.findByTestId("social-agenda-topics")).toBeTruthy();
    expect(Number(screen.getByTestId("social-agenda-topics").getAttribute("data-topic-count"))).toBeLessThanOrEqual(3);
    expect(mainSocial.className).toContain("flex-col");
    expect(screen.queryByTestId("overview-metric-Nüfus")).toBeNull();
    expect(within(mainSocial).queryByText(/Ulaşım & Trafik Akışı/i)).toBeNull();
    expect(within(mainSocial).queryByText(/Ekonomi & İstihdam/i)).toBeNull();
    expect(within(mainSocial).queryByText(/^Turizm$/i)).toBeNull();
  });

  it("uzmanlık sekmeleri kendi panellerini ayrı ve iki sütunlu yerleşimde tutar", async () => {
    renderWithProviders(<Index />);

    fireEvent.click(screen.getByRole("button", { name: "Ekonomi" }));
    await waitFor(() => {
      expect(screen.queryByTestId("social-main-content")).toBeNull();
      expect(screen.getByText(/Ekonomi & İstihdam/i)).toBeTruthy();
    });
    expect(document.querySelector("main .grid.grid-cols-1.lg\\:grid-cols-2")).toBeTruthy();
  });

  it("sosyal ve eski genel URL'lerini Sosyal'e çözer; ag_grafigi yalnızca yetkili için açılır", async () => {
    expect(parseTabFromParams(new URLSearchParams("tab=sosyal")).tab).toBe("sosyal");
    expect(parseTabFromParams(new URLSearchParams("tab=genel")).tab).toBe("sosyal");
    expect(parseTabFromParams(new URLSearchParams()).tab).toBe("sosyal");

    const guestView = renderWithProviders(<Index />, ["/?tab=ag_grafigi"]);
    expect(await screen.findByTestId("social-main-content")).toBeTruthy();
    expect(screen.queryByTestId("live-civic-graph")).toBeNull();
    guestView.unmount();

    (supabase.auth.getSession as any).mockResolvedValueOnce({
      data: { session: { user: { id: "admin", app_metadata: { role: "admin" } }, access_token: "t" } },
      error: null,
    });
    renderWithProviders(<Index />, ["/?tab=ag_grafigi"]);
    await waitFor(() => {
      expect(screen.getByTestId("live-civic-graph")).toBeTruthy();
    });
  });

  it("Sosyal içerik görünüyor: store akışını ilçe filtresiyle gösterir ve kişisel bilgileri maskeler", async () => {
    useMonitorStore.getState().setSocialFeed({ items: [storedPost], totalMentions: 1 });
    renderWithProviders(<Index />);

    const card = await screen.findByTestId("social-post-card");
    expect(card.textContent).toContain("Bilgilendirme");
    expect(card.textContent).toContain("Bodrum");
    expect(card.textContent).not.toContain("citizen@example.com");
    expect(card.textContent).not.toContain("+90 555 123 4567");
    expect(card.textContent).not.toContain("@gokhanYoldas");
    expect(card.textContent).not.toContain("12345678901");
    expect(card.textContent).not.toContain("TR120006200119000006672315");
    expect(card.textContent).toContain("kişisel bilgi gizlendi");
    expect(card.textContent).toContain("kullanıcı adı gizlendi");
    expect(card.textContent).toContain("kimlik numarası gizlendi");
    expect(card.textContent).toContain("IBAN gizlendi");

    fireEvent.click(screen.getByTestId("district-filter-marmaris"));
    await waitFor(() => {
      expect(screen.queryByTestId("social-post-card")).toBeNull();
      expect(screen.getByTestId("social-feed-empty")).toBeTruthy();
    });
    fireEvent.click(screen.getByTestId("district-filter-all"));
    expect(await screen.findByTestId("social-post-card")).toBeTruthy();
  });

  it("Gündem en fazla üç store konusunu gösterir ve ilçe filtresi gündemle akışı birlikte daraltır", async () => {
    useMonitorStore.getState().setSocialFeed({ items: trendPosts, totalMentions: trendPosts.length });
    renderWithProviders(<Index />);

    const agenda = await screen.findByTestId("social-agenda-topics");
    await waitFor(() => {
      expect(within(agenda).getAllByTestId("social-agenda-topic-row")).toHaveLength(3);
      expect(agenda.getAttribute("data-topic-count")).toBe("3");
      expect(screen.getAllByTestId("social-post-card")).toHaveLength(5);
    });

    fireEvent.click(screen.getByTestId("district-filter-bodrum"));
    await waitFor(() => {
      expect(screen.getAllByTestId("social-post-card")).toHaveLength(4);
      expect(within(agenda).getByText("Canlı Sinyal: 4 gönderi")).toBeTruthy();
      expect(agenda.getAttribute("data-topic-count")).toBe("3");
    });

    fireEvent.click(screen.getByTestId("district-filter-marmaris"));
    await waitFor(() => {
      expect(screen.getAllByTestId("social-post-card")).toHaveLength(1);
      expect(within(agenda).getByText("Canlı Sinyal: 1 gönderi")).toBeTruthy();
      expect(within(agenda).getAllByTestId("social-agenda-topic-row")).toHaveLength(2);
      expect(within(agenda).getByText("#MarmarisSahil")).toBeTruthy();
      expect(within(agenda).queryByText("#BodrumYolu")).toBeNull();
    });
  });
});
