import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { filterSocialAnalyses, type AnalysisItem } from "@/pages/SocialIntel";
import { MUGLA_DISTRICTS, OSINTCenter, detectCrisisLabels } from "@/components/social/OSINTCenter";

const hoisted = vi.hoisted(() => ({
  selectCols: [] as string[],
  eqCalls: [] as Array<{ col: string; val: string }>,
  posts: [
    {
      id: "p1",
      platform: "news",
      content: "Menteşe'de orman yangını kontrol altına alındı.",
      author: "Muğla Gazetesi",
      url: "https://example.com/1",
      published_at: "2027-01-02T08:00:00Z",
      district: "Menteşe",
      category: "fire_disaster",
      sentiment: "negative",
      lat: 37.215,
      lon: 28.363,
    },
    {
      id: "p2",
      platform: "bluesky",
      content: "#TimeWillTell #Deprem #Tsunami #Earthquake #Mugla #Alert",
      author: "spammer",
      url: "https://example.com/2",
      published_at: "2027-01-02T08:05:00Z",
      district: "Bodrum",
      category: "fire_disaster",
      sentiment: "neutral",
      lat: null,
      lon: null,
    },
  ],
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ isAuthenticated: false, canManageData: false }),
}));

vi.mock("@/lib/supabase-realtime-singleton", () => ({
  subscribeToRealtimeTable: vi.fn(() => () => {}),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: vi.fn(() => {
      const chain: Record<string, unknown> = {
        select: vi.fn((cols: string, opts?: { count?: string; head?: boolean }) => {
          hoisted.selectCols.push(cols);
          if (opts?.head) {
            return {
              eq: vi.fn(async () => ({ count: 1, error: null })),
              not: vi.fn(async () => ({ count: 1, error: null })),
            };
          }
          return chain;
        }),
        order: vi.fn(() => chain),
        limit: vi.fn(() => chain),
        eq: vi.fn((col: string, val: string) => {
          hoisted.eqCalls.push({ col, val });
          return Promise.resolve({
            data: hoisted.posts.filter((p) => p.district === val),
            error: null,
          });
        }),
        not: vi.fn(() => Promise.resolve({ data: hoisted.posts, error: null })),
        then: (resolve: (v: { data: typeof hoisted.posts; error: null }) => void) =>
          resolve({ data: hoisted.posts, error: null }),
      };
      return chain;
    }),
  },
}));

describe("SocialIntel hashtag spam filter & OSINTCenter Geo/Crisis monitors", () => {
  beforeEach(() => {
    hoisted.selectCols.length = 0;
    hoisted.eqCalls.length = 0;
  });

  it("filterSocialAnalyses excludes hashtag spam while keeping real Muğla posts", () => {
    const items: AnalysisItem[] = [
      {
        id: "1",
        platform: "bluesky",
        content: "#TimeWillTell #Deprem #Tsunami #Earthquake #Muğla",
        sentiment: "neutral",
        sentiment_score: 0,
        sentiment_confidence: null,
        entities: [],
        source_author: "bot",
        engagement_count: 0,
      },
      {
        id: "2",
        platform: "news",
        content: "Menteşe'de yeni ulaşım hattı hizmete girdi.",
        sentiment: "positive",
        sentiment_score: 0.6,
        sentiment_confidence: 0.8,
        entities: [],
        source_author: "yerel",
        engagement_count: 0,
      },
    ];

    const res = filterSocialAnalyses(
      items,
      { platform: "all", sentiment: "all", region: "", dateRange: "all", keyword: "" },
      null
    );
    expect(res).toHaveLength(1);
    expect(res[0].id).toBe("2");
  });

  it("MUGLA_DISTRICTS contains all 13 canonical districts including Ula, Kavaklıdere, Datça, Menteşe", () => {
    expect(MUGLA_DISTRICTS).toHaveLength(14); // Tümü + 13 ilçe
    expect(MUGLA_DISTRICTS).toEqual(
      expect.arrayContaining(["Tümü", "Menteşe", "Datça", "Ula", "Kavaklıdere", "Seydikemer"])
    );
    expect(MUGLA_DISTRICTS).not.toContain("Muğla Merkez");
  });

  it("GeoMonitor queries social_posts.district (not region) and filters out hashtag spam", async () => {
    render(<OSINTCenter />);
    fireEvent.click(screen.getByRole("button", { name: /Coğrafi İzleme/i }));

    expect(await screen.findByText(/Menteşe'de orman yangını kontrol altına alındı/i)).toBeTruthy();
    expect(screen.queryByText(/#TimeWillTell/i)).toBeNull();
    expect(hoisted.selectCols.some((c) => c.includes("district"))).toBe(true);
    expect(hoisted.selectCols.some((c) => c.includes("region"))).toBe(false);
  });

  it("ImageIntel (Kriz İstihbaratı) surfaces Muğla crisis posts and excludes hashtag spam", async () => {
    render(<OSINTCenter />);
    fireEvent.click(screen.getByRole("button", { name: /Kriz İstihbaratı/i }));

    expect(await screen.findByText(/Menteşe'de orman yangını kontrol altına alındı/i)).toBeTruthy();
    expect(screen.queryByText(/#TimeWillTell/i)).toBeNull();
  });

  it("detectCrisisLabels uses Turkish word boundaries (Köyceğiz Gölü / Ölüdeniz / kültürsel are not crisis)", () => {
    expect(detectCrisisLabels("Köyceğiz Gölü çevresinde kültürsel festival düzenlendi")).toEqual([]);
    expect(detectCrisisLabels("Fethiye Ölüdeniz sahilinde güneşli hava")).toEqual([]);
    expect(detectCrisisLabels("Selin ve Selçuk Datça konserine katıldı")).toEqual([]);
    expect(detectCrisisLabels("Marmaris'te orman yangını ve sel baskını sonrası yaralılar kurtarıldı")).toEqual(
      expect.arrayContaining(["🔥 Yangın", "🌊 Sel", "🩺 Yaralı"])
    );
    expect(detectCrisisLabels("Kazada 1 ölü, 2 yaralı olduğu bildirildi")).toEqual(
      expect.arrayContaining(["💥 Kaza", "☠️ Kayıp", "🩺 Yaralı"])
    );
  });

  it("filterSocialAnalyses excludes M < 3.0 micro-earthquakes while keeping M >= 3.0 in Muğla bbox", () => {
    const items: AnalysisItem[] = [
      {
        id: "micro",
        platform: "bluesky",
        content: "🔔#Earthquake (#deprem) M1.2 strikes 28 km NE of Ortaca (Türkiye)",
        sentiment: "neutral",
        sentiment_score: 0,
        sentiment_confidence: null,
        lat: 36.9,
        lon: 28.8,
        entities: [],
        source_author: "emsc",
        engagement_count: 0,
      },
      {
        id: "real-quake",
        platform: "news",
        content: "Ortaca açıklarında M 3.5 büyüklüğünde deprem kaydedildi.",
        sentiment: "negative",
        sentiment_score: -0.4,
        sentiment_confidence: 0.9,
        lat: 36.8,
        lon: 28.7,
        entities: [],
        source_author: "afad",
        engagement_count: 0,
      },
    ];

    const res = filterSocialAnalyses(
      items,
      { platform: "all", sentiment: "all", region: "", dateRange: "all", keyword: "" },
      null
    );
    expect(res).toHaveLength(1);
    expect(res[0].id).toBe("real-quake");
  });
});
