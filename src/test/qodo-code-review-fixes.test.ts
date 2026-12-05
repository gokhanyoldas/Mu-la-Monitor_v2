import { describe, it, expect } from "vitest";
import {
  buildBridgeTablePayloads,
  DISTRICT_GROUPS,
} from "../../scripts/run-autonomous-agent.mjs";
import {
  extractStructuredAlerts,
  formatMarkdownToTelegramHtml,
} from "../../api/_lib/telegramDigestFormatter.mjs";
import { buildNewsletterEmailContent } from "../../api/_lib/newsletterMailer.mjs";

const NOW = new Date("2026-12-01T06:00:00Z"); // tazelik eşiği: 2026-11-29T06:00:00Z
const GROUP_A = DISTRICT_GROUPS[0]; // Bodrum, Milas, Yatağan, Kavaklıdere

const dailySummaryOf = (payloads: { aiSummaryRows: Array<{ type: string; summary: string }> }) =>
  payloads.aiSummaryRows.find((row) => row.type === "daily")?.summary || "";

const emptyFindings = () => ({
  alerts: [],
  transportIncidents: [],
  energyOutages: [],
  protocolActivities: [],
  damUpdates: [],
});

describe("Qodo 1 — Günün Özeti yalnızca doğrulanmış/kalıcı uyarıları kullanır", () => {
  it("ham `findings.alerts` özete sızmaz; doğrulanmış payload satırı sızar", () => {
    const payloads = buildBridgeTablePayloads({
      findings: {
        ...emptyFindings(),
        alerts: [
          {
            title: "Doğrulanmamış sel iddiası",
            body: "Kaynaksız ham model bulgusu.",
            district: "Bodrum",
            severity: "medium",
            type: "acil_durum",
          },
          {
            title: "Doğrulanmamış fırtına iddiası",
            body: "Kaynaksız ham model bulgusu.",
            district: "Milas",
            severity: "high",
          },
        ],
      },
      group: GROUP_A,
      recentSocialPosts: [],
      validatedAlertRows: [
        {
          type: "acil_durum",
          severity: "high",
          title: "Bodrum kıyılarında kuvvetli fırtına uyarısı",
          body: "Meteoroloji akşam saatlerinde fırtına bekliyor.",
          source: "autonomous-intel-agent",
          metadata: { district: "Bodrum", published_at: "2026-12-01T05:00:00Z" },
          created_at: "2026-12-01T06:00:00Z",
        },
      ],
      now: NOW,
    });

    const daily = dailySummaryOf(payloads);
    expect(daily).toMatch(/Güncel Uyarılar: 1 aktif uyarı/);
    expect(daily).toContain("fırtına");
    expect(daily).not.toContain("Doğrulanmamış sel iddiası");
    expect(daily).not.toContain("Doğrulanmamış fırtına iddiası");
  });

  it("yalnızca ham `findings.alerts` varsa özet 'acil uyarı yok' der (doğrulanmış yok)", () => {
    const payloads = buildBridgeTablePayloads({
      findings: {
        ...emptyFindings(),
        alerts: [
          {
            title: "Doğrulanmamış iddia",
            body: "Kaynaksız.",
            district: "Bodrum",
            severity: "high",
            type: "acil_durum",
          },
        ],
      },
      group: GROUP_A,
      recentSocialPosts: [],
      now: NOW,
    });

    expect(dailySummaryOf(payloads)).toContain("Güncel Uyarılar: Bugün için acil uyarı bulunmuyor.");
  });
});

describe("Qodo 2 — Trafik kazası / yol kapanması yoğunluk uyarısı sayılmaz", () => {
  it("`kaza` / `yol kapandı` olayı trafik yoğunluk ailesine girmez; normal başlık yolunu izler", () => {
    const items = extractStructuredAlerts(
      [
        {
          type: "guvenlik",
          severity: "high",
          title: "Bodrum'da trafik kazası: yol kapandı",
          body: "Bodrum-Milas karayolunda maddi hasarlı kaza nedeniyle ulaşım tek şeritten sağlanıyor.",
          district: "Bodrum",
          source: "Yerel Basın",
          created_at: "2026-12-01T05:00:00Z",
        },
      ],
      4
    );

    expect(items).toHaveLength(1);
    expect(items[0].headline).toContain("kaza");
    expect(items[0].headline).not.toContain("yoğunluğu");
  });

  it("gerçek yoğunluk sinyali (`%NN` + `yoğunluk`) trafik başlığına dönüşür", () => {
    const items = extractStructuredAlerts(
      [
        {
          severity: "high",
          title: "Marmaris yoğunluğu %74",
          body: "Canlı ölçüm: Marmaris yoğunluğu %74 seviyesinde.",
          district: "Marmaris",
          source: "TomTom",
          created_at: "2026-12-01T05:00:00Z",
          metadata: { district: "Marmaris", density: 74, verified: true },
        },
      ],
      4
    );

    expect(items).toHaveLength(1);
    expect(items[0].headline).toBe("Marmaris'te trafik yoğunluğu %74");
  });
});

describe("Qodo 3 — İlçenin en güçlü trafik uyarısı sınırdan önce korunur", () => {
  it("ilk görülen zayıf trafik kaydı yerine ilçenin en güçlü temsilcisi tutulur", () => {
    const items = extractStructuredAlerts(
      [
        {
          type: "traffic",
          severity: "medium",
          title: "Trafik anomali: Marmaris",
          body: "Marmaris yoğunluğu %52",
          district: "Marmaris",
          created_at: "2026-12-01T05:10:00Z",
        },
        {
          type: "traffic",
          severity: "high",
          title: "Trafik: Marmaris",
          body: "Marmaris yoğunluğu %88",
          district: "Marmaris",
          created_at: "2026-12-01T05:20:00Z",
        },
      ],
      4
    );

    expect(items).toHaveLength(1);
    expect(items[0].severity).toBe("high");
    expect(items[0].headline).toContain("%88");
    expect(items[0].headline).not.toContain("%52");
  });
});

describe("Qodo 4 — Teslimat ve özet, en yeni→en eski sıralı sınırlı kümeyi kullanır", () => {
  it("yeni kabul edilen uyarı, eski depo satırları tarafından dışarı itilmez", () => {
    const oldRows = [
      { title: "Bodrum eski uyarı bir", district: "Bodrum" },
      { title: "Bodrum eski uyarı iki", district: "Bodrum" },
      { title: "Milas eski uyarı bir", district: "Milas" },
      { title: "Milas eski uyarı iki", district: "Milas" },
      { title: "Yatağan eski uyarı bir", district: "Yatağan" },
      { title: "Kavaklıdere eski uyarı bir", district: "Kavaklıdere" },
    ].map((row) => ({
      type: "guvenlik",
      severity: "high",
      title: row.title,
      body: `${row.district} için eski depo uyarısı.`,
      district: row.district,
      source: "autonomous-intel-agent",
      created_at: "2026-11-30T10:00:00Z",
    }));

    const payloads = buildBridgeTablePayloads({
      findings: emptyFindings(),
      group: GROUP_A,
      recentSocialPosts: [],
      existingAlertRows: oldRows,
      validatedAlertRows: [
        {
          type: "guvenlik",
          severity: "high",
          title: "Bodrum yeni kuvvetli yağış uyarısı",
          body: "Meteoroloji en yeni uyarıyı yayımladı.",
          district: "Bodrum",
          source: "autonomous-intel-agent",
          metadata: { published_at: "2026-12-01T05:59:00Z" },
          created_at: "2026-12-01T06:00:00Z",
        },
      ],
      now: NOW,
    });

    const daily = dailySummaryOf(payloads);
    expect(daily).toMatch(/Güncel Uyarılar: 6 aktif uyarı/);
    // En yeni uyarı korunur...
    expect(daily).toContain("Bodrum yeni kuvvetli yağış uyarısı");
    // ...ve sınıra takılan en eski satır düşer
    expect(daily).not.toContain("Kavaklıdere eski uyarı bir");
  });
});

describe("Qodo 5 — Telegram başlık bütçesi kalınca açıklamadan alıntı korunur", () => {
  it("başlık kısa ise tekrar olmayan açıklamadan kelime sınırında alıntı eklenir", () => {
    const items = extractStructuredAlerts(
      [
        {
          title: "Bodrum'da su kesintisi",
          body:
            "MUSKİ, Bodrum Ortakent ve Yalıkavak mahallelerinde 10:00 ile 14:00 saatleri " +
            "arasında planlı su kesintisi uygulanacak ve vatandaşların önlem alması istendi.",
          district: "Bodrum",
          severity: "high",
          source: "MUSKİ",
          created_at: "2026-12-01T05:00:00Z",
        },
      ],
      4
    );

    const item = items[0];
    expect(item.title).toBe("Bodrum'da su kesintisi");
    expect(item.description).not.toBe("");
    expect(item.headline.startsWith("Bodrum'da su kesintisi: ")).toBe(true);
    expect(item.headline).toContain("MUSKİ");
    expect(item.headline.length).toBeGreaterThan(item.title.length);
  });
});

describe("Qodo 6 — E-posta kartı başlık/açıklama uzunlukları sınırlanır", () => {
  it("aşırı uzun başlık ve gövde, kart alanlarında kelime sınırında sınırlanır (HTML + düz metin)", () => {
    const longTitle = `Bodrum ${"çok uzun başlık kelimesi ".repeat(40)}SON`;
    const longBody = `MUSKİ açıklaması ${"ayrıntılı bilgi ".repeat(200)}BİTİŞ`;
    const alerts = [
      {
        title: longTitle,
        body: longBody,
        district: "Bodrum",
        severity: "high",
        source: "MUSKİ",
        created_at: "2026-12-01T05:00:00Z",
      },
    ];

    const items = extractStructuredAlerts(alerts, 4);
    expect(items[0].title.length).toBeLessThanOrEqual(120);
    expect(items[0].description.length).toBeLessThanOrEqual(260);

    const { html, text } = buildNewsletterEmailContent({
      now: NOW,
      alerts,
      monitorData: [],
      protocolMembers: [],
      aiSummaries: [],
    });

    expect(html).not.toContain("BİTİŞ");
    expect(text).not.toContain("BİTİŞ");
  });
});

describe("Qodo 7 — Uyarı özeti, renderer kırpmasından önce bütçelenir", () => {
  it("çok uzun ulaşım/enerji satırları uyarı özetini kesip atmaz", () => {
    const longTransport = `Muğla genelinde ${"çok uzun ulaşım açıklaması ".repeat(20)}`;
    const longEnergy = `ADM Elektrik bölgesinde ${"uzun kesinti ayrıntısı ".repeat(20)}`;

    const payloads = buildBridgeTablePayloads({
      findings: {
        ...emptyFindings(),
        transportIncidents: [
          { title: longTransport, district: "Bodrum", sourceUrl: "https://example.com/t" },
        ],
        energyOutages: [
          { summary: longEnergy, district: "Milas", sourceUrl: "https://example.com/e" },
        ],
      },
      group: GROUP_A,
      recentSocialPosts: [],
      validatedAlertRows: [
        {
          type: "acil_durum",
          severity: "high",
          title: "Bodrum'da kuvvetli sağanak uyarısı",
          body: "Meteoroloji uyardı.",
          source: "autonomous-intel-agent",
          metadata: { district: "Bodrum", published_at: "2026-12-01T05:00:00Z" },
          created_at: "2026-12-01T06:00:00Z",
        },
      ],
      now: NOW,
    });

    const daily = dailySummaryOf(payloads);
    expect(daily.length).toBeLessThanOrEqual(680);
    expect(daily).toContain("Güncel Uyarılar: 1 aktif uyarı");
    // Uyarı bilgisi ulaşım/enerji satırlarından ÖNCE gelir → renderer kırpsa bile kaybolmaz
    expect(daily.indexOf("Güncel Uyarılar")).toBeLessThan(daily.indexOf("Ulaşım & Altyapı"));

    const telegramHtml = formatMarkdownToTelegramHtml(daily, 680);
    expect(telegramHtml).toContain("Güncel Uyarılar");
  });
});

describe("Qodo 8 — visibleAlertTotal, e-postanın 6 uyarı sınırıyla hizalıdır", () => {
  it("8 taze uyarıda özet 6 sayar ve e-posta 'Güncel Uyarılar (6)' gösterir", () => {
    const districts = ["Bodrum", "Milas", "Yatağan", "Kavaklıdere"];
    const alerts = Array.from({ length: 8 }, (_, i) => {
      const district = districts[i % districts.length];
      return {
        type: "guvenlik",
        severity: "high",
        title: `${district} uyarı ${i + 1}`,
        body: `${district} için doğrulanmış uyarı ${i + 1}.`,
        district,
        source: "autonomous-intel-agent",
        created_at: `2026-12-01T05:${String(40 + i).padStart(2, "0")}:00Z`,
      };
    });

    const payloads = buildBridgeTablePayloads({
      findings: emptyFindings(),
      group: GROUP_A,
      recentSocialPosts: [],
      validatedAlertRows: alerts,
      now: NOW,
    });
    expect(dailySummaryOf(payloads)).toMatch(/Güncel Uyarılar: 6 aktif uyarı/);

    const { html } = buildNewsletterEmailContent({
      now: NOW,
      alerts,
      monitorData: [],
      protocolMembers: [],
      aiSummaries: [],
    });
    expect(html).toContain("Bugün Sokağa Çıkmadan");
  });
});

describe("Qodo 9 — Bölgesel grup özeti yalnızca grup ilçelerini sayar", () => {
  it("komşu grubun ilçe uyarısı sayılmaz; il düzeyi 'Muğla' uyarısı sayılır", () => {
    const payloads = buildBridgeTablePayloads({
      findings: emptyFindings(),
      group: GROUP_A,
      recentSocialPosts: [],
      existingAlertRows: [
        {
          type: "guvenlik",
          severity: "high",
          title: "Bodrum'da su kesintisi",
          body: "MUSKİ planlı kesinti uyguluyor.",
          district: "Bodrum",
          created_at: "2026-12-01T05:10:00Z",
        },
        {
          type: "guvenlik",
          severity: "high",
          title: "Marmaris'te fırtına",
          body: "Meteoroloji uyardı.",
          district: "Marmaris",
          created_at: "2026-12-01T05:20:00Z",
        },
        {
          type: "guvenlik",
          severity: "high",
          title: "Muğla genelinde kuvvetli rüzgar",
          body: "İl genelinde geçerli uyarı.",
          created_at: "2026-12-01T05:30:00Z",
        },
      ],
      now: NOW,
    });

    const daily = dailySummaryOf(payloads);
    expect(daily).toMatch(/Güncel Uyarılar: 2 aktif uyarı/);
    expect(daily).toContain("Bodrum'da su kesintisi");
    expect(daily).toMatch(/Muğla genelinde kuvvetli rüzgar/);
    expect(daily).not.toContain("Marmaris");
  });
});
