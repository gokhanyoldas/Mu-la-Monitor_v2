import { describe, it, expect } from "vitest";
import {
  buildBridgeTablePayloads,
  DISTRICT_GROUPS,
} from "../../scripts/run-autonomous-agent.mjs";
import {
  buildDailyDigestHtml,
  extractStructuredAlerts,
} from "../../api/_lib/telegramDigestFormatter.mjs";
import { buildNewsletterEmailContent } from "../../api/_lib/newsletterMailer.mjs";

const NOW = new Date("2026-12-01T06:00:00Z"); // tazelik eşiği: 2026-11-29T06:00:00Z
const GROUP = DISTRICT_GROUPS[0];

const dailySummaryOf = (payloads: { aiSummaryRows: Array<{ type: string; summary: string }> }) =>
  payloads.aiSummaryRows.find((row) => row.type === "daily")?.summary || "";
const pulseSummaryOf = (payloads: { aiSummaryRows: Array<{ type: string; summary: string }> }) =>
  payloads.aiSummaryRows.find((row) => row.type === "pulse")?.summary || "";

describe("Bug 1 — Günün Özeti, Güncel Uyarılar ile tutarlıdır (çelişki ve genel kalıp yok)", () => {
  it("aktif uyarı varken asla 'Bugün için acil uyarı bulunmuyor' demez; gerçek başlıkları sentezler", () => {
    const payloads = buildBridgeTablePayloads({
      findings: {
        alerts: [
          // Doğrulanmamış / orta şiddetli ham bulgu: `Günün Özeti`ne ASLA sızmamalı (Bug 1)
          {
            title: "Doğrulanmamış iddia: Marmaris'te bir şeyler olabilir",
            body: "Kaynaksız ve doğrulanmamış ham model bulgusu.",
            district: "Marmaris",
            severity: "medium",
            type: "acil_durum",
          },
        ],
        transportIncidents: [
          {
            title: "Datça yolunda heyelan nedeniyle ulaşım kontrollü sağlanıyor",
            district: "Datça",
            sourceUrl: "https://example.com/road",
          },
        ],
        energyOutages: [
          {
            summary: "ADM Elektrik Bodrum'da planlı kesinti uygulayacak",
            district: "Bodrum",
            sourceUrl: "https://example.com/adm",
          },
        ],
        protocolActivities: [],
        damUpdates: [],
      },
      group: GROUP,
      recentSocialPosts: [],
      // Yalnızca kalıcılığa giden DOĞRULANMIŞ payload satırları özete girer (Bug 1)
      validatedAlertRows: [
        {
          type: "acil_durum",
          severity: "high",
          title: "Bodrum kıyılarında kuvvetli fırtına uyarısı",
          body: "Meteoroloji akşam saatlerinde kuvvetli rüzgar ve fırtına bekliyor.",
          source: "autonomous-intel-agent",
          metadata: { district: "Bodrum", published_at: "2026-12-01T05:00:00Z" },
          created_at: "2026-12-01T06:00:00Z",
        },
      ],
      now: NOW,
    });

    const daily = dailySummaryOf(payloads);
    const pulse = pulseSummaryOf(payloads);

    // Çelişki yok: uyarı varken "acil uyarı bulunmuyor" YASAK
    expect(daily).not.toContain("Bugün için acil uyarı bulunmuyor");
    expect(daily).toMatch(/Güncel Uyarılar: 1 aktif uyarı/);
    expect(pulse).not.toContain("Bugün için acil uyarı bulunmuyor");

    // Gerçek başlıklar sentezlenir (fırtına, yol, ADM kesintisi)
    expect(daily).toMatch(/fırtına/i);
    expect(daily).toContain("Bodrum");
    expect(daily).toContain("Datça yolunda heyelan");
    expect(daily).toContain("ADM Elektrik");

    // Ham `findings.alerts` doğrudan özete sızmaz (Bug 1): doğrulanmamış bulgu ve yabancı grup ilçesi yok
    expect(daily).not.toContain("Doğrulanmamış iddia");
    expect(daily).not.toContain("Marmaris");

    // Genel "izleniyor"/"bildirilmedi" kalıpları kaldırıldı
    expect(daily).not.toContain("Baraj ve deniz durumu izleniyor");
    expect(daily).not.toContain("Yol ve altyapı akışında güncel bir aksama bildirilmedi");
    expect(daily).not.toContain("ADM Elektrik bölgesinde bildirilmiş aktif kesinti yok");
  });

  it("DB'de zaten taze bir uyarı varsa (trafik) özet yine 'acil uyarı yok' demez", () => {
    const payloads = buildBridgeTablePayloads({
      findings: {
        alerts: [],
        transportIncidents: [],
        energyOutages: [],
        protocolActivities: [],
        damUpdates: [],
      },
      // Marmaris, B grubunun ilçesidir; grup kapsamlı özet kendi ilçe kümesini görür (Bug 9)
      group: DISTRICT_GROUPS[1],
      recentSocialPosts: [],
      existingAlertRows: [
        {
          type: "traffic",
          severity: "high",
          title: "Trafik: Marmaris",
          body: "Marmaris yoğunluğu %92",
          source: "TomTom",
          created_at: "2026-12-01T05:50:00Z",
        },
      ],
      now: NOW,
    });

    const daily = dailySummaryOf(payloads);
    expect(daily).not.toContain("Bugün için acil uyarı bulunmuyor");
    expect(daily).toMatch(/Güncel Uyarılar: 1 aktif uyarı/);
    expect(daily).toContain("Marmaris'te trafik yoğunluğu %92");
  });

  it("hiç uyarı yoksa 'acil uyarı bulunmuyor' cümlesi meşrudur", () => {
    const payloads = buildBridgeTablePayloads({
      findings: {
        alerts: [],
        transportIncidents: [],
        energyOutages: [],
        protocolActivities: [],
        damUpdates: [],
      },
      group: GROUP,
      recentSocialPosts: [],
      now: NOW,
    });

    const daily = dailySummaryOf(payloads);
    expect(daily).toContain("Güncel Uyarılar: Bugün için acil uyarı bulunmuyor.");
  });

  it("genel kalıp yerine doğrulanmış yol ve baraj bilgisi sentezlenir", () => {
    const payloads = buildBridgeTablePayloads({
      findings: {
        alerts: [],
        transportIncidents: [
          {
            title: "Milas-Ören yolunda asfalt yenileme çalışması sürüyor",
            district: "Milas",
            sourceUrl: "https://example.com/road",
          },
        ],
        energyOutages: [],
        protocolActivities: [],
        damUpdates: [
          {
            damName: "Geyik Barajı",
            occupancyRate: 42,
            sourceName: "DSİ",
          },
        ],
      },
      group: GROUP,
      recentSocialPosts: [],
      now: NOW,
    });

    const daily = dailySummaryOf(payloads);
    expect(daily).toContain("Milas-Ören yolunda asfalt yenileme çalışması sürüyor");
    expect(daily).toContain("Muğla barajlarında ortalama doluluk %42");
    expect(daily).not.toContain("Baraj ve deniz durumu izleniyor");
    expect(daily).not.toContain("güncel bir aksama bildirilmedi");
  });

  it("Günün Özeti'ndeki uyarı sayısı, bültenin Bugün Sokağa Çıkmadan bölümle tutarlıdır", () => {
    const alerts = [
      {
        type: "traffic",
        severity: "high",
        title: "Trafik: Marmaris",
        body: "Marmaris yoğunluğu %92",
        source: "TomTom",
        created_at: "2026-12-01T05:50:00Z",
      },
      {
        type: "traffic",
        severity: "medium",
        title: "Trafik anomali: Marmaris",
        body: "Marmaris yoğunluğu %88",
        source: "TomTom",
        created_at: "2026-12-01T05:55:00Z",
      },
    ];

    const digestHtml = buildDailyDigestHtml({
      dateHeader: "1 Aralık 2026 Salı",
      now: NOW,
      alerts,
      aiSummaries: [],
      monitorData: [],
      protocolMembers: [],
    });
    expect(digestHtml).toContain("Bugün Sokağa Çıkmadan");
    expect(digestHtml).toContain("Marmaris");
    expect(digestHtml).not.toContain("🚨 Güncel Uyarılar");

    const payloads = buildBridgeTablePayloads({
      findings: {
        alerts: [],
        transportIncidents: [],
        energyOutages: [],
        protocolActivities: [],
        damUpdates: [],
      },
      // Marmaris B grubunda; grup kapsamlı özet sayımı grup ilçeleriyle hizalıdır (Bug 9)
      group: DISTRICT_GROUPS[1],
      recentSocialPosts: [],
      existingAlertRows: alerts,
      now: NOW,
    });
    expect(dailySummaryOf(payloads)).toMatch(/Güncel Uyarılar: 1 aktif uyarı/);
  });
});

describe("Bug 2 — Trafik + Trafik anomali tekilleştirme ve çift önek temizliği", () => {
  it("aynı ilçede 'Trafik' ve 'Trafik anomali' tek kayda iner; çelişkili yüzdeler birleşmez", () => {
    const items = extractStructuredAlerts(
      [
        {
          type: "traffic",
          severity: "high",
          title: "Trafik: Marmaris",
          body: "Marmaris yoğunluğu %92",
          district: "Marmaris",
          created_at: "2026-12-01T05:50:00Z",
        },
        {
          type: "traffic",
          severity: "medium",
          title: "Trafik anomali: Marmaris",
          body: "Marmaris yoğunluğu %88",
          district: "Marmaris",
          created_at: "2026-12-01T05:55:00Z",
        },
      ],
      4
    );

    expect(items).toHaveLength(1);
    expect(items[0].headline).toBe("Marmaris'te trafik yoğunluğu %92");
    expect(items[0].headline).not.toContain("%88");
    expect(items[0].headline).not.toContain("Trafik:");
  });

  it("'Trafik: Bodrum: Bodrum yoğunluğu ...' çift öneki 'Bodrum'da trafik yoğunluğu ...' olur", () => {
    const items = extractStructuredAlerts(
      [
        {
          type: "traffic",
          severity: "high",
          title: "Trafik: Bodrum: Bodrum yoğunluğu %88",
          district: "Bodrum",
          created_at: "2026-12-01T05:50:00Z",
        },
      ],
      4
    );

    expect(items).toHaveLength(1);
    expect(items[0].headline).toBe("Bodrum'da trafik yoğunluğu %88");
    expect(items[0].headline).not.toMatch(/Trafik:/);
    expect(items[0].headline).not.toMatch(/Bodrum:\s*Bodrum/);
  });
});

describe("Bug 3 — Yapışık emoji temizliği, başlık/gövde ayrımı ve kelime ortası kesme yok", () => {
  it("başlığın başına yapıştırılmış kare emoji (🟥) temizlenir", () => {
    const items = extractStructuredAlerts(
      [
        {
          title: "🟥 Bodrum'da planlı su kesintisi uygulanacak",
          body: "MUSKİ 10:00-14:00 arası su verecek.",
          severity: "high",
          district: "Bodrum",
          source: "MUSKİ",
          created_at: "2026-12-01T05:00:00Z",
        },
      ],
      4
    );

    expect(items).toHaveLength(1);
    expect(items[0].headline).not.toContain("🟥");
    expect(items[0].title).not.toContain("🟥");
    expect(items[0].headline.startsWith("Bodrum")).toBe(true);
  });

  it("başlık ve açıklama ayrı tutulur; yinelenen gövde açıklama olarak eklenmez", () => {
    const items = extractStructuredAlerts(
      [
        {
          title: "MUSKİ: Bodrum Ortakent hattında planlı su kesintisi",
          body: "Bodrum Ortakent hattında planlı su kesintisi nedeniyle basınç düşüşü yaşanabilir.",
          severity: "high",
          district: "Bodrum",
          source: "MUSKİ",
          created_at: "2026-12-01T05:00:00Z",
        },
      ],
      4
    );

    const item = items[0];
    expect(item.title).toBe("Bodrum Ortakent hattında planlı su kesintisi");
    expect(item.description).toBe("");
    expect(item.headline).toBe("Bodrum Ortakent hattında planlı su kesintisi");
  });

  it("e-posta kartı başlık ve gövdeyi tek cümlede birleştirmez; yapışık emoji kalmaz", () => {
    const { html } = buildNewsletterEmailContent({
      now: NOW,
      alerts: [
        {
          type: "traffic",
          severity: "high",
          title: "🟥 Trafik: Marmaris",
          body: "Marmaris yoğunluğu %92",
          district: "Marmaris",
          source: "TomTom",
          created_at: "2026-12-01T05:00:00Z",
        },
      ],
      monitorData: [],
      protocolMembers: [],
      aiSummaries: [],
    });

    expect(html).not.toContain("🟥");
    expect(html).toContain("Marmaris'te trafik yoğunluğu %92");
  });

  it("hiçbir başlık kelime ortasından kesilmez (… öncesi tam kelime)", () => {
    const longTitle =
      "Muğla genelinde etkili olan sağanak yağış nedeniyle Bodrum ilçesi ile " +
      "Marmaris ilçesi arasındaki karayolunda su birikintileri oluştu ve ulaşım tek şeritten sağlanıyor";
    const longBody =
      "Meteoroloji yetkilileri yağışın akşam saatlerine kadar aralıklarla devam edeceğini bildirdi.";
    const source = `${longTitle}: ${longBody}`;

    const items = extractStructuredAlerts(
      [
        {
          title: longTitle,
          body: longBody,
          severity: "high",
          district: "Bodrum",
          source: "Yerel Basın",
          created_at: "2026-12-01T05:00:00Z",
        },
      ],
      4
    );

    expect(items).toHaveLength(1);
    const headline = items[0].headline;
    if (headline.endsWith("…")) {
      // `…` öncesi son parça kaynak metinde tam bir kelime olarak bulunmalı (kelime ortasından kesilmemeli)
      const lastWord = headline.slice(0, -1).trim().split(/\s+/).pop() || "";
      expect(lastWord.length).toBeGreaterThan(0);
      expect(source).toContain(lastWord);
    }
    expect(headline).not.toMatch(/Bod$/);
  });
});

describe("Bug 4 — Protokol bölümünde sayım jargonu kaldırıldı", () => {
  const protocolMembers = [
    {
      isim: "Seddar Yavuz",
      unvan: "Muğla Valisi",
      status: "active",
      updated_at: "2026-11-30T00:00:00Z",
    },
    {
      isim: "Ahmet Aras",
      unvan: "Muğla Büyükşehir Belediye Başkanı",
      status: "active",
      updated_at: "2026-11-30T00:00:00Z",
    },
  ];

  it("Telegram bülteninde statik 'Muğla Protokol İzleme' rosteri yoktur", () => {
    const html = buildDailyDigestHtml({
      dateHeader: "1 Aralık 2026 Salı",
      now: NOW,
      alerts: [],
      aiSummaries: [],
      monitorData: [],
      protocolMembers,
    });

    expect(html).not.toContain("🏛️ Muğla Protokol İzleme");
    expect(html).not.toContain("Muğla Protokol İzleme");
    expect(html).not.toContain("İzlenen aktif protokol kaydı");
    expect(html).not.toMatch(/aktif protokol kaydı/i);
  });

  it("E-posta bülteninde statik 'Muğla Protokol İzleme' rosteru yoktur", () => {
    const result = buildNewsletterEmailContent({
      now: NOW,
      alerts: [],
      aiSummaries: [],
      monitorData: [],
      protocolMembers,
    });

    expect(result.html).not.toContain("Muğla Protokol İzleme");
    expect(result.html).not.toContain("İzlenen aktif protokol kaydı");
    expect(result.text).not.toContain("MUĞLA PROTOKOL İZLEME");
    expect(result.text).not.toContain("İzlenen aktif protokol kaydı");
    expect(result.html).not.toMatch(/aktif protokol kaydı/i);
    expect(result.text).not.toMatch(/aktif protokol kaydı/i);
  });
});
