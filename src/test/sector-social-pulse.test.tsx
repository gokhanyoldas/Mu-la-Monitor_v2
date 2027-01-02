import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { I18nProvider } from "@/hooks/useTranslation";
import {
  matchSectorSocialPosts,
  SectorSocialPulseCard,
} from "@/components/dashboard/sections/SectorSocialPulseCard";
import type { MonitorSocialItem } from "@/store/useMonitorStore";

const mockItems: MonitorSocialItem[] = [
  {
    id: "1",
    platform: "news",
    content: "Menteşe'de MUTTAŞ otobüs sefer saatleri güncellendi.",
    sentiment: "neutral",
    districtSlug: "mentese",
    districtName: "Menteşe",
    author: "Muğla Gazetesi",
    url: "https://example.com/ulasim",
    publishedAt: "2027-01-02T08:00:00Z",
  },
  {
    id: "2",
    platform: "news",
    content: "Bodrum'da Mumcular Barajı su seviyesi yükseldi, MUSKİ açıklama yaptı.",
    sentiment: "positive",
    districtSlug: "bodrum",
    districtName: "Bodrum",
    author: "Bodrum Haber",
    url: "https://example.com/cevre",
    publishedAt: "2027-01-02T08:10:00Z",
  },
  {
    id: "3",
    platform: "bluesky",
    content: "#TimeWillTell #Deprem #Tsunami #Earthquake #Muğla #Alert",
    sentiment: "neutral",
    districtSlug: "mentese",
    districtName: "Menteşe",
    author: "spammer",
    url: "https://example.com/spam",
    publishedAt: "2027-01-02T08:15:00Z",
  },
  {
    id: "4",
    platform: "news",
    content: "Datça'da ADM Elektrik planlı kesinti duyurusu yayımladı.",
    sentiment: "negative",
    districtSlug: "datca",
    districtName: "Datça",
    author: "Datça Yerel",
    url: "https://example.com/enerji",
    publishedAt: "2027-01-02T08:20:00Z",
  },
];

const mockState = { activeDistrict: null as string | null };

vi.mock("@/store/useMonitorStore", async () => {
  const actual = await vi.importActual<typeof import("@/store/useMonitorStore")>(
    "@/store/useMonitorStore"
  );
  return {
    ...actual,
    useMonitorStore: (selector: (s: unknown) => unknown) =>
      selector({
        socialFeed: {
          items: mockItems,
          totalMentions: mockItems.length,
          positiveRatio: 25,
          negativeRatio: 25,
          lastUpdatedAt: "2027-01-02T08:30:00Z",
        },
        activeDistrict: mockState.activeDistrict,
      }),
  };
});

describe("SectorSocialPulseCard — cross-tab live social signals", () => {
  it("matches sector posts cleanly, excludes hashtag spam, and respects activeDistrict", () => {
    const transport = matchSectorSocialPosts(mockItems, "ulasim");
    expect(transport).toHaveLength(1);
    expect(transport[0].districtName).toBe("Menteşe");

    const security = matchSectorSocialPosts(mockItems, "guvenlik");
    expect(security).toHaveLength(0); // #TimeWillTell #Deprem spam rejected

    const energyDatca = matchSectorSocialPosts(mockItems, "enerji", "datca");
    expect(energyDatca).toHaveLength(1);
    expect(energyDatca[0].districtName).toBe("Datça");

    const energyBodrum = matchSectorSocialPosts(mockItems, "enerji", "bodrum");
    expect(energyBodrum).toHaveLength(0);

    const quakes = matchSectorSocialPosts(
      [
        {
          id: "q1",
          platform: "bluesky",
          content: "🔔#Earthquake (#deprem) M1.2 strikes 28 km NE of Ortaca (Türkiye)",
          sentiment: "neutral",
          districtSlug: "ortaca",
          districtName: "Ortaca",
          publishedAt: "2027-01-02T09:00:00Z",
        },
        {
          id: "q2",
          platform: "news",
          content: "Ortaca açıklarında M 3.4 büyüklüğünde deprem kaydedildi.",
          sentiment: "negative",
          districtSlug: "ortaca",
          districtName: "Ortaca",
          publishedAt: "2027-01-02T09:05:00Z",
        },
      ],
      "guvenlik"
    );
    expect(quakes).toHaveLength(1);
    expect(quakes[0].item.id).toBe("q2");
  });

  it("renders matched headlines and link to /social-intel, and honest empty label when none match", () => {
    mockState.activeDistrict = null;
    render(
      <MemoryRouter>
        <I18nProvider>
          <SectorSocialPulseCard sector="ulasim" />
          <SectorSocialPulseCard sector="turizm" />
        </I18nProvider>
      </MemoryRouter>
    );

    expect(screen.getByText(/MUTTAŞ otobüs sefer saatleri güncellendi/i)).toBeTruthy();
    expect(screen.getByText("1 KAYIT")).toBeTruthy();
    expect(screen.getByText("GÜNCEL KAYIT YOK")).toBeTruthy();
    const links = screen.getAllByRole("link", { name: /Sosyal Akışta Gör/i });
    expect(links[0].getAttribute("href")).toBe("/social-intel");
  });

  it("displays active district name in empty state and footer when filtered to Datça", () => {
    mockState.activeDistrict = "datca";
    render(
      <MemoryRouter>
        <I18nProvider>
          <SectorSocialPulseCard sector="ulasim" />
        </I18nProvider>
      </MemoryRouter>
    );

    expect(screen.getByText(/Datça için son yerel basın ve sosyal akışta ulaşım konusunda eşleşen güncel kayıt yok/i)).toBeTruthy();
    expect(screen.getByText(/Canlı Datça yerel basın & sosyal akışından/i)).toBeTruthy();
    mockState.activeDistrict = null;
  });
});
