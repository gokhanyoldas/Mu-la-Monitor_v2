import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildMediaDigest,
  buildMediaMonitoringEmail,
  buildMediaMonitoringTelegramHtml,
  clusterMediaItems,
  deduplicateMediaItems,
  renderMediaDigestText,
  renderMediaDigestSectionsHtml,
  renderMediaDigestSectionsText,
  sanitizeMediaItems,
} from "../../scripts/mediaDigestEngine.mjs";
import {
  HIGH_SIGNAL_TOPICS,
  INSTITUTIONS,
  MEDIA_WATCHLIST,
  PUBLIC_PROTOCOL_ROLES,
  VERIFIED_PROTOCOL_OFFICIALS,
  classifyMediaItem,
  extractMagnitudes,
  extractQuakeCoordinates,
  cleanMediaText,
  isForeignOrOutOfRangeQuake,
  isInternalCollectorSource,
} from "../../scripts/mediaWatchlist.mjs";
import {
  fetchOpenSourceRssFallback,
  readExtraRssFeeds,
} from "../../scripts/agent-collect.mjs";
import { buildAgentTelegramDigestHtml } from "../../scripts/agent-format.mjs";
import { buildNewsletterEmailContent } from "../../api/_lib/newsletterMailer.mjs";

const NOW = new Date("2026-12-19T10:00:00Z");
const SECTION_TITLES = [
  "Acil Saha & Deprem",
  "Kurum & Protokol",
  "Vatandaş Sesi & Şikâyetler",
  "İlan, Duyuru & Kültür",
];

const QUAKE_ITEMS = [
  {
    title: "Datça açıklarında 4,2 büyüklüğünde deprem kaydedildi",
    summary: "AFAD verisine göre sarsıntı kıyı bölgesinde hissedildi.",
    url: "https://example.com/afad-datca-42",
    source: "AFAD",
    platform: "rss_fallback",
    published_at: "2026-12-19T09:00:00Z",
  },
  {
    title: "M 4.3 - 10 km NE of Datça, Turkey",
    summary: "USGS ocean ridge event ürünleri.",
    url: "https://example.com/usgs-datca-43",
    source: "USGS",
    platform: "rss_fallback",
    published_at: "2026-12-19T09:10:00Z",
  },
  {
    title: "Astypalaya açıklarında 4,4 büyüklüğünde deprem",
    summary: "Yerel basın, depremin Datça-Astypalaya alanında hissedildiğini aktardı.",
    url: "https://example.com/local-astypalaya-44",
    source: "Yerel Basın",
    platform: "web_grounding",
    published_at: "2026-12-19T09:20:00Z",
  },
];

const MIXED_ITEMS = [
  ...QUAKE_ITEMS,
  {
    title: "Ula 48-10 otobüs ücreti",
    summary: "Vatandaşlar fazla ücret ödediğini ve duruş yapıldığını belirtiyor.",
    url: "https://example.com/ula-48-10-ucreti",
    source: "Twitter",
    platform: "twitter",
    sentiment: "negative",
    published_at: "2026-12-19T09:30:00Z",
  },
  {
    title: "Personel alımı",
    summary: "Büyükşehir Belediyesi personel alımı ilan yayınladı.",
    url: "https://example.com/personel-alimi",
    source: "Muğla Büyükşehir Belediyesi",
    platform: "web_grounding",
    published_at: "2026-12-19T09:40:00Z",
  },
  {
    title: "Büyükşehir atama",
    summary: "Yeni atama kararı protokol listesinde işlendi.",
    url: "https://example.com/buyuksehir-atama",
    source: "Muğla Valiliği",
    platform: "web_grounding",
    published_at: "2026-12-19T09:50:00Z",
  },
];

afterEach(() => {
  vi.restoreAllMocks();
  delete process.env.EXTRA_RSS_FEEDS;
});

describe("Medya izleme: deterministik dedup / kümeleme", () => {
  it("3 kopyalanan Datça/Astypalaya deprem kaydını 1 öğe ve 3 kaynak linki birleştirir", () => {
    const digest = buildMediaDigest({ items: QUAKE_ITEMS, now: NOW });

    expect(digest.items).toHaveLength(1);
    const quake = digest.items[0];
    expect(quake.section).toBe("acil_saha_deprem");
    expect(quake.title).toBe(
      "Datça açıklarında 4,2–4,4 büyüklüğünde deprem (3 kaynak)"
    );
    expect(quake.sourceCount).toBe(3);
    expect(quake.sources).toHaveLength(3);
    expect(quake.sources.map((source) => source.url)).toEqual(
      expect.arrayContaining([
        "https://example.com/afad-datca-42",
        "https://example.com/usgs-datca-43",
        "https://example.com/local-astypalaya-44",
      ])
    );
    expect(quake.magnitudes).toEqual([4.2, 4.3, 4.4]);
    expect(digest.counts.duplicatesMerged).toBe(2);
    expect(digest.counts.total).toBe(1);
  });

  it("24 saatten eski aynı depremi yeni kayıtla birleştirmez", () => {
    const oldQuake = {
      ...QUAKE_ITEMS[0],
      title: "Datça açıklarında 4,2 büyüklüğünde deprem (arkı şeridi)",
      url: "https://example.com/old-datca-42",
      published_at: "2026-12-18T08:00:00Z", // ~26 saat önce
    };
    const digest = buildMediaDigest({ items: [...QUAKE_ITEMS, oldQuake], now: NOW });

    expect(digest.items).toHaveLength(2);
    expect(digest.counts.duplicatesMerged).toBe(2);
  });

  it("clusterMediaItems ve deduplicateMediaItems aynı sonucu verir", () => {
    const clustered = clusterMediaItems(QUAKE_ITEMS, { now: NOW });
    const deduped = deduplicateMediaItems(QUAKE_ITEMS, { now: NOW });

    expect(clustered).toHaveLength(1);
    expect(deduped).toHaveLength(1);
    expect(deduped[0].title).toBe(clustered[0].title);
    expect(deduped[0].sources).toHaveLength(3);
  });

  it("farklı büyüklükteki depremleri yanlışlıkla birleştirmez", () => {
    const digest = buildMediaDigest({
      items: [
        ...QUAKE_ITEMS,
        {
          title: "Datça açıklarında M 6.1 güçlü deprem",
          url: "https://example.com/datca-61",
          source: "AFAD",
          platform: "rss_fallback",
          published_at: "2026-12-19T09:25:00Z",
        },
      ],
      now: NOW,
    });

    expect(digest.items).toHaveLength(2);
    expect(digest.items.some((item) => item.magnitudes.includes(6.1))).toBe(true);
  });
});

describe("Medya izleme: sınıflandırma (bölüm / kanal / ton)", () => {
  it("Ula 48-10 otobüs ücreti Vatandaş Sesi & Şikâyetler bölümüne, Sosyal Medya + Eleştiri/Şikâyet tonuna gider", () => {
    const classification = classifyMediaItem({
      title: "Ula 48-10 otobüs ücreti",
      summary: "Vatandaşlar fazla ücret ödediğini belirtiyor.",
      source: "Twitter",
      platform: "twitter",
      sentiment: "negative",
      url: "https://example.com/ula-48-10-ucreti",
    });

    expect(classification.section).toBe("vatandas_sesi");
    expect(classification.channel).toBe("Sosyal Medya");
    expect(classification.tone).toBe("Eleştiri / Şikâyet");
  });

  it("Personel alımı İlan, Duyuru & Kültür bölümüne gider", () => {
    const classification = classifyMediaItem({
      title: "Personel alımı",
      summary: "Büyükşehir Belediyesi personel alımı ilan yayınladı.",
      source: "Muğla Büyükşehir Belediyesi",
      platform: "web_grounding",
      url: "https://example.com/personel-alimi",
    });

    expect(classification.section).toBe("ilan_duyuru_kultur");
    expect(classification.hiring).toBe(true);
  });

  it("Büyükşehir atama Kurum & Protokol bölümüne gider", () => {
    const classification = classifyMediaItem({
      title: "Büyükşehir atama",
      summary: "Yeni atama kararı protokol listesinde işlendi.",
      source: "Muğla Valiliği",
      platform: "web_grounding",
      url: "https://example.com/buyuksehir-atama",
    });

    expect(classification.section).toBe("kurum_protokol");
    expect(classification.appointment).toBe(true);
  });

  it("resmî kaynaklar Resmi Duyuru, forumlar Şikâyet / Forum kanalına ayrışır", () => {
    expect(
      classifyMediaItem({
        title: "Planlı su kesintisi duyurusu",
        source: "MUSKİ",
        platform: "web_grounding",
        url: "https://www.muski.gov.tr/duyuru",
      }).channel
    ).toBe("Resmi Duyuru");

    expect(
      classifyMediaItem({
        title: "Forumda otobüs minibüs ücreti tartışması",
        source: "Kullanıcı",
        platform: "eksisozluk",
        url: "https://forum.example.com/thread/1",
      }).channel
    ).toBe("Şikâyet / Forum");
  });

  it("büyüklük Türkçe ondalık ve aralık biçiminde ayrılır", () => {
    expect(extractMagnitudes("M 4.2 - 10 km NE of Datça, Turkey")).toEqual([4.2]);
    expect(extractMagnitudes("4,2–4,6 büyüklüğünde deprem")).toEqual([4.2, 4.6]);
    expect(extractMagnitudes("10 km uzaklıkta 4,3 büyüklüğünde sarsıntı")).toEqual([4.3]);
  });
});

describe("Medya izleme: 4-bölümlük e-posta (HTML + plain text) ve Telegram", () => {
  it("dolu bölümler HTML ve düz metinde 4 başlıkla, boş bölümler gizlenerek render edilir", () => {
    const digest = buildMediaDigest({ items: MIXED_ITEMS, now: NOW });
    const email = buildMediaMonitoringEmail({
      items: MIXED_ITEMS,
      now: NOW,
      siteUrl: "https://muglamonitor.example.com",
    });
    const telegram = buildMediaMonitoringTelegramHtml({
      items: MIXED_ITEMS,
      now: NOW,
      siteUrl: "https://muglamonitor.example.com",
    });
    const text = renderMediaDigestText(digest, {
      now: NOW,
      siteUrl: "https://muglamonitor.example.com",
    });

    expect(digest.counts.total).toBe(4);
    expect(digest.counts.duplicatesMerged).toBe(2);

    for (const title of SECTION_TITLES) {
      const htmlTitle = title.replace(/&/g, "&amp;");
      expect(email.html).toContain(htmlTitle);
      expect(email.text).toContain(title);
      expect(telegram).toContain(htmlTitle);
      expect(text).toContain(title);
    }

    // 3 kaynaklı deprem kartında üç link de HTML ve Telegram'da bulunur.
    for (const url of [
      "https://example.com/afad-datca-42",
      "https://example.com/usgs-datca-43",
      "https://example.com/local-astypalaya-44",
    ]) {
      expect(email.html).toContain(url);
      expect(telegram).toContain(url);
      expect(text).toContain(url);
    }

    // Kanal/ton etiketleri vatandaşın okuyabileceği biçimde yer alır.
    expect(email.text).toContain("Kanal: Sosyal Medya");
    expect(email.text).toContain("Ton: Eleştiri / Şikâyet");
    expect(text).toContain("3 kaynak");
  });

  it("tek gerçek acil kayıt varsa boş Kurum/İlan bölümleri bültene girmez", () => {
    const digest = buildMediaDigest({ items: QUAKE_ITEMS, now: NOW });
    const text = renderMediaDigestText(digest, { now: NOW });
    const email = buildMediaMonitoringEmail({ items: QUAKE_ITEMS, now: NOW });

    expect(text).toContain("Acil Saha & Deprem");
    expect(text).not.toContain("Kurum & Protokol");
    expect(text).not.toContain("İlan, Duyuru & Kültür");
    expect(email.text).not.toContain("Kurum & Protokol");
    expect(email.html).not.toContain("Kurum &amp; Protokol");
  });

  it("ajan Telegram tarafında social_posts yoksa deprem alert'leri de 4-bölümlük moda geçer", () => {
    const html = buildAgentTelegramDigestHtml({
      now: NOW,
      alerts: QUAKE_ITEMS,
      siteUrl: "https://muglamonitor.example.com",
    });

    expect(html).toContain("Acil Saha &amp; Deprem");
    expect(html).toContain("Datça açıklarında 4,2–4,4 büyüklüğünde deprem (3 kaynak)");
    expect((html.match(/example\.com/g) || []).length).toBeGreaterThanOrEqual(3);
  });
});

describe("Medya izleme: izleme listesi kapsamı", () => {
  it("kurumlar, roller, yüksek sinyal konuları ve 13 ilçe tanımlandı", () => {
    const institutionLabels = INSTITUTIONS.map((item) => item.label);
    expect(institutionLabels).toEqual(
      expect.arrayContaining([
        "Muğla Büyükşehir Belediyesi",
        "MUSKİ",
        "MUTTAŞ",
        "ADM Elektrik",
        "Muğla Valiliği",
        "TMMOB",
      ])
    );

    const roleLabels = PUBLIC_PROTOCOL_ROLES.map((item) => item.label);
    expect(roleLabels).toEqual(
      expect.arrayContaining([
        "Muğla Valisi",
        "Büyükşehir Belediye Başkanı",
        "MUSKİ Genel Müdürü",
        "MUTTAŞ Genel Müdürü",
      ])
    );

    const topicIds = HIGH_SIGNAL_TOPICS.map((item) => item.id);
    expect(topicIds).toEqual(
      expect.arrayContaining([
        "deprem",
        "su_elektrik_kesintisi",
        "altyapi_kazi",
        "ulasim_ucreti",
        "personel_alimi",
        "ihale",
        "atama_protokol",
        "dava_cevre",
        "kultur_etkinlik",
        "bakim_onarim",
      ])
    );

    expect(MEDIA_WATCHLIST.districts).toHaveLength(13);
    expect(VERIFIED_PROTOCOL_OFFICIALS.length).toBeGreaterThan(0);
    expect(VERIFIED_PROTOCOL_OFFICIALS.every((o) => o.name && o.title)).toBe(true);
  });
});

describe("EXTRA_RSS_FEEDS isteğe bağlı besleme", () => {
  const EXTRA_FEED_XML = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
  <title>Talkwalker / Google Alerts ek feed'i</title>
  <link>https://feeds.example.com/muğla</link>
  <item>
    <title>Marmaris'te planlı otobüs seferi değişikliği</title>
    <link>https://feeds.example.com/item/1</link>
    <source>Talkwalker RSS</source>
    <pubDate>Tue, 08 Dec 2026 06:00:00 GMT</pubDate>
    <description>MUTTAŞ sefer düzenlemesi hakkında RSS beslemesi.</description>
  </item>
</channel></rss>`;

  it("EXTRA_RSS_FEEDS tanımıyken ek feed'e istek atmaz ve davranış bozulmaz", async () => {
    const previous = process.env.EXTRA_RSS_FEEDS;
    process.env.EXTRA_RSS_FEEDS = "";
    const fetchMock = vi.fn(async (url) => {
      if (String(url).includes("feeds.example.com")) {
        throw new Error(`bu çağrı yapırdı: ${url}`);
      }
      return { ok: false, status: 404, text: async () => "" };
    });

    const items = await fetchOpenSourceRssFallback(
      { districts: ["Muğla"] },
      fetchMock,
      new Date("2026-12-08T06:30:00Z")
    );

    expect(items).toEqual([]);
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("feeds.example.com"))).toBe(false);

    if (previous === undefined) delete process.env.EXTRA_RSS_FEEDS;
    else process.env.EXTRA_RSS_FEEDS = previous;
  });

  it("EXTRA_RSS_FEEDS girdisi ek feed olarak parse edilir ve URL'ler logda yer almaz", async () => {
    const previous = process.env.EXTRA_RSS_FEEDS;
    process.env.EXTRA_RSS_FEEDS =
      "https://feeds.example.com/muğla?token=secret, ftp://bad.example.com/feed, https://feeds.example.com/muğla?token=secret";
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const fetchMock = vi.fn(async (url) => {
      if (String(url).includes("feeds.example.com")) {
        return { ok: true, status: 200, text: async () => EXTRA_FEED_XML };
      }
      return { ok: false, status: 404, text: async () => "" };
    });

    const items = await fetchOpenSourceRssFallback(
      { districts: ["Muğla"] },
      fetchMock,
      new Date("2026-12-08T06:30:00Z")
    );

    expect(readExtraRssFeeds()).toEqual(["https://feeds.example.com/muğla?token=secret"]);
    expect(items.some((item) => String(item.raw_metadata?.origin).startsWith("extra_rss_feed:"))).toBe(true);
    expect(items.some((item) => item.content.includes("Marmaris'te planlı otobüs"))).toBe(true);

    const logs = [...warnSpy.mock.calls, ...errorSpy.mock.calls]
      .flat()
      .map((value) => String(value))
      .join("\n");
    expect(logs).not.toContain("feeds.example.com");
    expect(logs).not.toContain("token=secret");

    if (previous === undefined) delete process.env.EXTRA_RSS_FEEDS;
    else process.env.EXTRA_RSS_FEEDS = previous;
  });
});

describe("Canlı veri sanitization — PR #105 e-posta ekran görüntüsü", () => {
  const LIVE_QUAKE_CLUSTER = [
    {
      title: "Datça açıklarında 4,2 büyüklüğünde deprem",
      summary: "Sarsıntı.",
      url: "https://example.com/afad-datca-42",
      source: "AFAD",
      platform: "rss_fallback",
      published_at: "2026-12-19T09:04:00Z",
    },
    {
      title: "Menteşe ilçesinde 4,2 büyüklüğünde deprem",
      summary: "&nbsp;Yeni Alanya'da da hissedildi.",
      url: "https://example.com/mentese-42",
      source: "Menteşe Kaymakamlığı",
      platform: "web_grounding",
      published_at: "2026-12-19T09:05:00Z",
    },
    {
      title: "Datça 4.2 deprem",
      summary: "Sentez kaydı.",
      url: "https://example.com/internal-42",
      source: "autonomous-intel-agent",
      platform: "internal_collector",
      published_at: "2026-12-19T09:06:00Z",
    },
  ];

  const LIVE_DIRTY_AND_CLEAN = [
    {
      title: "Şehir Ağı Diyagramı",
      content: '{"tabKey":"diyagram","title":"Şehir Ağı Diyagramı","series":[1,2,3]}',
      source: "Dashboard",
      platform: "internal",
      published_at: "2026-12-19T09:00:00Z",
    },
    {
      title: "M 2.5 - 14 km SW of Hope, Alaska",
      summary: "USGS earthquake report.",
      url: "https://example.com/alaska",
      source: "USGS",
      platform: "rss_fallback",
      published_at: "2026-12-19T09:01:00Z",
    },
    {
      title: "M 2.6 - 17 km S of Rancho Palos Verdes, CA",
      summary: "USGS earthquake report.",
      url: "https://example.com/ranchos",
      source: "USGS",
      platform: "rss_fallback",
      published_at: "2026-12-19T09:02:00Z",
    },
    {
      title: "Ani yoğunluk sıçraması: infrastructure_transport — Bodrum",
      summary: "Spike Scanner anomaly",
      source: "Spike Scanner",
      platform: "internal_scanner",
      published_at: "2026-12-19T09:03:00Z",
    },
    ...LIVE_QUAKE_CLUSTER,
    {
      title: "Seydikemer'de MUSKİ Hatıra Ormanı",
      summary: "Orman temizlik ve ağaç dikme faaliyeti.",
      url: "https://example.com/ormani",
      source: "MUSKİ",
      platform: "web_grounding",
      published_at: "2026-12-19T09:07:00Z",
    },
    {
      title: "Ula 48-10 otobüs ücreti",
      summary: "Vatandaşlar fazla ücret ödediğini belirtiyor.",
      url: "https://example.com/ula",
      source: "Twitter",
      platform: "twitter",
      sentiment: "negative",
      published_at: "2026-12-19T09:08:00Z",
    },
    {
      title: "Muğla'da LİDEA Girişim Programı",
      summary: "Küçük girişimler için eğitim programı.",
      url: "https://example.com/lidea",
      source: "Muğla Büyükşehir Belediyesi",
      platform: "web_grounding",
      published_at: "2026-12-19T09:09:00Z",
    },
  ];

  it("dashboard JSON snapshot'ı, yabancı depremler ve Spike Scanner alert'leri sessizce elenir; temiz öğeler teslim edilir", () => {
    const digest = buildMediaDigest({ items: LIVE_DIRTY_AND_CLEAN, now: NOW });

    expect(digest.counts.total).toBe(4); // 1 deprem kümesi + 3 gerçek vatandaş öğesi
    expect(digest.items.some((item) => /Şehir Ağı Diyagramı|tabKey/.test(item.title))).toBe(false);
    expect(digest.items.some((item) => /Alaska|Rancho Palos Verdes/.test(item.title))).toBe(false);
    expect(digest.items.some((item) => /Spike Scanner|yoğunluk sıçraması/.test(item.title))).toBe(false);

    const email = buildMediaMonitoringEmail({
      items: LIVE_DIRTY_AND_CLEAN,
      now: NOW,
      siteUrl: "https://muglamonitor.example.com",
    });
    const forbidden = ["tabKey", "Alaska", "Rancho", "Spike Scanner", "yoğunluk sıçraması", "autonomous-intel-agent", "&nbsp;", "\u00ad"];
    for (const value of forbidden) {
      expect(email.text, `plain textte:${value}`).not.toContain(value);
      expect(email.html, `HTML'de:${value}`).not.toContain(value);
    }

    const quake = digest.items.find((item) => item.section === "acil_saha_deprem");
    expect(quake).toBeDefined();
    expect(quake.title).toBe("Datça açıklarında 4,2 büyüklüğünde deprem (2 kaynak)");
    expect(quake.tone).toBe("Bilgi");
    expect(quake.sources.map((source) => source.source)).not.toContain("autonomous-intel-agent");

    const ula = digest.items.find((item) => item.title.includes("Ula 48-10"));
    expect(ula).toBeDefined();
    expect(ula.section).toBe("vatandas_sesi");
    expect(ula.tone).toBe("Eleştiri / Şikâyet");
    expect(ula.channel).toBe("Sosyal Medya");

    for (const title of ["Seydikemer'de MUSKİ Hatıra Ormanı", "Ula 48-10 otobüs ücreti", "Muğla'da LİDEA Girişim Programı"]) {
      expect(email.text).toContain(title);
    }
  });

  it("yabancı/bounds dışı deprem metinleri ve koordinatları doğrudan reddedilir", () => {
    expect(isForeignOrOutOfRangeQuake("M 2.5 - 14 km SW of Hope, Alaska")).toBe(true);
    expect(isForeignOrOutOfRangeQuake("M 2.6 - 17 km S of Rancho Palos Verdes, CA")).toBe(true);
    expect(isForeignOrOutOfRangeQuake("M 3.0 deprem — latitude 40.7, longitude 74.0")).toBe(true);
    expect(isForeignOrOutOfRangeQuake("Datça açıklarında 4,2 deprem")).toBe(false);

    expect(extractQuakeCoordinates("latitude 36.7, longitude 28.7")).toEqual({ lat: 36.7, lon: 28.7 });
    expect(extractQuakeCoordinates("36.7N 28.7E")).toEqual({ lat: 36.7, lon: 28.7 });
    expect(extractQuakeCoordinates("M 4.2 büyüklüğünde deprem")).toBeNull();
  });

  it("Datça/Menteşe 4,2 varyantları + &nbsp;Yeni Alanya tek karta birleşir; internal etiket gizlenir, ton Bilgi ve &nbsp; kalmaz", () => {
    const digest = buildMediaDigest({ items: LIVE_QUAKE_CLUSTER, now: NOW });
    expect(digest.items).toHaveLength(1);

    const card = digest.items[0];
    expect(card.title).toBe("Datça açıklarında 4,2 büyüklüğünde deprem (2 kaynak)");
    expect(card.tone).toBe("Bilgi");
    expect(card.sources.map((source) => source.source)).not.toContain("autonomous-intel-agent");
    expect(card.sources.map((source) => source.source)).toEqual(
      expect.arrayContaining(["AFAD", "Menteşe Kaymakamlığı"])
    );

    const email = buildMediaMonitoringEmail({
      items: LIVE_QUAKE_CLUSTER,
      now: NOW,
      siteUrl: "https://muglamonitor.example.com",
    });
    expect(email.text).not.toContain("&nbsp;");
    expect(email.text).not.toContain("\u00ad");
    expect(email.html).not.toContain("&nbsp;");
    // Entity çözümü: "Yeni Alanya" görünür, "&nbsp;"/soft hyphen kalmaz.
    expect(email.text).toContain("Yeni Alanya");
    expect(email.text).toContain("4,2 büyüklüğünde deprem");
  });

  it("gerçek vatandaş öğeleri (MUSKİ Ormanı, Ula ücreti, LİDEA) temiz şekilde teslim edilir", () => {
    const civic = [
      {
        title: "Seydikemer'de MUSKİ Hatıra Ormanı",
        summary: "Orman temizlik ve ağaç dikme faaliyeti.",
        url: "https://example.com/ormani",
        source: "MUSKİ",
        platform: "web_grounding",
        published_at: "2026-12-19T09:07:00Z",
      },
      {
        title: "Ula 48-10 otobüs ücreti",
        summary: "Vatandaşlar fazla ücret ödediğini belirtiyor.",
        url: "https://example.com/ula",
        source: "Twitter",
        platform: "twitter",
        sentiment: "negative",
        published_at: "2026-12-19T09:08:00Z",
      },
      {
        title: "Muğla'da LİDEA Girişim Programı",
        summary: "Küçük girişimler için eğitim programı.",
        url: "https://example.com/lidea",
        source: "Muğla Büyükşehir Belediyesi",
        platform: "web_grounding",
        published_at: "2026-12-19T09:09:00Z",
      },
    ];

    const digest = buildMediaDigest({ items: civic, now: NOW });
    expect(digest.items).toHaveLength(3);
    const ula = digest.items.find((item) => item.title.includes("Ula 48-10"));
    expect(ula.section).toBe("vatandas_sesi");
    expect(ula.tone).toBe("Eleştiri / Şikâyet");

    const email = buildMediaMonitoringEmail({ items: civic, now: NOW });
    for (const title of civic.map((item) => item.title)) {
      expect(email.text).toContain(title);
    }
    expect(email.text).not.toContain("&nbsp;");
    expect(email.html).not.toContain("&nbsp;");
  });

  it("e-posta bölüm en fazla 5, Telegram bölüm en fazla 3 öge gösterir (ve kalanı 'daha' notuyla bildirir)", () => {
    const seven = [
      { title: "Bodrumda su boru patlaması", summary: "Evler suya karıştı.", url: "https://example.com/1", source: "Twitter", platform: "twitter", sentiment: "negative", published_at: "2026-12-19T09:00:00Z" },
      { title: "Marmariste trafo arızası", summary: "Bölge elektrikliçe buş akımı kötücüktö.", url: "https://example.com/2", source: "MUSKİ", platform: "web_grounding", published_at: "2026-12-19T09:01:00Z" },
      { title: "Fethiyede yol kapanması", summary: "Yol bakımı işleri trafik yavaşlıyor.", url: "https://example.com/3", source: "Twitter", platform: "twitter", sentiment: "negative", published_at: "2026-12-19T09:02:00Z" },
      { title: "Datçada otobüs ücreti tartışması", summary: "Sefer ücretleri artırılması tartışılıyor.", url: "https://example.com/4", source: "Twitter", platform: "twitter", sentiment: "negative", published_at: "2026-12-19T09:03:00Z" },
      { title: "Milasta kaldırım tasfiyesi", summary: "Sokakta kaos meydana geldi.", url: "https://example.com/5", source: "Twitter", platform: "twitter", sentiment: "negative", published_at: "2026-12-19T09:04:00Z" },
      { title: "Ortacada elektrik kesintisi", summary: "Bir saat boyunca elektrik yoktu.", url: "https://example.com/6", source: "Twitter", platform: "twitter", sentiment: "negative", published_at: "2026-12-19T09:05:00Z" },
      { title: "Dalaman yol yapım trafiği kesiyor", summary: "İnşaat trafiği keseiyor.", url: "https://example.com/7", source: "Twitter", platform: "twitter", sentiment: "negative", published_at: "2026-12-19T09:06:00Z" },
    ];

    const digest = buildMediaDigest({ items: seven, now: NOW });
    expect(digest.counts.bySection.vatandas_sesi).toBe(7);

    const email = buildMediaMonitoringEmail({ items: seven, now: NOW, siteUrl: "https://muglamonitor.example.com" });
    expect(email.text).toContain("ve 2 daha");
    expect(email.text).not.toContain("Bodrumda su boru patlaması"); // en eskü bölümde kesilir
    expect(email.html).toContain("ve 2 daha");

    const telegram = buildMediaMonitoringTelegramHtml({ items: seven, now: NOW, siteUrl: "https://muglamonitor.example.com" });
    expect(telegram).toContain("ve 4 daha");
    expect(telegram).not.toContain("Bodrumda su boru patlaması");
    expect(telegram.length).toBeLessThanOrEqual(3900);
  });

  it("kirli/unparseable kayıt tek tek atılır ve bülten tamamlanır", () => {
    const throwing = {};
    Object.defineProperty(throwing, "title", {
      get() {
        throw new Error("boom should not leak");
      },
    });
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    const digest = buildMediaDigest({ items: [throwing, ...LIVE_QUAKE_CLUSTER], now: NOW });

    expect(digest.counts.total).toBe(1);
    expect(digest.items[0].title).toContain("4,2 büyüklüğünde deprem");
    const logs = warnSpy.mock.calls.flat().map((value) => String(value)).join("\n");
    expect(logs).toContain("Atılan kayıt");
    expect(logs).not.toContain("boom should not leak");
    warnSpy.mockRestore();
  });

  it("koordinat yoksa 'Muğla açıklarında' uydurulmaz", () => {
    const digest = buildMediaDigest({
      items: [
        {
          title: "M 4.0 büyüklüğünde deprem",
          summary: "Deprem girdisi.",
          url: "https://example.com/nolocation",
          source: "AFAD",
          platform: "rss_fallback",
          published_at: "2026-12-19T09:00:00Z",
        },
      ],
      now: NOW,
    });
    expect(digest.items).toHaveLength(1);
    expect(digest.items[0].title).toContain("4,0 büyüklüğünde deprem");
    expect(digest.items[0].title).not.toContain("Muğla açıklarında");
  });

  it("temiz yardımcılar: entity çözümü, internal etiket tanıma, koordinat ayrıştırma", () => {
    expect(cleanMediaText("&nbsp;Yeni&nbsp;Alanya &amp; &#39;x&#39;")).toBe("Yeni Alanya & 'x'");
    expect(isInternalCollectorSource("autonomous-intel-agent")).toBe(true);
    expect(isInternalCollectorSource("autonomous intel agent")).toBe(true);
    expect(isInternalCollectorSource("AFAD")).toBe(false);
    expect(extractQuakeCoordinates("latitude 36.7, longitude 28.7")).toEqual({ lat: 36.7, lon: 28.7 });
    expect(extractQuakeCoordinates("36.7N 28.7E")).toEqual({ lat: 36.7, lon: 28.7 });
  });

  it("sanitizeMediaItems ham listeyi kirli kayıtlardan arındırır", () => {
    const clean = sanitizeMediaItems([
      ...LIVE_QUAKE_CLUSTER,
      { title: "M 2.5 - 14 km SW of Hope, Alaska", source: "USGS" },
      { title: "Ani yoğunluk sıçraması: x", source: "Spike Scanner" },
      { title: "Temiz", content: "normal" },
    ]);
    expect(clean).toHaveLength(4); // 3 quake + 1 temiz
    expect(clean.some((item) => /Alaska|yoğunluk sıçraması/.test(`${item.title} ${item.content || ""}`))).toBe(false);
  });

  it("ajan e-posta/Telegram yolu kirli + temiz social_posts ile temiz bülten üretir", () => {
    const socialPosts = LIVE_DIRTY_AND_CLEAN;
    const forbidden = ["tabKey", "Alaska", "Rancho", "Spike Scanner", "yoğunluk sıçraması", "autonomous-intel-agent", "&nbsp;", "\u00ad"];

    const telegram = buildAgentTelegramDigestHtml({
      now: NOW,
      socialPosts,
      siteUrl: "https://muglamonitor.example.com",
    });
    for (const value of forbidden) expect(telegram).not.toContain(value);
    expect(telegram).toContain("Datça açıklarında 4,2 büyüklüğünde deprem");
    expect(telegram).toContain("Ula 48-10 otobüs ücreti");
    expect(telegram).toContain("Seydikemer'de MUSKİ Hatıra Ormanı");

    const email = buildNewsletterEmailContent({
      now: NOW,
      socialPosts,
      siteUrl: "https://muglamonitor.example.com",
    });
    for (const value of forbidden) {
      expect(email.text, `e-posta plain:${value}`).not.toContain(value);
      expect(email.html, `e-posta html:${value}`).not.toContain(value);
    }
    expect(email.text).toContain("Datça açıklarında 4,2 büyüklüğünde deprem");
    expect(email.text).toContain("Ula 48-10 otobüs ücreti");
    expect(email.text).toContain("Muğla'da LİDEA Girişim Programı");
  });
});
