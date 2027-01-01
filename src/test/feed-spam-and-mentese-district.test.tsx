import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, cleanup } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { TooltipProvider } from "@/components/ui/tooltip";
import { I18nProvider } from "@/hooks/useTranslation";
import { UnifiedIntelligenceProvider } from "@/contexts/UnifiedIntelligenceContext";
import { useMonitorStore } from "@/store/useMonitorStore";
import { isHashtagSpam, SocialPostFeed } from "@/components/dashboard/sections/SocialPostFeed";

let mockSocialPosts: any[] = [];

vi.mock("@/queries/dashboardQueries", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/queries/dashboardQueries")>();
  return {
    ...actual,
    useSocialPostsQuery: () => ({ data: mockSocialPosts, isLoading: false }),
  };
});

import DistrictPage from "@/pages/DistrictPage";

function renderRoute(route: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 0 } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[route]}>
        <I18nProvider>
          <TooltipProvider>
            <UnifiedIntelligenceProvider>
              <Routes>
                <Route path="/ilce/:slug" element={<DistrictPage />} />
                <Route path="/" element={<SocialPostFeed />} />
              </Routes>
            </UnifiedIntelligenceProvider>
          </TooltipProvider>
        </I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe("PR 2 — Hashtag spam filtering & Menteşe district feed isolation", () => {
  beforeEach(() => {
    localStorage.clear();
    useMonitorStore.getState().resetStore();
    mockSocialPosts = [];
  });

  afterEach(() => {
    cleanup();
  });

  it("isHashtagSpam catches hashtag-stuffed spam while keeping legitimate local news", () => {
    expect(
      isHashtagSpam("#TimeWillTell #Deprem #Tsunami #Istanbul #Izmir #Marmaris #Turkey")
    ).toBe(true);
    expect(isHashtagSpam("#Bodrum #Muğla #Turizm #Haber")).toBe(true);
    expect(
      isHashtagSpam("Menteşe Kötekli mahallesinde yeni otobüs hattı hizmete açıldı #Menteşe")
    ).toBe(false);
  });

  it("SocialPostFeed hides hashtag-stuffed Bluesky spam from Highlights", async () => {
    useMonitorStore.getState().setSocialFeed({
      items: [
        {
          id: "spam-1",
          platform: "bluesky",
          content: "#TimeWillTell #Deprem #Tsunami #Istanbul #Antalya #Marmaris uyarı",
          sentiment: "neutral",
          districtName: "Marmaris",
          publishedAt: new Date().toISOString(),
        },
        {
          id: "real-1",
          platform: "local_rss",
          content: "Menteşe Belediyesi Kötekli yolunda asfalt yenileme çalışmasını tamamladı",
          sentiment: "positive",
          districtName: "Menteşe",
          publishedAt: new Date().toISOString(),
        },
      ],
    });

    renderRoute("/");

    await waitFor(() =>
      expect(screen.getByText(/Menteşe Belediyesi Kötekli yolunda/)).toBeInTheDocument()
    );
    expect(screen.queryByText(/TimeWillTell/)).toBeNull();
  });

  it("/ilce/mentese excludes unrelated Bodrum stories, deduplicates publisher variants, and hides ÖRNEK when live posts exist", async () => {
    const now = new Date().toISOString();
    mockSocialPosts = [
      {
        id: "bodrum-only",
        content: "Muğla'nın Bodrum ilçesinde marina bakım çalışması başladı",
        platform: "news",
        sentiment: "neutral",
        published_at: now,
      },
      {
        id: "mentese-1",
        content: "Menteşe Kötekli kavşağında trafik düzenlemesi yapıldı - Muğla Gazetesi",
        platform: "news",
        sentiment: "positive",
        published_at: now,
      },
      {
        id: "mentese-1-dup",
        content: "Menteşe Kötekli kavşağında trafik düzenlemesi yapıldı - Hürriyet",
        platform: "news",
        sentiment: "positive",
        published_at: now,
      },
      {
        id: "mentese-spam",
        content: "#Menteşe #Deprem #Tsunami #Istanbul #Ankara #Izmir alarm",
        platform: "bluesky",
        sentiment: "negative",
        published_at: now,
      },
    ];

    renderRoute("/ilce/mentese");

    await waitFor(() => expect(screen.getByText("1 POST")).toBeInTheDocument());
    expect(screen.getByText(/Menteşe Kötekli kavşağında trafik düzenlemesi/)).toBeInTheDocument();
    expect(screen.queryByText(/Bodrum ilçesinde marina bakım/)).toBeNull();
    expect(screen.queryByText(/Tsunami/)).toBeNull();
    expect(screen.queryByText("ÖRNEK")).toBeNull();
  });
});
