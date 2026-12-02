import { describe, it, expect, vi } from "vitest";
import {
  normalizeAgentFindings,
  extractSignalsFromSocialPosts,
  fetchOpenSourceRssFallback,
  buildAgentTelegramDigestHtml,
  DISTRICT_GROUPS,
} from "../../scripts/run-autonomous-agent.mjs";
import {
  buildDailyDigestHtml,
  sanitizeTelemetryText,
  formatAlertsForTelegram,
  isSuppressedInternalAlert,
  getFreshnessCutoffIso,
} from "../../api/_lib/telegramDigestFormatter.mjs";
import { buildNewsletterEmailContent } from "../../api/_lib/newsletterMailer.mjs";

const NOW = new Date("2026-12-01T06:00:00Z"); // tazelik eşiği: 2026-11-29T06:00:00Z
const GROUP = DISTRICT_GROUPS[0];

describe("Gazeteci düzeyi günlük bülten — 48 saat tazeliği (pubDate vs created_at)", () => {
  it("RSS öğesinin GERÇEK pubDate'i 48 saatten eskiyse kayıt asla verilmez", async () => {
    const xml = `<?xml version="1.0"?><rss><channel>
      <item>
        <title>Yaz yangını: orman yangını kontrol altına alındı</title>
        <link>https://example.com/old-wildfire</link>
        <source>Yerel Basın</source>
        <pubDate>Sun, 15 Jul 2026 10:00:00 GMT</pubDate>
      </item>
      <item>
        <title>Güncel fırtına uyarısı: Marmaris kıyıları</title>
        <link>https://example.com/fresh-storm</link>
        <source>Yerel Basın</source>
        <pubDate>Tue, 01 Dec 2026 05:00:00 GMT</pubDate>
      </item>
    </channel></rss>`;

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      text: async () => xml,
    });

    const items = await fetchOpenSourceRssFallback(GROUP, fetchMock, NOW);
    expect(items).toHaveLength(1);
    expect(items[0].content).toContain("Güncel fırtına");
    expect(items.map((i) => i.content).join(" ")).not.toMatch(/Yaz yangını/i);
    expect(items[0].published_at).toBe("2026-12-01T05:00:00.000Z");
  });

  it("normalizeAgentFindings eski pubDate/published_at taşıyan haber ve uyarıları created_at'e bakmadan eler", () => {
    const findings = normalizeAgentFindings(
      {
        posts: [
          {
            title: "Aylar önceki yaz yangını arşiv haberi",
            summary: "Temmuz ayında kontrol altına alınmıştı.",
            district: "Marmaris",
            category: "genel",
            source_url: "https://example.com/old",
            pubDate: "2026-07-15T10:00:00Z",
          },
          {
            title: "Güncel fırtına uyarısı",
            summary: "Bugün kıyı ilçelerinde etkili olacak.",
            district: "Datça",
            category: "genel",
            source_url: "https://example.com/new",
            published_at: "2026-12-01T05:00:00Z",
          },
        ],
        alerts: [
          {
            title: "Arşiv: eski orman yangını uyarısı",
            body: "Aylar öncesine ait olay.",
            district: "Marmaris",
            severity: "high",
            source_url: "https://example.com/alert-old",
            published_date: "2026-07-15T10:00:00Z",
          },
          {
            title: "Güncel yol kapanması",
            body: "Datça yolunda canlı gelişme.",
            district: "Datça",
            severity: "high",
            source_url: "https://example.com/alert-new",
            published_at: "2026-12-01T05:30:00Z",
          },
        ],
      },
      GROUP,
      [],
      { now: NOW }
    );

    expect(findings.posts).toHaveLength(1);
    expect(findings.posts[0].title).toBe("Güncel fırtına uyarısı");
    expect(findings.posts[0].publishedAt).toBe("2026-12-01T05:00:00.000Z");

    expect(findings.alerts).toHaveLength(1);
    expect(findings.alerts[0].title).toBe("Güncel yol kapanması");
    expect(findings.alerts[0].publishedAt).toBe("2026-12-01T05:30:00.000Z");
  });

  it("extractSignalsFromSocialPosts gerçek published_at'i 48 saatten eski gönderileri sayıma almaz", () => {
    const signals = extractSignalsFromSocialPosts(
      [
        {
          content: "Muğla Marmaris sahilinde eski yaz yangını kalıntıları temizlendi",
          sentiment: "negative",
          region: "Marmaris",
          published_at: "2026-07-15T10:00:00Z",
        },
        {
          content: "Muğla Datça'da güncel fırtına nedeniyle tekne seferleri iptal edildi",
          sentiment: "negative",
          region: "Datça",
          published_at: "2026-12-01T05:00:00Z",
        },
      ],
      NOW
    );

    expect(signals.totalPostsAnalyzed).toBe(1);
    // Eski (Marmaris) gönderi hiçbir ilçe/kategori sayımına girmedi; yalnızca taze (Datça) girdi.
    expect(signals.districtCounts.marmaris.total).toBe(0);
    expect(signals.districtCounts.datca.total).toBe(1);
    const joined = JSON.stringify(signals);
    expect(joined).not.toMatch(/eski yaz yangını/i);
    expect(signals.negativeCount).toBe(1);
  });

  it("Tazelik eşiği 48 saat olarak sabittir", () => {
    expect(getFreshnessCutoffIso(NOW)).toBe("2026-11-29T06:00:00.000Z");
  });
});

describe("Gazeteci düzeyi günlük bülten — spike-scanner telemetrisi bastırılır", () => {
  it("'Ani yoğunluk sıçraması' / 'Şehir Nabzı' başlıklı dahili uyarılar tespit edilir", () => {
    expect(
      isSuppressedInternalAlert({ title: "Ani yoğunluk sıçraması", source: "spike-scan" })
    ).toBe(true);
    expect(
      isSuppressedInternalAlert({
        title: "Şehir Nabzı",
        description: "Son 1 saatte 42 gönderi (baseline ~0.3/sa, ×4.0 artış)",
        source: "spike-scan",
      })
    ).toBe(true);
    expect(
      isSuppressedInternalAlert({ title: "Marmaris'te yol kapanması", source: "Yerel Basın" })
    ).toBe(false);
  });

  it("Ham spike-scanner uyarıları Telegram bültenine ve uyarı listesine asla girmez", () => {
    const alerts = [
      {
        title: "Ani yoğunluk sıçraması",
        description: "Son 1 saatte 88 gönderi (baseline ~0.3/sa, ×4.0 artış)",
        source: "spike-scan",
        severity: "high",
        district: "Menteşe",
        created_at: "2026-12-01T05:00:00Z",
      },
      {
        title: "Marmaris'te fırtına nedeniyle feribot seferi iptal edildi",
        source: "Yerel Basın",
        severity: "high",
        district: "Marmaris",
        created_at: "2026-12-01T04:00:00Z",
      },
    ];

    const html = buildDailyDigestHtml({
      dateHeader: "1 Aralık 2026 Salı",
      now: NOW,
      aiSummaries: [],
      alerts,
      monitorData: [],
      protocolMembers: [],
    });
    expect(html).not.toMatch(/Ani yoğunluk sıçraması/i);
    expect(html).not.toMatch(/baseline/i);
    expect(html).toContain("feribot seferi iptal edildi");

    const lines = formatAlertsForTelegram(alerts).join(" ");
    expect(lines).not.toMatch(/Ani yoğunluk sıçraması/i);
    expect(lines).toContain("feribot seferi iptal edildi");
  });
});

describe("Gazeteci düzeyi günlük bülten — ham metrik ve sayım dökümü yasak", () => {
  it("Duygu ortalaması ve boş sektör sayımı satırları metinden tamamen ayıklanır", () => {
    const dirty =
      "Şehir Nabzı: 440 protokol kaydı doğrulandı, -0.08 ortalama duygu; " +
      "215 yerel gündem başlığı incelendi, 7 çevre gündemi, 12 ulaşım gelişmesi, " +
      "Olumlu 5 / Olumsuz 2 / Nötr 9.";
    const clean = sanitizeTelemetryText(dirty);

    expect(clean).not.toMatch(/ortalama duygu/i);
    expect(clean).not.toMatch(/yerel gündem başlığı incelendi/i);
    expect(clean).not.toMatch(/çevre gündemi/i);
    expect(clean).not.toMatch(/ulaşım gelişmesi/i);
    expect(clean).not.toMatch(/protokol kaydı/i);
    expect(clean).not.toMatch(/olumlu\s+5\s*\/\s*olumsuz/i);
  });

  it("Öne Çıkan Şehir Gelişmeleri bölümü sayım yerine somut doğrulanmış bilgi gösterir", () => {
    const html = buildDailyDigestHtml({
      dateHeader: "1 Aralık 2026 Salı",
      now: NOW,
      aiSummaries: [],
      alerts: [],
      monitorData: [
        {
          category: "ekonomi",
          district_name: "Menteşe",
          created_at: "2026-12-01T05:00:00Z",
          content: JSON.stringify({
            tabKey: "ekonomi",
            summary: "Toplam yerel yönetim bütçesi 44.8 Milyar ₺ (2026); 0 güncel ekonomi sinyali işlendi.",
            metrics: {
              combinedTotalBillionTry: 44.8,
              budgetYear: 2026,
              socialMentions: 0,
              economyUpdates: {
                items: [
                  { title: "Muğla Büyükşehir yeni toplu taşıma ihalesi sonuçlandı", amountLabel: "1.8 Milyar ₺" },
                ],
              },
            },
          }),
        },
        {
          category: "turizm",
          district_name: "Bodrum",
          created_at: "2026-12-01T05:00:00Z",
          content: JSON.stringify({
            tabKey: "turizm",
            summary: "2026/2027 turizm verileri ve 0 turizm sinyali senkronize edildi.",
            metrics: { hotelOccupancyPct: null, headlinesCount: 0, socialMentions: 0 },
          }),
        },
      ],
      protocolMembers: [],
    });

    expect(html).toContain("🏙️ Öne Çıkan Şehir Gelişmeleri");
    // Statik, her gün tekrarlayan bütçe satırı artık bültene girmez (yalnızca yeni gelişmeler)
    expect(html).not.toContain("Yerel yönetim bütçesi 44.8 Milyar ₺ (2026)");
    // Bu turda doğrulanan somut gelişme gösterilir
    expect(html).toContain("Muğla Büyükşehir yeni toplu taşıma ihalesi sonuçlandı");
    // Gerçek doğrulanmış bilgi yoksa kategori tamamen çıkarılır (boş sayım satırı yok)
    expect(html).not.toMatch(/turizm sinyali/i);
    expect(html).not.toMatch(/0 güncel/i);
    expect(html).not.toMatch(/senkronize edildi/i);
  });

  it("E-posta bülteni de editoryal başlık kullanır ve ham Markdown/sayım taşımaz", () => {
    const { html, text } = buildNewsletterEmailContent({
      dateHeader: "1 Aralık 2026 Salı",
      now: NOW,
      alerts: [],
      aiSummaries: [],
      protocolMembers: [],
      monitorData: [
        {
          category: "cevre",
          district_name: "Bodrum",
          created_at: "2026-12-01T05:00:00Z",
          content: JSON.stringify({
            tabKey: "cevre",
            summary: "8 resmi Muğla barajı izleniyor; 3 barajda güncel ölçüm doğrulandı.",
            metrics: { damCount: 8, verifiedDamCount: 3, avgOccupancyPct: 54.2, socialMentions: 2 },
          }),
        },
      ],
    });

    expect(html).toContain("Öne Çıkan Şehir Gelişmeleri");
    expect(text).toContain("ÖNE ÇIKAN ŞEHİR GELİŞMELERİ");
    expect(html).toContain("Baraj doluluğu ort. %54.2 (3/8 baraj)");
    // Karanlık/zümrüt tasarım ve CTA korunur
    expect(html).toContain("#10b981");
    expect(html).toContain("https://muglamonitor.vercel.app");
  });
});

describe("Gazeteci düzeyi günlük bülten — temiz editoryal görünüm", () => {
  it("Ajan bülteni dahili telemetri olmadan yalnızca vatandaş diliyle render edilir", () => {
    const html = buildAgentTelegramDigestHtml({
      now: NOW,
      aiSummaries: [],
      alerts: [
        {
          title: "Ani yoğunluk sıçraması",
          description: "Son 1 saatte 88 gönderi (baseline ~0.3/sa, ×4.0 artış)",
          source: "spike-scan",
          severity: "high",
          district: "Menteşe",
          created_at: "2026-12-01T05:00:00Z",
        },
      ],
      protocolMembers: [],
    });

    expect(html).not.toMatch(/Ani yoğunluk sıçraması/i);
    expect(html).not.toMatch(/baseline|spike[ _-]?scan|Şehir Nabzı/i);
    expect(html).not.toMatch(/yerel gündem başlığı incelendi/i);
    expect(html).not.toMatch(/ortalama duygu/i);
  });
});
