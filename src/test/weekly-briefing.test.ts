import { describe, it, expect } from "vitest";
import { buildWeeklyCivicBriefingMarkdown } from "@/lib/weeklyBriefing";
import type { MonitorSocialItem } from "@/store/useMonitorStore";

const sampleItems: MonitorSocialItem[] = [
  {
    id: "1",
    platform: "news",
    content: "Menteşe'de MUTTAŞ otobüs sefer saatleri güncellendi.",
    sentiment: "neutral",
    districtSlug: "mentese",
    districtName: "Menteşe",
    author: "Muğla Gazetesi",
    publishedAt: "2027-01-02T08:00:00Z",
  },
  {
    id: "2",
    platform: "news",
    content: "Bodrum'da 7 saatlik elektrik kesintisi duyuruldu.",
    sentiment: "negative",
    districtSlug: "bodrum",
    districtName: "Bodrum",
    author: "Bodrum Haber",
    publishedAt: "2027-01-02T08:30:00Z",
  },
  {
    id: "3",
    platform: "bluesky",
    content: "🔔#Earthquake (#deprem) M1.2 strikes 28 km NE of Ortaca (Türkiye)",
    sentiment: "neutral",
    districtSlug: "ortaca",
    districtName: "Ortaca",
    publishedAt: "2027-01-02T09:00:00Z",
  },
  {
    id: "4",
    platform: "bluesky",
    content: "#TimeWillTell #Deprem #Tsunami #Earthquake #Muğla #Alert",
    sentiment: "neutral",
    districtSlug: "datca",
    districtName: "Datça",
    publishedAt: "2027-01-02T09:10:00Z",
  },
];

describe("Faz C — buildWeeklyCivicBriefingMarkdown", () => {
  it("generates a structured Markdown briefing with all 13 canonical districts and 6 sectors", () => {
    const md = buildWeeklyCivicBriefingMarkdown({
      items: sampleItems,
      positiveRatio: 18,
      negativeRatio: 22,
      lastUpdatedAt: "2027-01-02T09:15:00Z",
      executiveSummary: "Muğla genelinde ulaşım ve enerji gündemi öne çıktı.",
      generatedAt: new Date("2027-01-02T10:00:00Z"),
    });

    expect(md).toContain("# Muğla Monitör — Haftalık Açık Sivil Brifing");
    expect(md).toContain("Muğla Geneli (13 İlçe)");
    expect(md).toContain("| Ulaşım & Altyapı | 1 |");
    expect(md).toContain("| Enerji & Kesintiler | 1 |");
    expect(md).toContain("| Güvenlik & Afet | 0 |"); // M1.2 micro-quake & hashtag spam excluded
    expect(md).toContain("| Menteşe |");
    expect(md).toContain("| Datça |");
    expect(md).toContain("| Kavaklıdere |");
    expect(md).not.toContain("Muğla Merkez");
    expect(md).toContain("## 3. En Çok Konuşulan Kurum & Protokol Başlıkları");
    expect(md).toContain("| MUTTAŞ (Muğla Büyükşehir Ulaşım) | Kurum | 1 | 1 |");
    expect(md).toContain("## 4. Yönetici Özeti");
    expect(md).toContain("MUTTAŞ");
  });

  it("scopes the briefing to a single district when activeDistrictSlug is set", () => {
    const md = buildWeeklyCivicBriefingMarkdown({
      items: sampleItems,
      activeDistrictSlug: "bodrum",
      generatedAt: new Date("2027-01-02T10:00:00Z"),
    });

    expect(md).toContain("Bodrum İlçesi");
    expect(md).toContain("| Enerji & Kesintiler | 1 |");
    expect(md).toContain("| Ulaşım & Altyapı | 0 |");
    expect(md).toContain("Doğrulanmış zaman damgası yok");
  });
});
