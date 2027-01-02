import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { I18nProvider } from "@/hooks/useTranslation";
import { ProtocolStatsPanel, aggregateRollupRows } from "@/components/social/ProtocolStatsPanel";

const hoisted = vi.hoisted(() => ({
  rollups: [
    {
      day: "2027-01-02",
      entity_kind: "institution",
      entity_key: "inst:mugla-buyuksehir-belediyesi",
      display_name: "Muğla Büyükşehir Belediyesi",
      title_or_category: "Büyükşehir Belediyesi",
      district: "Muğla Geneli",
      platform: "news",
      mention_count: 14,
      unique_story_count: 9,
      positive_count: 4,
      neutral_count: 8,
      negative_count: 2,
    },
    {
      day: "2027-01-02",
      entity_kind: "person",
      entity_key: "person:seddar-yavuz",
      display_name: "Seddar YAVUZ",
      title_or_category: "VALİ",
      district: "Muğla Geneli",
      platform: "news",
      mention_count: 5,
      unique_story_count: 4,
      positive_count: 2,
      neutral_count: 3,
      negative_count: 0,
    },
  ],
  evidence: [
    {
      id: "ev-1",
      entity_kind: "institution",
      entity_key: "inst:mugla-buyuksehir-belediyesi",
      post_id: "post-1",
      day: "2027-01-02",
      platform: "news",
      title_snippet: "Muğla Büyükşehir Belediyesi yeni otobüs hatlarını duyurdu.",
      source_url: "https://example.com/mbb-haber",
      source_name: "Muğla Gazetesi",
      sentiment: "positive",
      district: "Menteşe",
      published_at: "2027-01-02T09:00:00Z",
    },
  ],
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: vi.fn((table: string) => {
      const chain: Record<string, unknown> = {
        select: vi.fn(() => chain),
        eq: vi.fn(() => chain),
        gte: vi.fn(() => chain),
        order: vi.fn(() => chain),
        limit: vi.fn(() => chain),
        maybeSingle: vi.fn(async () => ({ data: { day: "2026-06-01" }, error: null })),
        then: (resolve: (v: { data: unknown[]; error: null }) => void) =>
          resolve({
            data: table === "protocol_mention_evidence" ? hoisted.evidence : hoisted.rollups,
            error: null,
          }),
      };
      return chain;
    }),
  },
}));

describe("ProtocolStatsPanel — PR 3 period tabs & click-to-source-news drawer", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("aggregateRollupRows sums mentions and unique stories across platforms", () => {
    const res = aggregateRollupRows([
      hoisted.rollups[0] as any,
      { ...(hoisted.rollups[0] as any), platform: "bluesky", mention_count: 3, unique_story_count: 2 },
    ]);
    expect(res).toHaveLength(1);
    expect(res[0].mentionCount).toBe(17);
    expect(res[0].uniqueStoryCount).toBe(11);
  });

  it("renders period buttons, lists Muğla Büyükşehir Belediyesi, and opens clickable source news on click", async () => {
    render(
      <I18nProvider>
        <ProtocolStatsPanel />
      </I18nProvider>
    );

    expect(await screen.findByText("Muğla Büyükşehir Belediyesi")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Günlük \(24s\)/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Yıllık \(12 Ay\)/i })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Muğla Büyükşehir Belediyesi/i }));

    expect(
      await screen.findByText(/Muğla Büyükşehir Belediyesi yeni otobüs hatlarını duyurdu/i)
    ).toBeTruthy();
    const sourceLink = screen.getByRole("link", { name: /Kaynak habere git/i });
    expect(sourceLink.getAttribute("href")).toBe("https://example.com/mbb-haber");
  });
});
