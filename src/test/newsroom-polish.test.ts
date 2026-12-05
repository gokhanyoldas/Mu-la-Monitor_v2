import { describe, it, expect } from "vitest";
import {
  localizeUsgsLocation,
  localizeEarthquakeTitle,
  stripDomainExtensionsFromTitle,
  filterCitizenProtocolMembers,
  isSeniorProtocolTitle,
  deduplicateActingRoles,
  SENIOR_PROTOCOL_TITLES,
  buildDailyDigestHtml,
  extractStructuredAlerts,
} from "../../api/_lib/telegramDigestFormatter.mjs";
import { buildNewsletterEmailContent } from "../../api/_lib/newsletterMailer.mjs";

const NOW = new Date("2026-12-01T06:00:00Z");
const RECENT = "2026-12-01T05:00:00Z";

describe("Option A — USGS deprem yerelleştirme (Türkçe kompas ve derinlik)", () => {
  it("kompas yönlerini Türkçeye çevirir (ESE -> DGD, NE -> KD, vb.)", () => {
    expect(localizeUsgsLocation("35 km ESE of Archángelos, Greece")).toContain("Archángelos");
    expect(localizeUsgsLocation("35 km ESE of Archángelos, Greece")).toContain("Yunanistan");
    expect(localizeUsgsLocation("35 km ESE of Archángelos, Greece")).toContain("DGD");
    expect(localizeUsgsLocation("10 km NE of Datça, Turkey")).toContain("Datça");
    expect(localizeUsgsLocation("10 km NE of Datça, Turkey")).toContain("Türkiye");
    expect(localizeUsgsLocation("10 km NE of Datça, Turkey")).toContain("KD");
    expect(localizeUsgsLocation("5 km SW of Bodrum, Turkey")).toContain("Güney Batı");
    expect(localizeUsgsLocation("5 km SW of Bodrum, Turkey")).toContain("GB");
  });

  it("derinlik bilgisini 1 ondalık basamakla ekler", () => {
    const withDepth = localizeUsgsLocation("35 km ESE of Archángelos, Greece", 45.23);
    expect(withDepth).toContain("45.2 km derinlikte");

    const noDepth = localizeUsgsLocation("35 km ESE of Archángelos, Greece", null);
    expect(noDepth).not.toContain("derinlikte");
  });

  it("USGS deprem başlığını tam yerelleştirir (M büyüklük + konum kalıbı)", () => {
    const alert = {
      title: "M 4.2 - 10 km NE of Datça, Turkey",
      metadata: { depth_km: 12.5 },
    };
    const localized = localizeEarthquakeTitle(alert.title, alert);
    expect(localized).toContain("Datça");
    expect(localized).toContain("Türkiye");
    expect(localized).toContain("KD");
    expect(localized).toContain("12.5 km derinlikte");
  });

  it("USGS 'X km DIR of Place, Country' kalıbını başlık içinde yakalar", () => {
    const alert = {
      title: "Deprem: 35 km ESE of Archángelos, Greece - AFAD",
      metadata: { depth_km: 8.1 },
    };
    const localized = localizeEarthquakeTitle(alert.title, alert);
    expect(localized).toContain("Archángelos");
    expect(localized).toContain("Yunanistan");
    expect(localized).toContain("DGD");
    expect(localized).toContain("8.1 km derinlikte");
  });

  it("eşleşmeyen metinleri olduğu gibi döndürür (güvenli düşüş)", () => {
    const result = localizeUsgsLocation("Bilinmeyen format", 10.0);
    expect(result).toBe("Bilinmeyen format");
  });
});

describe("Option A — Domain uzantısı temizleme (Telegram/E-posta auto-link engelleme)", () => {
  it("bilinen TLD'leri (.com.tr, .com, .net, .org) temizler", () => {
    expect(stripDomainExtensionsFromTitle("Kaynak: Aksiyon.com.TR")).toBe("Kaynak: Aksiyon");
    expect(stripDomainExtensionsFromTitle("Haber: Milliyet.com.tr")).toBe("Haber: Milliyet");
    expect(stripDomainExtensionsFromTitle("Site: example.com")).toBe("Site: example");
    expect(stripDomainExtensionsFromTitle("Portal: news.org")).toBe("Portal: news");
    expect(stripDomainExtensionsFromTitle("Link: site.net.tr")).toBe("Link: site");
  });

  it("cümle sonu noktalarını korur, sadece domain uzantısını alır", () => {
    const result = stripDomainExtensionsFromTitle("Haber Kaynağı: Haberler.com. Detaylar için tıklayın.");
    expect(result).toContain("Haberler");
    expect(result).not.toContain("Haberler.com");
  });

  it("alt domainli adresleri de temizler", () => {
    expect(stripDomainExtensionsFromTitle("www.milliyet.com.tr")).toBe("www.milliyet");
    // .co.uk artık bilinen TLD listesinde olduğu için "news.example" kalır
    expect(stripDomainExtensionsFromTitle("news.example.co.uk")).toBe("news.example");
  });
});

describe("Option A — Senior protokol rolü filtresi (Müdür/Müdür V. tekilleştirme)", () => {
  it("SENIOR_PROTOCOL_TITLES üst düzey rolleri içerir", () => {
    expect(SENIOR_PROTOCOL_TITLES).toContain("vali");
    expect(SENIOR_PROTOCOL_TITLES).toContain("kaymakam");
    expect(SENIOR_PROTOCOL_TITLES).toContain("belediye baskani");
    expect(SENIOR_PROTOCOL_TITLES).toContain("il emniyet muduru");
    expect(SENIOR_PROTOCOL_TITLES).toContain("cumhuriyet bassavcisi");
    expect(SENIOR_PROTOCOL_TITLES).toContain("rektor");
    expect(SENIOR_PROTOCOL_TITLES).toContain("il saglik muduru");
    expect(SENIOR_PROTOCOL_TITLES).toContain("il milli egitim muduru");
  });

  it("isSeniorProtocolTitle senior rolleri tanır", () => {
    expect(isSeniorProtocolTitle("Muğla Valisi")).toBe(true);
    expect(isSeniorProtocolTitle("Bodrum Kaymakamı")).toBe(true);
    expect(isSeniorProtocolTitle("Marmaris Belediye Başkanı")).toBe(true);
    expect(isSeniorProtocolTitle("İl Emniyet Müdürü")).toBe(true);
    expect(isSeniorProtocolTitle("Cumhuriyet Başsavcısı")).toBe(true);
    expect(isSeniorProtocolTitle("Rektör")).toBe(true);
    expect(isSeniorProtocolTitle("İl Sağlık Müdürü")).toBe(true);
    expect(isSeniorProtocolTitle("İl Milli Eğitim Müdürü")).toBe(true);
  });

  it("isSeniorProtocolTitle orta yönetim/vekil rolleri reddeder (Müdür V., Müdür Vekili, Müdür Yardımcısı, Vali Yardımcısı, Danışman, Sekreter)", () => {
    expect(isSeniorProtocolTitle("Bilgi İşlem Şube Müdür V.")).toBe(false);
    expect(isSeniorProtocolTitle("Müdür V.")).toBe(false);
    expect(isSeniorProtocolTitle("Müdür Vekili")).toBe(false);
    expect(isSeniorProtocolTitle("Müdür Yardımcısı")).toBe(false);
    expect(isSeniorProtocolTitle("Vali Yardımcısı")).toBe(false);
    expect(isSeniorProtocolTitle("Danışman")).toBe(false);
    expect(isSeniorProtocolTitle("Sekreter")).toBe(false);
    // Şube Müdürü asıl müdür rolüdür, ancak SENIOR_PROTOCOL_TITLES'de olmadığı için false döner
    // (Bu, orta yönetim seviyesinde bir rol olduğu için tasarım gereği filtrelenir)
    expect(isSeniorProtocolTitle("Şube Müdürü")).toBe(false);
  });

  it("deduplicateActingRoles aynı ofis için Müdür/Müdür V. ve Kaymakam/Kaymakam V. çiftlerini tekilleştirir", () => {
    const members = [
      { unvan: "Kaymakam", isim: "Ali KARA", updated_at: "2026-11-30T08:00:00Z" },
      { unvan: "Kaymakam V.", isim: "Veli ÇELİK", updated_at: "2026-11-29T08:00:00Z" },
      { unvan: "Müdür", isim: "Ahmet YILMAZ", updated_at: "2026-11-30T08:00:00Z" },
      { unvan: "Müdür V.", isim: "Mehmet DEMIR", updated_at: "2026-11-29T08:00:00Z" },
    ];
    const deduplicated = deduplicateActingRoles(members);
    expect(deduplicated).toHaveLength(2);
    const officeKeys = deduplicated.map((m) => m.unvan);
    expect(officeKeys).toContain("Müdür");
    expect(officeKeys).not.toContain("Müdür V.");
    expect(officeKeys).toContain("Kaymakam");
    expect(officeKeys).not.toContain("Kaymakam V.");
  });

  it("filterCitizenProtocolMembers sadece senior rolleri döndürür (Şube Müdürü gibi orta yönetim rollerini filtreler)", () => {
    const protocolMembers = [
      { isim: "Seddar YAVUZ", unvan: "Muğla Valisi", is_active: true, updated_at: "2026-11-30T08:00:00Z" },
      { isim: "Ahmet YILMAZ", unvan: "Bilgi İşlem Şube Müdür V.", is_active: true, updated_at: "2026-11-29T08:00:00Z" },
      { isim: "Mehmet DEMIR", unvan: "Bilgi İşlem Şube Müdürü", is_active: true, updated_at: "2026-11-28T08:00:00Z" },
      { isim: "Ali KARA", unvan: "Bodrum Kaymakamı", is_active: true, updated_at: "2026-11-30T08:00:00Z" },
      { isim: "Ayşe ÇELİK", unvan: "Marmaris Belediye Başkanı", is_active: true, updated_at: "2026-11-30T08:00:00Z" },
      { isim: "Fatma ÖZ", unvan: "Danışman", is_active: true, updated_at: "2026-11-29T08:00:00Z" },
    ];
    const filtered = filterCitizenProtocolMembers(protocolMembers);
    // Sadece senior protokol rolleri: Vali, Kaymakam, Belediye Başkanı
    const titles = filtered.map((m) => m.unvan);
    expect(titles).toContain("Muğla Valisi");
    expect(titles).toContain("Bodrum Kaymakamı");
    expect(titles).toContain("Marmaris Belediye Başkanı");
    // Orta yönetim/vekiller filtrelenmiş olmalı
    expect(titles).not.toContain("Bilgi İşlem Şube Müdür V.");
    expect(titles).not.toContain("Bilgi İşlem Şube Müdürü"); // Şube Müdürü senior değil
    expect(titles).not.toContain("Danışman");
    expect(filtered.length).toBe(3);
  });
});

describe("Option A — Robotik özet önek kaldırıldı (Günün Özeti)", () => {
  it("Telegram bülteninde 'Muğla Monitör YYYY-MM-DD Günlük Şehir Özeti' öneki YOK", () => {
    const html = buildDailyDigestHtml({
      dateHeader: "1 Aralık 2026 Salı",
      now: NOW,
      aiSummaries: [
        {
          type: "daily",
          summary: "Bugün Muğla genelinde fırtına uyarısı var. Marmaris'te feribotlar iptal edildi.",
        },
      ],
      alerts: [],
      monitorData: [
        {
          source: "news-scrape",
          district_name: "Marmaris",
          content: "Marmaris'te feribot seferleri iptal edildi, fırtına uyarısı devam ediyor.",
          category: "ulasim",
          sentiment: "neutral",
          created_at: RECENT,
        },
      ],
      protocolMembers: [],
    });

    expect(html).not.toMatch(/Muğla Monitör \d{4}-\d{2}-\d{2} Günlük Şehir Özeti/i);
    expect(html).toContain("Dün Muğla'da");
    expect(html).toContain("feribot seferleri iptal edildi");
  });

  it("E-posta bülteninde de robotik önek YOK", () => {
    const { text, html } = buildNewsletterEmailContent({
      dateHeader: "1 Aralık 2026 Salı",
      now: NOW,
      alerts: [],
      aiSummaries: [
        {
          type: "daily",
          summary: "Bugün Muğla genelinde fırtına uyarısı var. Marmaris'te feribotlar iptal edildi.",
        },
      ],
      monitorData: [
        {
          source: "news-scrape",
          district_name: "Marmaris",
          content: "Marmaris'te feribot seferleri iptal edildi, fırtına uyarısı devam ediyor.",
          category: "ulasim",
          sentiment: "neutral",
          created_at: RECENT,
        },
      ],
      protocolMembers: [],
    });

    expect(text).not.toMatch(/Muğla Monitör \d{4}-\d{2}-\d{2} Günlük Şehir Özeti/i);
    expect(html).not.toMatch(/Muğla Monitör \d{4}-\d{2}-\d{2} Günlük Şehir Özeti/i);
    expect(text).toContain("feribot seferleri iptal edildi");
    expect(html).toContain("feribot seferleri iptal edildi");
  });

  it("run-autonomous-agent buildJournalisticDailySummary'de robotik önek YOK", async () => {
    // This test verifies the buildJournalisticDailySummary function in run-autonomous-agent.mjs
    // doesn't produce the robotic prefix. We test via the generated ai_summary that would be used.
    const { buildJournalisticDailySummary } = await import("../../scripts/run-autonomous-agent.mjs");
    
    const findings = {
      alerts: [],
      transportIncidents: [],
      energyOutages: [],
      energyHighlights: [],
      economyUpdates: { items: [] },
      securityEvents: [],
      socialHighlights: [],
    };
    const dateOnly = "2026-12-01";
    const districtLabel = " (Bodrum, Datça, Marmaris, Fethiye bölgesi)";
    
    const summary = buildJournalisticDailySummary({ findings, dateOnly, districtLabel, now: NOW });
    expect(summary).not.toMatch(/Muğla Monitör \d{4}-\d{2}-\d{2} Günlük Şehir Özeti/i);
    expect(summary).not.toContain("bölgesi):");
  });
});

describe("Option A — Boş sayım satırları elenir (Enerji: 5 aktif kesinti gibi)", () => {
  it("Etkilenen ilçe/saat bilgisi YOKSA enerji kesinti sayımı bültene girmez", () => {
    const html = buildDailyDigestHtml({
      dateHeader: "1 Aralık 2026 Salı",
      now: NOW,
      aiSummaries: [],
      alerts: [],
      monitorData: [
        {
          category: "enerji",
          district_name: "Menteşe",
          created_at: RECENT,
          content: JSON.stringify({
            tabKey: "enerji",
            metrics: { activeOutagesCount: 5, provider: "ADM Elektrik" },
          }),
        },
      ],
      protocolMembers: [],
    });

    // Ham sayım (sadece "ADM Elektrik: 5 aktif kesinti") gösterilmemeli
    expect(html).not.toContain("5 aktif kesinti");
    expect(html).not.toContain("ADM Elektrik");
    // Öne Çıkan Şehir Gelişmeleri bölümü boş kalmalı (bu monitor verisi atlanmalı)
    expect(html).not.toContain("Öne Çıkan Şehir Gelişmeleri");
  });

  it("Etkilenen ilçe/saat bilgisi VERİLİSE enerji kesintisi bültene girer", () => {
    const html = buildDailyDigestHtml({
      dateHeader: "1 Aralık 2026 Salı",
      now: NOW,
      aiSummaries: [],
      alerts: [],
      monitorData: [
        {
          category: "enerji",
          district_name: "Menteşe",
          created_at: RECENT,
          content: JSON.stringify({
            tabKey: "enerji",
            metrics: {
              activeOutagesCount: 3,
              provider: "ADM Elektrik",
              affectedDistricts: ["Menteşe", "Köyceğiz"],
              affectedHours: "08:00-12:00",
            },
          }),
        },
      ],
      protocolMembers: [],
    });

    expect(html).toContain("ADM Elektrik");
    expect(html).toContain("Menteşe");
    expect(html).toContain("Köyceğiz");
    expect(html).toContain("08:00-12:00");
    expect(html).toContain("Dün Muğla'da");
  });
});

describe("Option A — Telegram ve E-posta uyarı sayıları tutarlı (tekilleştirilmiş set)", () => {
  it("Aynı uyarı seti için Telegram (max 4) ve E-posta (max 6) tutarlı tekilleştirme yapar", () => {
    const alerts = [
      { title: "Marmaris trafik yoğunluğu %85", district: "Marmaris", severity: "high", type: "traffic", created_at: RECENT },
      { title: "Marmaris trafik yoğunluğu %44", district: "Marmaris", severity: "low", type: "traffic", created_at: RECENT }, // aynı ilçe, düşük şiddet -> elenmeli
      { title: "Bodrum deprem M 4.1", district: "Bodrum", severity: "high", type: "deprem", created_at: RECENT },
      { title: "Fethiye yangın", district: "Fethiye", severity: "critical", type: "yangin", created_at: RECENT },
      { title: "Datça sel", district: "Datça", severity: "high", type: "sel", created_at: RECENT },
      { title: "Milas yol kapanması", district: "Milas", severity: "medium", type: "trafik", created_at: RECENT },
      { title: "Ortaca fırtına", district: "Ortaca", severity: "high", type: "havadurumu", created_at: RECENT },
    ];

    const telegramItems = extractStructuredAlerts(alerts, 4);
    const emailItems = extractStructuredAlerts(alerts, 6);

    // Telegram 4, E-posta 6 ama İKİSİ DE aynı tekilleştirme mantığını kullanır
    // Marmaris için sadece %85 (en yüksek şiddet) kalmalı
    const marmarisItems = [...telegramItems, ...emailItems].filter((i) => i.district === "Marmaris");
    expect(marmarisItems.every((i) => i.headline.includes("%85"))).toBe(true);
    expect(marmarisItems.every((i) => !i.headline.includes("%44"))).toBe(true);

    // Başlıklar her iki kanalda da aynı olmalı (sadece adet farkı)
    const telegramHeadlines = telegramItems.map((i) => i.headline).sort();
    const emailHeadlines = emailItems.map((i) => i.headline).sort();
    
    // Telegram'in gösterdiği her uyarı e-postada da olmalı (ilk 4)
    for (const h of telegramHeadlines) {
      expect(emailHeadlines).toContain(h);
    }
  });

  it("Deprem uyarıları her iki kanalda da yerelleştirilmiş konumla gelir", () => {
    const alerts = [
      {
        title: "M 4.2 - 10 km NE of Datça, Turkey",
        district: "Datça",
        severity: "high",
        type: "deprem",
        created_at: RECENT,
        metadata: { depth_km: 12.5 },
      },
    ];

    const telegramItems = extractStructuredAlerts(alerts, 4);
    const emailItems = extractStructuredAlerts(alerts, 6);

    expect(telegramItems[0].headline).toContain("Datça");
    expect(telegramItems[0].headline).toContain("Türkiye");
    expect(telegramItems[0].headline).toContain("KD");
    expect(telegramItems[0].headline).toContain("12.5 km derinlikte");

    expect(emailItems[0].headline).toContain("Datça");
    expect(emailItems[0].headline).toContain("Türkiye");
    expect(emailItems[0].headline).toContain("KD");
    expect(emailItems[0].headline).toContain("12.5 km derinlikte");
  });

  it("Domain uzantıları her iki kanalda da temizlenir", () => {
    const alerts = [
      {
        title: "Kaynak: Hurriyet.com.tr - Bodrum'da yangın",
        district: "Bodrum",
        severity: "high",
        type: "yangin",
        created_at: RECENT,
      },
    ];

    const telegramItems = extractStructuredAlerts(alerts, 4);
    const emailItems = extractStructuredAlerts(alerts, 6);

    expect(telegramItems[0].headline).toContain("Hurriyet");
    expect(telegramItems[0].headline).not.toContain("Hurriyet.com.tr");

    expect(emailItems[0].headline).toContain("Hurriyet");
    expect(emailItems[0].headline).not.toContain("Hurriyet.com.tr");
  });
});

describe("Option A — Protokol bölümü hem Telegram hem E-posta'da senior rolleriyle tutarlı", () => {
  const protocolMembers = [
    { isim: "Seddar YAVUZ", unvan: "Muğla Valisi", is_active: true, updated_at: "2026-11-30T08:00:00Z" },
    { isim: "Ahmet YILMAZ", unvan: "Bilgi İşlem Şube Müdür V.", is_active: true, updated_at: "2026-11-29T08:00:00Z" },
    { isim: "Mehmet DEMIR", unvan: "Bilgi İşlem Şube Müdürü", is_active: true, updated_at: "2026-11-28T08:00:00Z" },
    { isim: "Ali KARA", unvan: "Bodrum Kaymakamı", is_active: true, updated_at: "2026-11-30T08:00:00Z" },
    { isim: "Ayşe ÇELİK", unvan: "Marmaris Belediye Başkanı", is_active: true, updated_at: "2026-11-30T08:00:00Z" },
    { isim: "Fatma ÖZ", unvan: "Danışman", is_active: true, updated_at: "2026-11-29T08:00:00Z" },
  ];

  it("Telegram bülteninde sadece senior protokol roller görünür (Şube Müdürü gibi orta yönetim filtrelenir)", () => {
    const protocolChanges = [
      { unvan: "Muğla Valisi", isim: "Seddar YAVUZ", change_type: "atama", updated_at: "2026-11-30T08:00:00Z" },
      { unvan: "Bodrum Kaymakamı", isim: "Ali KARA", change_type: "atama", updated_at: "2026-11-30T08:00:00Z" },
      { unvan: "Marmaris Belediye Başkanı", isim: "Ayşe ÇELİK", change_type: "atama", updated_at: "2026-11-30T08:00:00Z" },
    ];
    const html = buildDailyDigestHtml({
      dateHeader: "1 Aralık 2026 Salı",
      now: NOW,
      aiSummaries: [],
      alerts: [],
      monitorData: [],
      protocolMembers,
      protocolChanges,
    });

    expect(html).toContain("Muğla Valisi");
    expect(html).toContain("Seddar YAVUZ");
    expect(html).toContain("Bodrum Kaymakamı");
    expect(html).toContain("Ali KARA");
    expect(html).toContain("Marmaris Belediye Başkanı");
    expect(html).toContain("Ayşe ÇELİK");
    // Orta yönetim/vekiller görünmemeli
    expect(html).not.toContain("Bilgi İşlem Şube Müdür V.");
    expect(html).not.toContain("Bilgi İşlem Şube Müdürü"); // Şube Müdürü senior değil, filtrelenir
    expect(html).not.toContain("Danışman");
  });

  it("E-posta bülteninde sadece senior protokol roller görünür", () => {
    const protocolChanges = [
      { unvan: "Muğla Valisi", isim: "Seddar YAVUZ", change_type: "atama", updated_at: "2026-11-30T08:00:00Z" },
      { unvan: "Bodrum Kaymakamı", isim: "Ali KARA", change_type: "atama", updated_at: "2026-11-30T08:00:00Z" },
      { unvan: "Marmaris Belediye Başkanı", isim: "Ayşe ÇELİK", change_type: "atama", updated_at: "2026-11-30T08:00:00Z" },
    ];
    const { html, text } = buildNewsletterEmailContent({
      dateHeader: "1 Aralık 2026 Salı",
      now: NOW,
      alerts: [],
      aiSummaries: [],
      monitorData: [],
      protocolMembers,
      protocolChanges,
    });

    expect(html).toContain("Muğla Valisi");
    expect(html).toContain("Seddar YAVUZ");
    expect(html).toContain("Bodrum Kaymakamı");
    expect(html).toContain("Ali KARA");
    expect(html).toContain("Marmaris Belediye Başkanı");
    expect(html).toContain("Ayşe ÇELİK");
    expect(html).not.toContain("Bilgi İşlem Şube Müdür V.");
    expect(html).not.toContain("Bilgi İşlem Şube Müdürü"); // Şube Müdürü senior değil
    expect(html).not.toContain("Danışman");

    expect(text).toContain("Muğla Valisi");
    expect(text).toContain("Seddar YAVUZ");
    expect(text).not.toContain("Bilgi İşlem Şube Müdür V.");
    expect(text).not.toContain("Bilgi İşlem Şube Müdürü");
    expect(text).not.toContain("Danışman");
  });
});