// src/test/digest-dun-bugun-yarin.test.ts
// Regression tests for "Dün · Bugün · Yarın" citizen-first digest transformation.
// Verifies: clean headers/subtitles, Dün/Bugün/Yarı̇n structure, event-driven protocol
// news only, verified source links, zero telemetry jargon.
import { describe, it, expect } from "vitest";
import {
  buildDailyDigestHtml,
  buildDunMuğlaItems,
  buildBugunSokagaCikamadanItems,
  buildYarinVeYaklasanlarItems,
  renderSourceLink,
} from "../../api/_lib/telegramDigestFormatter.mjs";
import { buildNewsletterEmailContent } from "../../api/_lib/newsletterMailer.mjs";

const NOW = new Date("2026-12-04T06:00:00Z"); // 2026-12-04 Cuma, Europe/Istanbul

const freshAlerts = [
  {
    title: "Bodrum kıyılarında kuvvetli fırtına uyarısı",
    description: "Meteoroloji akşam saatlerinde kuvvetli rüzgar ve fırtına bekliyor, deniz seferleri etkilenebilir.",
    severity: "high",
    district_name: "Bodrum",
    source: "MGM",
    metadata: { source_url: "https://mgm.gov.tr/borum-firtina", source_name: "MGM" },
    published_at: "2026-12-04T05:00:00Z",
  },
  {
    title: "Marmaris İçmeler kavşağında asfalt yenileme",
    description: "Kavşakta tek akışlı trafik uygulanıyor, çalışmalar gün boyu sürecek.",
    severity: "medium",
    district_name: "Marmaris",
    source: "KGM",
    metadata: { source_url: "https://kgm.gov.tr/icsemiler-asfalt", source_name: "KGM" },
    published_at: "2026-12-03T10:00:00Z",
  },
];

const freshMonitorData = [
  {
    source: "news-scrape",
    district_name: "Datça",
    content: "Datça'ya özgü tatbikat çalışması yürütülüyor, sivil savunma ekipleri alana giriyor.",
    category: "guvenlik",
    sentiment: "neutral",
    created_at: "2026-12-03T08:00:00Z",
  },
  {
    source: "executive-report",
    district_name: "Menteşe",
    content: "Menteşe Belediyesi yeni vahit ataması duyurdu.",
    category: "protokol",
    sentiment: "neutral",
    created_at: "2026-12-04T04:00:00Z",
  },
];

const protocolMembersNoChange = [];
const protocolMembersWithSeniorChange = [
  {
    isim: "Ahmet Yılmaz",
    unvan: "Muğla Valisi",
    updated_at: "2026-12-04T05:00:00Z",
  },
];

describe("Digest header & subtitle cleanup", () => {
  it("Telegram header uses only 'MUĞLA MONİTÖR' (no 'YAŞAYAN ŞEHİR PLATFORMU')", () => {
    const html = buildDailyDigestHtml({
      now: NOW,
      monitorData: [],
      alerts: [],
      protocolMembers: [],
      aiSummaries: [],
    });
    expect(html).not.toContain("YAŞAYAN ŞEHİR PLATFORMU");
    expect(html).toContain("MUĞLA MONİTÖR");
  });

  it("Email header uses only 'MUĞLA MONİTÖR' (no 'YAŞAYAN ŞEHİR PLATFORMU')", () => {
    const result = buildNewsletterEmailContent({
      now: NOW,
      monitorData: [],
      alerts: [],
      protocolMembers: [],
      aiSummaries: [],
    });
    expect(result.html).not.toContain("YAŞAYAN ŞEHİR PLATFORMU");
    expect(result.html).toContain("MUĞLA MONİTÖR");
  });

  it("Telegram date subtitle renders only clean Turkish date (no 'Tüm Muğla (13 İlçe)')", () => {
    const html = buildDailyDigestHtml({
      now: NOW,
      monitorData: [],
      alerts: [],
      protocolMembers: [],
      aiSummaries: [],
    });
    expect(html).not.toContain("Tüm Muğla (13 İlçe)");
    // Should contain a clean Turkish date like "4 Aralık 2026 Cuma"
    expect(html).toMatch(/\d{1,2} [A-Za-zÇĞİÖŞÜıçğöşüş]+ 2026 [A-Za-zÇĞİÖŞÜıçğöşüş]+/);
  });

  it("Email date subtitle renders only clean Turkish date (no 'Tüm Muğla (13 İlçe)')", () => {
    const result = buildNewsletterEmailContent({
      now: NOW,
      monitorData: [],
      alerts: [],
      protocolMembers: [],
      aiSummaries: [],
    });
    expect(result.html).not.toContain("Tüm Muğla (13 İlçe)");
    expect(result.text).not.toContain("Tüm Muğla (13 İlçe)");
    expect(result.html).toMatch(/\d{1,2} [A-Za-zÇĞİÖŞÜıçğöşüş]+ 2026 [A-Za-zÇĞİÖŞÜıçğöşüş]+/);
  });
});

describe("Dün · Bugün · Yarın editorial structure", () => {
  it("Telegram renders 'Dün Muğla'da' section", () => {
    const html = buildDailyDigestHtml({
      now: NOW,
      monitorData: freshMonitorData,
      alerts: freshAlerts,
      protocolMembers: [],
      aiSummaries: [],
    });
    expect(html).toContain("Dün Muğla'da");
  });

  it("Telegram renders 'Bugün Sokağa Çıkmadan' section", () => {
    const html = buildDailyDigestHtml({
      now: NOW,
      monitorData: [],
      alerts: freshAlerts,
      protocolMembers: [],
      aiSummaries: [],
    });
    expect(html).toContain("Bugün Sokağa Çıkmadan");
  });

  it("Telegram omits 'Yarın ve Yaklaşanlar' when no future-dated items", () => {
    const html = buildDailyDigestHtml({
      now: NOW,
      monitorData: [],
      alerts: [],
      protocolMembers: [],
      aiSummaries: [],
    });
    expect(html).not.toContain("Yarın ve Yaklaşanlar");
  });

  it("Email renders 'Dün Muğla'da' section", () => {
    const result = buildNewsletterEmailContent({
      now: NOW,
      monitorData: freshMonitorData,
      alerts: freshAlerts,
      protocolMembers: [],
      aiSummaries: [],
    });
    expect(result.html).toContain("Dün Muğla'da");
    expect(result.text).toContain("DÜN MUĞLA'DA");
  });

  it("Email renders 'Bugün Sokağa Çıkmadan' section", () => {
    const result = buildNewsletterEmailContent({
      now: NOW,
      monitorData: [],
      alerts: freshAlerts,
      protocolMembers: [],
      aiSummaries: [],
    });
    expect(result.html).toContain("Bugün Sokağa Çıkmadan");
    expect(result.text).toContain("BÜĞÜN SOKAĞA ÇIKAMADAN");
  });

  it("Email omits 'Yarın ve Yaklaşanlar' when no future-dated items", () => {
    const result = buildNewsletterEmailContent({
      now: NOW,
      monitorData: [],
      alerts: [],
      protocolMembers: [],
      aiSummaries: [],
    });
    expect(result.html).not.toContain("Yarın ve Yaklaşanlar");
    expect(result.text).not.toContain("YARIN VE YAKLASANLAR");
  });

  it("Does not render old '1. ÖNE ÇIKAN GELİŞMELER / 2. İLÇE BAZINDA DURUM' labels", () => {
    const html = buildDailyDigestHtml({
      now: NOW,
      monitorData: [],
      alerts: [],
      protocolMembers: [],
      aiSummaries: [],
    });
    expect(html).not.toContain("ÖNE ÇIKAN GELİŞMELER");
    expect(html).not.toContain("İLÇE BAZINDA DURUM");
    const result = buildNewsletterEmailContent({
      now: NOW,
      monitorData: [],
      alerts: [],
      protocolMembers: [],
      aiSummaries: [],
    });
    expect(result.html).not.toContain("ÖNE ÇIKAN GELİŞMELER");
    expect(result.text).not.toContain("ÖNE ÇIKAN ŞEHİR GELİŞMELERİ");
  });
});

describe("Event-driven protocol news (no static roster)", () => {
  it("Omits static 'Muğla Protokol İzleme' roster when no senior change", () => {
    const html = buildDailyDigestHtml({
      now: NOW,
      monitorData: [],
      alerts: [],
      protocolMembers: protocolMembersNoChange,
      aiSummaries: [],
    });
    expect(html).not.toContain("Muğla Protokol İzleme");
    expect(html).not.toContain("Protokol İzleme");
    const result = buildNewsletterEmailContent({
      now: NOW,
      monitorData: [],
      alerts: [],
      protocolMembers: protocolMembersNoChange,
      aiSummaries: [],
    });
    expect(result.html).not.toContain("Muğla Protokol İzleme");
    expect(result.text).not.toContain("MUĞLA PROTOKOL İZLEME");
  });

  it("Renders senior protocol change as Turkish news item without 'Protocol change:'", () => {
    const protocolChanges = [
      { unvan: "Muğla Valisi", isim: "Ahmet Yılmaz", updated_at: "2026-12-04T05:00:00Z" },
    ];
    const html = buildDailyDigestHtml({
      now: NOW,
      monitorData: [],
      alerts: [],
      protocolMembers: protocolMembersWithSeniorChange,
      protocolChanges,
      aiSummaries: [],
    });
    // Should render as a citizen-relevant news item in Bugün Sokağa Çıkmadan
    expect(html).toContain("Bugün Sokağa Çıkmadan");
    expect(html).toContain("Muğla Valisi");
    expect(html).toContain("Ahmet Yılmaz");
    // Must NOT contain "Protocol change:" pattern
    expect(html).not.toMatch(/Protocol change:/i);
    expect(html).not.toMatch(/protokol değişikliği/i);
  });
});

describe("Verified source links", () => {
  it("Renders http:/https: source links at end of bullets", () => {
    const html = buildDailyDigestHtml({
      now: NOW,
      monitorData: [],
      alerts: freshAlerts,
      protocolMembers: [],
      aiSummaries: [],
    });
    // Should contain clickable Kaynak ↗ links with valid http/https URLs
    expect(html).toContain("Kaynak ↗");
    expect(html).toMatch(/https:\/\/mgm\.gov\.tr\/borum-firtina/);
    expect(html).toMatch(/https:\/\/kgm\.gov\.tr\/icsemiler-asfalt/);
  });

  it("renderSourceLink returns empty string for invalid URLs", () => {
    expect(renderSourceLink("")).toBe("");
    expect(renderSourceLink("ftp://invalid.com")).toBe("");
    expect(renderSourceLink("javascript:alert(1)")).toBe("");
    expect(renderSourceLink(null as unknown as string)).toBe("");
  });

  it("renderSourceLink returns valid anchor tag for https URLs", () => {
    const link = renderSourceLink("https://example.com/news");
    expect(link).toContain('href="https://example.com/news"');
    expect(link).toContain("Kaynak ↗");
  });
});

describe("Zero telemetry jargon", () => {
  it("No sentiment scores in Telegram digest", () => {
    const html = buildDailyDigestHtml({
      now: NOW,
      monitorData: [
        { ...freshMonitorData[0], sentiment: "positive" },
      ],
      alerts: [],
      protocolMembers: [],
      aiSummaries: [],
    });
    expect(html).not.toMatch(/sentiment/i);
    expect(html).not.toMatch(/duygu/i);
    expect(html).not.toMatch(/nötr|olumlu|olumsuz/);
    expect(html).not.toMatch(/-?\d+\.\d+.*duygu/i);
  });

  it("No post counts / spike ratios in Telegram digest", () => {
    const html = buildDailyDigestHtml({
      now: NOW,
      monitorData: [],
      alerts: [],
      protocolMembers: [],
      aiSummaries: [],
    });
    expect(html).not.toMatch(/gönderi/i);
    expect(html).not.toMatch(/spike/i);
    expect(html).not.toMatch(/sıçrama/i);
    expect(html).not.toMatch(/\d+\s+(?:yerel gündem|çevre|ulaşım|protokol)/i);
  });

  it("No raw 'general' category mentions in Telegram digest", () => {
    const html = buildDailyDigestHtml({
      now: NOW,
      monitorData: [
        { source: "test", district_name: "Muğla", content: "test content", category: "genel", sentiment: "neutral", created_at: "2026-12-04T06:00:00Z" },
      ],
      alerts: [],
      protocolMembers: [],
      aiSummaries: [],
    });
    expect(html).not.toMatch(/\bgenel\b/i);
  });

  it("No sentiment scores in Email digest", () => {
    const result = buildNewsletterEmailContent({
      now: NOW,
      monitorData: [
        { ...freshMonitorData[0], sentiment: "negative" },
      ],
      alerts: [],
      protocolMembers: [],
      aiSummaries: [],
    });
    expect(result.html).not.toMatch(/sentiment/i);
    expect(result.text).not.toMatch(/sentiment/i);
    expect(result.html).not.toMatch(/spike/i);
    expect(result.text).not.toMatch(/spike/i);
    expect(result.html).not.toMatch(/gönderi/i);
    expect(result.text).not.toMatch(/gönderi/i);
  });
});

describe("buildDunMuğlaItems helper", () => {
  it("Returns max 3 items", () => {
    const manyItems = Array.from({ length: 5 }, (_, i) => ({
      source: "news-scrape",
      district_name: "Bodrum",
      content: `Gelişme ${i + 1}`,
      category: "cevre",
      sentiment: "neutral",
      created_at: NOW.toISOString(),
    }));
    const items = buildDunMuğlaItems(manyItems, [], NOW);
    expect(items.length).toBeLessThanOrEqual(3);
  });

  it("Preserves 'tatbikat' qualifier", () => {
    const items = buildDunMuğlaItems(freshMonitorData, [], NOW);
    const tatbikatItem = items.find((i) => i.text.includes("tatbikat"));
    expect(tatbikatItem).toBeDefined();
    expect(tatbikatItem!.text).toContain("tatbikat");
  });

  it("Excludes critical/high alerts from Dün (they belong in Bugün)", () => {
    const items = buildDunMuğlaItems([], freshAlerts, NOW);
    // freshAlerts has a high severity alert - should NOT appear in Dün
    const firtinaItem = items.find((i) => i.text.includes("fırtına"));
    expect(firtinaItem).toBeUndefined();
  });
});

describe("buildBugunSokagaCikamadanItems helper", () => {
  it("Includes critical/high alerts", () => {
    const items = buildBugunSokagaCikamadanItems(freshAlerts, [], NOW);
    const firtinaItem = items.find((i) => i.text.includes("fırtına"));
    expect(firtinaItem).toBeDefined();
  });

  it("Excludes medium severity alerts", () => {
    const items = buildBugunSokagaCikamadanItems(freshAlerts, [], NOW);
    const asfaltItem = items.find((i) => i.text.includes("asfalt"));
    expect(asfaltItem).toBeUndefined();
  });
});

describe("buildYarinVeYaklasanlarItems helper", () => {
  it("Returns empty array when no future-dated items", () => {
    const items = buildYarinVeYaklasanlarItems([], [], NOW);
    expect(items).toEqual([]);
  });

  it("Includes items dated for tomorrow", () => {
    const tomorrow = new Date(NOW);
    tomorrow.setDate(tomorrow.getDate() + 1);
    tomorrow.setHours(10, 0, 0, 0);
    const futureAlerts = [
      {
        ...freshAlerts[0],
        published_at: tomorrow.toISOString(),
      },
    ];
    const items = buildYarinVeYaklasanlarItems(futureAlerts, [], NOW);
    expect(items.length).toBeGreaterThan(0);
  });
});
