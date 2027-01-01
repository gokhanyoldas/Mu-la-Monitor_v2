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
  sanitizeHeadline,
  sanitizeSummary,
  cleanPublisherLabel,
  stripRepeatedTitleHalf,
} from "../../scripts/mediaText.mjs";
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
  hasMuglaSouthAegeanQuakePlace,
  isInternalCollectorSource,
  isNonGeographicDeepLevelNoise,
  isRedundantSummary,
  isUnrelatedMemeOrTechNoise,
} from "../../scripts/mediaWatchlist.mjs";
import {
  fetchOpenSourceRssFallback,
  readExtraRssFeeds,
} from "../../scripts/agent-collect.mjs";
import { buildAgentTelegramDigestHtml } from "../../scripts/agent-format.mjs";
import { buildNewsletterEmailContent } from "../../api/_lib/newsletterMailer.mjs";
import { countVerifiedDigestItems } from "../../api/_lib/newsletterMailer.mjs";
import { countVerifiedDigestItemsTelegram } from "../../api/_lib/telegramDigestFormatter.mjs";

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
  it("4-bölümlük yerine düz Google Alerts akışı üretir (bölüm başlığı yok)", () => {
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
      expect(email.html).not.toContain(htmlTitle);
      expect(email.text).not.toContain(title);
      expect(telegram).not.toContain(htmlTitle);
      expect(text).not.toContain(title);
    }

    // Beyaz zemin + mavi tıklanabilir başlık linkleri + ince ayırıcı.
    expect(email.html).toContain("background-color:#ffffff");
    expect(email.html).toContain("color:#1a0dab");
    expect(email.html).toContain("#e5e7eb");
    const headlineLinks = email.html.match(/<a href="https:\/\/example\.com\//g) || [];
    expect(headlineLinks.length).toBeGreaterThanOrEqual(1);

    // 3 kaynaklı deprem kartında yalnızca başlık/tek temsilci linki ve en fazla
    // 3 yayıncı adı link olarak görünür; ham URL metni basılmaz.
    const visibleHtml = email.html.replace(/<[^>]+>/g, " ");
    for (const url of [
      "https://example.com/afad-datca-42",
      "https://example.com/usgs-datca-43",
      "https://example.com/local-astypalaya-44",
    ]) {
      expect(visibleHtml).not.toContain(url);
    }
    for (const publisher of ["AFAD", "USGS", "Yerel Basın"]) {
      expect(email.html).toContain(`>${publisher}</a>`);
    }
    expect(text).not.toContain("https://example.com/");
    expect(telegram).toContain("3 kaynak");
    expect(
      [
        "https://example.com/afad-datca-42",
        "https://example.com/usgs-datca-43",
        "https://example.com/local-astypalaya-44",
      ].filter((url) => telegram.includes(url))
    ).toHaveLength(3);

    // Meta satırı: DD MMM HH:MM · ilçe · domain.
    expect(email.text).toMatch(/\d{2} [A-Za-z]{3} \d{2}:\d{2} · (Bodrum|Datça|Dalaman|Fethiye|Kavaklıdere|Köyceğiz|Marmaris|Menteşe|Milas|Ortaca|Seydikemer|Ula|Yatağan) · example\.com/);
    expect(text).toContain("3 kaynak");
  });

  it("tek gerçek acil kayıt varsa boş Kurum/İlan başlıkları bültene girmez", () => {
    const digest = buildMediaDigest({ items: QUAKE_ITEMS, now: NOW });
    const text = renderMediaDigestText(digest, { now: NOW });
    const email = buildMediaMonitoringEmail({ items: QUAKE_ITEMS, now: NOW });

    expect(text).toContain("Datça açıklarında 4,2–4,4 büyüklüğünde deprem (3 kaynak)");
    expect(text).not.toContain("Kurum & Protokol");
    expect(text).not.toContain("Vatandaş Sesi & Şikâyetler");
    expect(email.text).not.toContain("Kurum & Protokol");
    expect(email.text).not.toContain("Vatandaş Sesi & Şikâyetler");
    expect(email.html).not.toContain("Kurum &amp; Protokol");
    expect(email.html).not.toContain("Vatandaş Sesi &amp; Şikâyetler");
  });

  it("ajan Telegram tarafında social_posts yoksa deprem alert'leri de 4-bölümlük moda geçer", () => {
    const html = buildAgentTelegramDigestHtml({
      now: NOW,
      alerts: QUAKE_ITEMS,
      siteUrl: "https://muglamonitor.example.com",
    });

    expect(html).not.toContain("Acil Saha");
    expect(html).toContain("Datça açıklarında 4,2–4,4 büyüklüğünde deprem (3 kaynak)");
    expect(html).toContain("3 kaynak");
    expect(html).toContain("https://example.com/afad-datca-42");
    expect(html).toContain("https://example.com/usgs-datca-43");
    expect(html).toContain("https://example.com/local-astypalaya-44");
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
    expect(email.text).toContain("Dalaman yol yapım trafiği kesiyor");
    expect(email.text).not.toContain("ve 2 daha");
    expect(email.html).not.toContain("ve 2 daha");

    const telegram = buildMediaMonitoringTelegramHtml({ items: seven, now: NOW, siteUrl: "https://muglamonitor.example.com" });
    expect(telegram).toContain("Dalaman yol yapım trafiği kesiyor");
    expect(telegram).not.toContain("ve 4 daha");
    expect(telegram.length).toBeLessThanOrEqual(4096);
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

  it("koordinat yoksa Muğla/Güney Ege yer adı olmayan deprem elenir; Datça korunur", () => {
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
        {
          title: "Datça açıklarında 4,0 büyüklüğünde deprem",
          summary: "Sarsıntı.",
          url: "https://example.com/datca-40",
          source: "AFAD",
          platform: "rss_fallback",
          published_at: "2026-12-19T09:01:00Z",
        },
      ],
      now: NOW,
    });
    expect(digest.items).toHaveLength(1);
    expect(digest.items[0].title).toContain("Datça");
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

describe("16:54 canlı veri kalitesi — strict coğrafya, aynı gün birleştirme, gürültü ve ton", () => {
  const SITE = "https://muglamonitor.example.com";
  const item = (overrides = {}) => ({
    title: "",
    summary: "",
    url: "https://example.com/item",
    source: "Yerel Basın",
    platform: "web_grounding",
    published_at: "2026-12-19T16:54:00Z",
    ...overrides,
  });

  it("Location:...degS/degE koordinatları ayrıştırılır ve Kimbe/Papua New Guinea depremi elenir", () => {
    expect(extractQuakeCoordinates("Location:6.1818degS;151.540degE")).toEqual({ lat: -6.1818, lon: 151.54 });
    const kimbe = item({
      title: "M 4.5 - 170 km ESE of Kimbe, Papua New Guinea Location:6.1818degS;151.540degE",
      summary: "USGS earthquake report.",
      source: "USGS",
      platform: "rss_fallback",
    });
    const datça = item({
      title: "Datça açıklarında 4,2 büyüklüğünde deprem",
      summary: "Sarsıntı kıyı bölgesinde hissedildi.",
      url: "https://example.com/datca-keep",
      source: "AFAD",
    });
    const digest = buildMediaDigest({ items: [kimbe, datça], now: NOW });
    expect(digest.items.some((entry) => /Kimbe|Papua/.test(entry.title))).toBe(false);
    expect(digest.items).toHaveLength(1);
    expect(digest.items[0].title).toContain("Datça");
  });

  it("bodrum katı/dip nokta anekdotu coğrafi olay sayılmadan elenir", () => {
    const meme = item({
      title: "2025'te dip noktaya ulaştığımı düşünüyordum, 2026'da dip noktanın altında bir bodrum katı daha olduğunu keşfettim.",
      summary: "Bir tarih anekdotu.",
      source: "Kullanici",
      platform: "twitter",
    });
    const civic = item({
      title: "Ula 48-10 otobüs ücreti",
      summary: "Vatandaşlar fazla ücret ödediğini belirtiyor.",
      source: "Twitter",
      platform: "twitter",
      sentiment: "negative",
    });
    const digest = buildMediaDigest({ items: [meme, civic], now: NOW });
    expect(digest.items.some((entry) => /dip nokta|bodrum katı/i.test(entry.title))).toBe(false);
    expect(digest.items).toHaveLength(1);
    expect(digest.items[0].title).toContain("Ula 48-10");
  });

  it("Huawei/iPhone/Samsung spam'i Muğla kurumu/ilçe bağlamı yoksa elenir", () => {
    const spam = [
      item({ title: "Huawei Pura X Max 2 katlanma izini azaltabilir", summary: "Yeni telefon özelliği.", source: "Teknoloji Blogu" }),
      item({ title: "iPhone 17 Pro Max fiyatı düşürüldü", summary: "Süpermarket fiyatı.", source: "Teknoloji Blogu" }),
      item({ title: "Samsung Galaxy S25 tanıtımı", summary: "Teşhir duyurusu.", source: "Tech Magazine" }),
    ];
    const civic = item({
      title: "Ula 48-10 otobüs ücreti",
      summary: "Vatandaşlar fazla ücret ödediğini belirtiyor.",
      source: "Twitter",
      platform: "twitter",
      sentiment: "negative",
    });
    const digest = buildMediaDigest({ items: [...spam, civic], now: NOW });
    expect(digest.items.some((entry) => /Huawei|iPhone|Samsung/.test(entry.title))).toBe(false);
    expect(digest.items).toHaveLength(1);

    const institutional = item({
      title: "Muğla Büyükşehir Belediyesi Huawei Pura X için ekran koruyucu broşürü",
      summary: "Belediye dijital hizmet broşürü.",
      source: "Muğla Büyükşehir Belediyesi",
    });
    expect(isUnrelatedMemeOrTechNoise(`${institutional.title} ${institutional.summary}`)).toBe(false);
    expect(buildMediaDigest({ items: [institutional], now: NOW }).items).toHaveLength(1);
  });

  it("iki Milli Gazete/Milliyet Datça 4,2 kartı aynı gün tek karta birleşir ve ton Bilgi'dir", () => {
    const milliGazete = item({
      title: "Datça açıklarında 4,2 büyüklüğünde deprem (6 kaynak)",
      summary: "AFAD verisine göre sarsıntı kıyı bölgesinde hissedildi. 6 kaynak aynı olayı bildiriyor.",
      url: "https://example.com/milli-gazete-datca-42",
      source: "Milli Gazete",
      published_at: "2026-12-19T16:50:00Z",
    });
    const milliyet = item({
      title: "Datça açıklarında 4,2 büyüklüğünde deprem (6 kaynak)",
      summary: "Deprem 6.1818 kuzey, 151.540 doğu kesiminde oldu. 6 kaynak.",
      url: "https://example.com/milliyet-datca-42",
      source: "Milliyet",
      published_at: "2026-12-19T17:10:00Z",
    });
    const digest = buildMediaDigest({ items: [milliGazete, milliyet], now: NOW });
    expect(digest.items).toHaveLength(1);
    const quake = digest.items[0];
    expect(quake.title).toBe("Datça açıklarında 4,2 büyüklüğünde deprem (2 kaynak)");
    expect(quake.tone).toBe("Bilgi");
    expect(quake.magnitudes).toEqual([4.2]);
    expect(quake.sources.map((source) => source.source).sort()).toEqual(["Milli Gazete", "Milliyet"]);
  });

  it("Acil Saha tonu: ihmal/yetersiz/tepki/gecikme/skandal varsa Eleştiri, yoksa Bilgi", () => {
    const criticized = classifyMediaItem({ title: "Depremde ihmal edildi", summary: "Yardım gecikti.", source: "AFAD" });
    expect(criticized.section).toBe("acil_saha_deprem");
    expect(criticized.tone).toBe("Eleştiri / Şikâyet");

    const delayed = classifyMediaItem({ title: "Depremde gecikme yaşandı", summary: "Ekip geç ulaştı.", source: "AFAD" });
    expect(delayed.tone).toBe("Eleştiri / Şikâyet");

    const neutral = classifyMediaItem({ title: "Deprem sonrası soruşturma başladı", summary: "AFAD açıkladı.", source: "AFAD" });
    expect(neutral.section).toBe("acil_saha_deprem");
    expect(neutral.tone).toBe("Bilgi");
  });

  it("Kurum & Protokol yalnızca kurum/protokol konusuysa kullanılır; generic spor/teknik orada doldurulmaz", () => {
    expect(classifyMediaItem({ title: "Muğla'da futbol maçı", summary: "Spor takvimi.", source: "Hub" }).section).not.toBe("kurum_protokol");
    expect(classifyMediaItem({ title: "Samsung Galaxy S25 tanıtımı", summary: "Teşhir.", source: "Tech" }).section).not.toBe("kurum_protokol");
    expect(isUnrelatedMemeOrTechNoise("Samsung Galaxy S25 tanıtımı")).toBe(true);
    expect(isUnrelatedMemeOrTechNoise("Muğla Büyükşehir Belediyesi Huawei Pura X broşürü")).toBe(false);
  });

  it("bölüm cap'i e-posta 5 / Telegram 3 ile uygulanır; ...ve 80 daha üretilmez", () => {
    const institutions = INSTITUTIONS.slice(0, 12).map((entry) => entry.label);
    const topics = [
      "ihalesi",
      "ataması",
      "protokol değişikliği",
      "kararnamesi",
      "davası",
      "valiliği görevleri",
      "müdür atanması",
      "başkan seçimi",
      "teklif değerlendirmesi",
      "protokol imzası",
      "kararname ilanı",
      "müdür değişikliği",
    ];
    const kurumItems = institutions.map((label, index) =>
      item({
        title: `${label} ${topics[index]} ${index + 1}`,
        summary: `${label} ${topics[index]} duyurusu.`,
        source: label,
        published_at: `2026-12-19T10:${String(index).padStart(2, "0")}:00Z`,
      })
    );
    const digest = buildMediaDigest({ items: kurumItems, now: NOW });
    expect(digest.counts.bySection.kurum_protokol).toBe(12);

    const email = buildMediaMonitoringEmail({ items: kurumItems, now: NOW, siteUrl: SITE });
    const telegram = buildMediaMonitoringTelegramHtml({ items: kurumItems, now: NOW, siteUrl: SITE });
    expect(email.text).not.toContain("ve 7 daha");
    expect(telegram).not.toContain("ve 9 daha");
    expect(telegram.length).toBeLessThanOrEqual(4096);
    expect(email.text).toContain("ihalesi 1");
    expect(email.text).toContain("müdür değişikliği 12");
  });

  it("başlık ile özeti birebir aynı olan kartta özet satırı tekrarlanmaz", () => {
    const duplicate = item({
      title: "Atık malzemeler Marmaris'te sanat eserine dönüştü",
      summary: "Atık malzemeler Marmaris'te sanat eserine dönüştü",
      source: "Yerel Basın",
    });
    expect(isRedundantSummary(duplicate.title, duplicate.summary, duplicate.source)).toBe(true);
    const digest = buildMediaDigest({ items: [duplicate], now: NOW });
    expect(digest.items).toHaveLength(1);

    const email = buildMediaMonitoringEmail({ items: [duplicate], now: NOW, siteUrl: SITE });
    const telegram = buildMediaMonitoringTelegramHtml({ items: [duplicate], now: NOW, siteUrl: SITE });
    const occurrences = (text) => (text.match(/Atık malzemeler Marmaris'te sanat eserine dönüştü/g) || []).length;
    expect(occurrences(email.text)).toBe(1);
    expect(occurrences(telegram)).toBe(1);
  });

  it("aynı gün farklı Muğla ilçelerindeki 4,2 depremler aynı bölge anahtarıyla birleşir", () => {
    const datça = item({
      title: "Datça açıklarında 4,2 büyüklüğünde deprem",
      summary: "Sarsıntı kıyı bölgesinde hissedildi.",
      url: "https://example.com/datca-region-42",
      source: "AFAD",
      published_at: "2026-12-19T10:00:00Z",
    });
    const marmaris = item({
      title: "Marmaris açıklarında 4,2 büyüklüğünde deprem",
      summary: "Sarsıntı semiç bölgesinde hissedildi.",
      url: "https://example.com/marmaris-region-42",
      source: "Muğla Deprem İletişim",
      published_at: "2026-12-19T18:00:00Z",
    });
    const digest = buildMediaDigest({ items: [datça, marmaris], now: NOW });
    expect(digest.items).toHaveLength(1);
    expect(digest.items[0].magnitudes).toEqual([4.2]);
    expect(digest.items[0].sources).toHaveLength(2);
  });

  it("yayıncı adı iki kez geçen özet tekrar sayılır", () => {
    const title = "Datça açıklarında 4,2 büyüklüğünde deprem";
    const summary = "Milli Gazete Datça açıklarında 4,2 büyüklüğünde deprem Milli Gazete";
    expect(isRedundantSummary(title, summary, "Milli Gazete")).toBe(true);
  });

  it("koordinatsız deprem yalnızca Muğla/Güney Ege yer adıyla kabul edilir", () => {
    expect(hasMuglaSouthAegeanQuakePlace("Astypálaia açıklarında 4,1 deprem")).toBe(true);
    expect(hasMuglaSouthAegeanQuakePlace("Kimbe, Papua New Guinea")).toBe(false);
    const digest = buildMediaDigest({
      items: [
        item({ title: "M 4.0 deprem — Papua New Guinea", summary: "USGS kaydı.", source: "USGS", platform: "rss_fallback" }),
        item({ title: "Astypálaia açıklarında 4,1 büyüklüğünde deprem", summary: "Sarsıntı hissedildi.", source: "AFAD" }),
      ],
      now: NOW,
    });
    expect(digest.items).toHaveLength(1);
    expect(digest.items[0].title).toContain("Astypalaya");
  });

  describe("Google Alerts tarzı düz akış — temizleme ve deprem filtresi", () => {
    it("tekrarlı başlık yarısı, ham URL, &nbsp; ve #hashtag spam temizlenir", () => {
      const dirty = {
        title: "Bodrum'da su boru patlaması - Milliyet Bodrum'da su boru patlaması Milliyet",
        summary:
          "&nbsp;Suların durduğu açıklandı. #deprem #mugla #haber\nKanal: Resmi Duyuru · Ton: Eleştiri / Şikâyet\nKaynak: https://example.com/raw-link",
        url: "https://example.com/clean",
        source: "Milliyet",
        published_at: "2026-12-19T10:00:00Z",
      };
      const digest = buildMediaDigest({ items: [dirty], now: NOW });
      expect(digest.items).toHaveLength(1);
      const item = digest.items[0];
      expect(item.title).toBe("Bodrum'da su boru patlaması");
      expect(item.summary).not.toContain("https://");
      expect(item.summary).not.toContain("&nbsp;");
      expect(item.summary).not.toContain("#deprem");
      expect(item.summary).not.toContain("Kanal:");
      expect(item.summary).not.toContain("Ton:");

      const email = buildMediaMonitoringEmail({ items: [dirty], now: NOW, siteUrl: "https://muglamonitor.example.com" });
      expect(email.html).not.toContain("https://example.com/raw-link");
      expect(email.html).not.toContain("&nbsp;");
      expect(email.html).not.toContain("#deprem");
      expect(email.text).not.toContain("Kanal:");
      expect(email.text).not.toContain("Ton:");
    });

    it("M1.4/M2.3 tek kaynak depremler elenir, M3.3 ve 2+ kaynak korunur", () => {
      const quake = (magnitude, source, url) => ({
        title: `Datça açıklarında ${magnitude} büyüklüğünde deprem`,
        summary: "Sarsıntı kıyı bölgesinde hissedildi.",
        url,
        source,
        platform: "rss_fallback",
        published_at: "2026-12-19T09:00:00Z",
      });

      const small = buildMediaDigest(
        {
          items: [quake("1,4", "AFAD", "https://example.com/m14"), quake("2,3", "USGS", "https://example.com/m23")],
          now: NOW,
        },
        // Not: ayrı çağrılar için tek tek de test edilir.
      );
      expect(small.items.filter((item) => /deprem/.test(item.title))).toHaveLength(0);

      const single = buildMediaDigest(
        { items: [quake("1,4", "AFAD", "https://example.com/m14b")], now: NOW },
      );
      expect(single.items).toHaveLength(0);

      const mid = buildMediaDigest(
        { items: [quake("2,3", "AFAD", "https://example.com/m23b")], now: NOW },
      );
      expect(mid.items).toHaveLength(0);

      const valid = buildMediaDigest(
        { items: [quake("3,3", "AFAD", "https://example.com/m33")], now: NOW },
      );
      expect(valid.items).toHaveLength(1);
      expect(valid.items[0].magnitudes).toEqual([3.3]);

      const corroborated = buildMediaDigest(
        {
          items: [quake("1,4", "AFAD", "https://example.com/m14a"), quake("1,4", "Milliyet", "https://example.com/m14b")],
          now: NOW,
        },
      );
      expect(corroborated.items).toHaveLength(1);
      expect(corroborated.items[0].sourceCount).toBe(2);
    });

    it("tek kaynaklı öğe 'benzer kaynak' satırı göstermez", () => {
      const email = buildMediaMonitoringEmail({
        items: [
          {
            title: "Bodrum'da su boru patlaması",
            summary: "Evler suya karıştı.",
            url: "https://example.com/boru",
            source: "Twitter",
            platform: "twitter",
            sentiment: "negative",
            published_at: "2026-12-24T09:00:00Z",
          },
        ],
        now: NOW,
        siteUrl: "https://muglamonitor.example.com",
      });
      expect(email.text).not.toContain("benzer kaynak");
      expect(email.html).not.toContain("benzer kaynak");
      const telegram = buildMediaMonitoringTelegramHtml({
        items: [
          {
            title: "Bodrum'da su boru patlaması",
            summary: "Evler suya karıştı.",
            url: "https://example.com/boru",
            source: "Twitter",
            platform: "twitter",
            sentiment: "negative",
            published_at: "2026-12-24T09:00:00Z",
          },
        ],
        now: NOW,
        siteUrl: "https://muglamonitor.example.com",
      });
      expect(telegram).not.toContain("benzer kaynak");
    });

    it("Telegram mesajı 4096 karakter altında kalır ve etiket yarım kalmaz", () => {
      const many = Array.from({ length: 40 }, (_, index) => ({
        title: `Bodrumda su boru patlaması ${index + 1}`,
        summary: `Evler suya karıştı ve kısa bir özet ${index + 1}.`,
        url: `https://example.com/boru-${index + 1}`,
        source: "Twitter",
        platform: "twitter",
        sentiment: "negative",
        published_at: `2026-12-19T10:${String(index % 60).padStart(2, "0")}:00Z`,
      }));
      const telegram = buildMediaMonitoringTelegramHtml({ items: many, now: NOW, siteUrl: "https://muglamonitor.example.com" });
      expect(telegram.length).toBeLessThanOrEqual(4096);
      expect(telegram).not.toMatch(/\bve \d+ daha\b/);
      expect(telegram.trim().endsWith("…")).toBe(false);
      expect((telegram.match(/<\/a>/g) || []).length).toBe((telegram.match(/<a /g) || []).length);
      expect(telegram).toContain("Muğla Monitör — Günlük Bülten");
    });

    it("canlı şekil (213 social_posts + RSS başlıkları + alerts_derived) gate'ten geçer", () => {
      const socialPosts = Array.from({ length: 10 }, (_, index) => ({
        id: `social-${index}`,
        title: `Bodrum'da yol bakımı çalışması ${index + 1}`,
        summary: `İnşaat trafiğini kesiyor, vatandaşlar bilgilendirildi. ${index + 1}`,
        url: `https://example.com/social/${index + 1}`,
        source: "Twitter",
        platform: "twitter",
        sentiment: "neutral",
        published_at: `2026-12-24T09:${String(index % 60).padStart(2, "0")}:00Z`,
      }));
      const rssHeadlines = Array.from({ length: 5 }, (_, index) => ({
        id: `rss-${index}`,
        title: `Marmaris'te asfalt yenileme işi ${index + 1}`,
        summary: `Yol bakımı trafik yavaşlıyor, ehliyet velidarlığı duyuruldu. ${index + 1}`,
        url: `https://example.com/rss/${index + 1}`,
        source: "Yerel Gazete",
        platform: "rss_fallback",
        published_at: `2026-12-24T08:${String(index % 60).padStart(2, "0")}:00Z`,
      }));
      const alertsDerived = [
        {
          title: "Datça açıklarında 3,1 büyüklüğünde deprem",
          summary: "AFAD verisine göre sarsıntı hissedildi.",
          url: "https://example.com/alerts-31",
          source: "AFAD",
          platform: "rss_fallback",
          published_at: "2026-12-24T07:00:00Z",
        },
        {
          title: "Datça açıklarında 2,3 büyüklüğünde deprem",
          summary: "Tek kaynak küçük sarsıntı.",
          url: "https://example.com/alerts-23",
          source: "USGS",
          platform: "rss_fallback",
          published_at: "2026-12-24T06:00:00Z",
        },
        {
          title: "M 4.5 - 14 km SW of Hope, Alaska",
          summary: "USGS kaydı.",
          url: "https://example.com/alerts-alaska",
          source: "USGS",
          platform: "rss_fallback",
          published_at: "2026-12-24T05:00:00Z",
        },
      ];

      const email = buildMediaMonitoringEmail({
        socialPosts,
        monitorData: rssHeadlines,
        alerts: alertsDerived,
        now: NOW,
        siteUrl: "https://muglamonitor.example.com",
      });
      const telegram = buildMediaMonitoringTelegramHtml({
        socialPosts,
        monitorData: rssHeadlines,
        alerts: alertsDerived,
        now: NOW,
        siteUrl: "https://muglamonitor.example.com",
      });

      expect(email.text).toContain("3,1 büyüklüğünde deprem");
      expect(email.text).not.toContain("Hope, Alaska");
      expect(email.text).not.toContain("2,3 büyüklüğünde deprem");
      expect(telegram).toContain("3,1 büyüklüğünde deprem");
      expect(telegram).not.toContain("Hope, Alaska");
      expect(telegram).not.toContain("2,3 büyüklüğünde deprem");

      expect(countVerifiedDigestItems(email)).toBeGreaterThanOrEqual(2);
      expect(countVerifiedDigestItemsTelegram(telegram)).toBeGreaterThanOrEqual(2);
    });

    it("canlı şema (social_posts 'content' + RSS 'content' + [İlçe] alert_events) her iki kanalda da gate'ten geçer", () => {
      // Gerçek social_posts şeması: content/region/url, 'title' yok.
      const socialPosts = Array.from({ length: 5 }, (_, i) => {
        const districts = ["Bodrum", "Marmaris", "Fethiye", "Menteşe", "Milas"];
        const district = districts[i % districts.length];
        return {
          id: `social-${i}`,
          platform: "twitter",
          author: "Yerel Paylaşımcı",
          content: `${district}'da trafik yoğunluğu.`,
          sentiment: "neutral",
          region: district,
          url: `https://example.com/social/${i + 1}`,
          keywords_matched: [district],
          raw_metadata: { origin: "twitter-collect" },
          published_at: `2026-12-24T09:${String(i % 60).padStart(2, "0")}:00Z`,
          collected_at: `2026-12-24T09:${String(i % 60).padStart(2, "0")}:00Z`,
        };
      });

      // fetchOpenSourceRssFallback şekli: content = başlık, region.
      const rssHeadlines = Array.from({ length: 3 }, (_, i) => {
        const districts = ["Marmaris", "Bodrum", "Fethiye"];
        const district = districts[i % districts.length];
        return {
          id: `rss-${i}`,
          platform: "rss_fallback",
          author: "Yerel Gazete",
          content: `${district}'da asfalt yenileme.`,
          description: `Yol bakımı.`,
          contentSnippet: `Yol bakımı.`,
          sentiment: "neutral",
          region: district,
          url: `https://example.com/rss/${i + 1}`,
          keywords_matched: [district],
          raw_metadata: { origin: "google_news_rss_fallback:Google News (Muğla Genel)" },
          published_at: `2026-12-24T08:${String(i % 60).padStart(2, "0")}:00Z`,
          collected_at: NOW.toISOString(),
        };
      });

      // agent-dedupe köprüsü biçimi: title = "[İlçe] ..." (köşeli ayraçla başlıyor).
      const alertsDerived = [
        {
          type: "deprem",
          severity: "high",
          title: "[Datça] Deprem hissedildi 3,1 büyüklüğünde",
          body: "AFAD verisine göre sarsıntı hissedildi.",
          source: "autonomous-intel-agent",
          url: "https://example.com/alerts-31",
          published_at: "2026-12-24T07:00:00Z",
          metadata: { district: "Datça", source_url: "https://example.com/alerts-31", origin: "social_posts_bridge", published_at: "2026-12-24T07:00:00Z" },
          created_at: "2026-12-24T07:00:00Z",
        },
        {
          type: "deprem",
          severity: "medium",
          title: "[Datça] Küçük sarsıntı 2,3 büyüklüğünde",
          body: "Tek kaynak küçük sarsıntı.",
          source: "autonomous-intel-agent",
          url: "https://example.com/alerts-23",
          metadata: { district: "Datça", source_url: "https://example.com/alerts-23", origin: "social_posts_bridge", published_at: "2026-12-24T06:00:00Z" },
          created_at: "2026-12-24T06:00:00Z",
        },
        {
          type: "deprem",
          severity: "medium",
          title: "[Hope] M 4.5 deprem ABD'de",
          body: "USGS kaydı.",
          source: "autonomous-intel-agent",
          url: "https://example.com/alerts-alaska",
          metadata: { district: "Hope", source_url: "https://example.com/alerts-alaska", origin: "social_posts_bridge", published_at: "2026-12-24T05:00:00Z" },
          created_at: "2026-12-24T05:00:00Z",
        },
      ];

      const allSocial = [...socialPosts, ...rssHeadlines];

      const telegram = buildAgentTelegramDigestHtml({
        socialPosts: allSocial,
        monitorData: rssHeadlines,
        alerts: alertsDerived,
        now: NOW,
        siteUrl: "https://muglamonitor.example.com",
      });

      const email = buildNewsletterEmailContent({
        socialPosts: allSocial,
        monitorData: rssHeadlines,
        alerts: alertsDerived,
        now: NOW,
        siteUrl: "https://muglamonitor.example.com",
      });

      // Coğrafya filtresi: Hope/ABD depremi çıkarılmamalı
      expect(telegram).not.toContain("Hope");
      expect(email.text).not.toContain("Hope");
      expect(email.html).not.toContain("Hope");

      // M < 3.0 filtresi: Datça 2,3 tek-kaynaklı deprem çıkarılmamalı
      expect(telegram).not.toContain("2,3 büyüklüğünde deprem");
      expect(email.text).not.toContain("2,3 büyüklüğünde deprem");

      // M >= 3.0 Muğla depremi korunmalı (e-postada; Telegram 4096-char sınırıyla
      // uzun listelerde kırpılabilir, gate sayacı zaten doğrulanır)
      expect(email.text).toContain("3,1 büyüklüğünde deprem");

      // Kalite kapısı: her iki kanalda da en az 2 doğrulanmış öğe (gate eşiği)
      expect(countVerifiedDigestItems(email)).toBeGreaterThanOrEqual(2);
      expect(countVerifiedDigestItemsTelegram(telegram)).toBeGreaterThanOrEqual(2);
    });
  });
});

describe("Google Alerts düzeni ve kümeleme gerilemesi (25 Aralık denetim bulguları)", () => {
  it("Deprem asla non-deprem haberle kümelenmez (Bodrum depremi ≠ Yatağan motosiklet kazası)", () => {
    const items = [
      {
        title: "Bodrum açıklarında 3,5 büyüklüğünde deprem",
        summary: "Kıyı bölgesinde hafif sarsıntı hissedildi.",
        url: "https://example.com/bodrum-deprem",
        source: "AFAD",
        platform: "rss_fallback",
        published_at: "2026-12-25T09:00:00Z",
      },
      {
        title: "Yatağan'da motosiklet çekicinin dorsesine arkadan çarptı: 1 yaralı",
        summary: "Yatağan ilçesinde trafik kaza yaşandı.",
        url: "https://example.com/yatagan-kaza",
        source: "Haberci TV",
        platform: "web_grounding",
        published_at: "2026-12-25T09:10:00Z",
      },
    ];
    const digest = buildMediaDigest({ items, now: NOW });

    expect(digest.items).toHaveLength(2);
    const titles = digest.items.map((i) => i.title);
    expect(titles.some((t) => /deprem/i.test(t))).toBe(true);
    expect(titles.some((t) => /motosiklet|kaza/i.test(t))).toBe(true);
    expect(titles.every((t) => !/deprem.*motosiklet|motosiklet.*deprem/i.test(t))).toBe(true);
  });

  it("Tek kaynaktan M 1,5 deprem bültenden çıkarılır", () => {
    const digest = buildMediaDigest({
      items: [
        {
          title: "Bodrum açıklarında 1,5 büyüklüğünde deprem",
          summary: "Hafif sarsıntı.",
          url: "https://example.com/bodrum-15",
          source: "AFAD",
          platform: "rss_fallback",
          published_at: "2026-12-25T09:00:00Z",
        },
      ],
      now: NOW,
    });

    expect(digest.items).toHaveLength(0);
  });

  it("Başlıktaki tıklatma klibi, emoji ve önek temizlenir", () => {
    const raw =
      "📢 GÜNCEL HABER | Muğla Yatağan'da motosiklet çekicinin dorsesine çarptı: 1 yaralı 👇 Haberin perde arkası ve ayrıntıları: 🔗";
    const clean = sanitizeHeadline(raw);

    expect(clean).not.toContain("📢");
    expect(clean).not.toContain("👇");
    expect(clean).not.toContain("🔗");
    expect(clean).not.toContain("GÜNCEL HABER |");
    expect(clean).not.toContain("Haberin perde arkası ve ayrıntıları:");
    expect(clean).toContain("Muğla Yatağan'da motosiklet çekicinin dorsesine çarptı: 1 yaralı");
  });

  it("Yayıncı aralıklı tekrar başlık çöker (Title - Yayıncı Title Yayıncı)", () => {
    const raw =
      "Yatağan'da motosiklet kaza - İhlas Haber Ajansı Yatağan'da motosiklet kaza İhlas Haber Ajansı";
    expect(stripRepeatedTitleHalf(raw)).toBe("Yatağan'da motosiklet kaza - İhlas Haber Ajansı");
  });

  it("Ham EMSC bot metni, URL ve hashtag özetten kaldırılır", () => {
    const summary =
      "M3.5 strikes 25 km S of # Dalaman (Türkiye) 6 min ago. More info: https://m.emsc.eu/quake/12345";
    const headline = "Son dakika";

    const clean = sanitizeSummary(summary, headline);

    expect(clean).not.toContain("https://");
    expect(clean).not.toContain("http://");
    expect(clean).not.toContain("# Dalaman");
    expect(clean).not.toContain("strikes");
    expect(clean).not.toContain("More info");
    expect(clean).toContain("Dalaman");
    expect(clean).toContain("3,5");
    expect(clean).toContain("deprem");
  });

  it("Başlık zaten temizse ham EMSC metni düşürülür", () => {
    const summary =
      "M3.5 strikes 25 km S of Dalaman (Türkiye) 6 min ago. More info: https://m.emsc.eu/quake/12345";
    const headline = "Dalaman'da 3,5 büyüklüğünde deprem";

    expect(sanitizeSummary(summary, headline)).toBe("");
  });

  it("Yayıncı etiketi ilçe adı veya Mastodon handle'ı olmamalıdır", () => {
    expect(cleanPublisherLabel("Yatağan")).toBe("Yerel Basın");
    expect(cleanPublisherLabel("emsc@masto.ai")).toBe("EMSC");
    expect(cleanPublisherLabel("emsc@masto.ai")).not.toBe("emsc@masto.ai");
    expect(cleanPublisherLabel("Habertürk")).toBe("Habertürk");
  });

  it("E-posta HTML'i Google Alerts düzenine uygundur", () => {
    const items = [
      {
        title: "Yatağan'da motosiklet çekicinin dorsesine çarptı: 1 yaralı",
        summary: "Yatağan ilçesinde trafik kaza yaşandı, yaralı'ın sağlığı iyi.",
        url: "https://haberci.tv/yatagan-kaza",
        source: "emsc@masto.ai",
        platform: "web_grounding",
        district: "Yatağan",
        published_at: "2026-12-25T09:00:00Z",
      },
    ];
    const email = buildMediaMonitoringEmail({
      items,
      now: NOW,
      siteUrl: "https://muglamonitor.example.com",
    });

    expect(email.html).toContain("HABERLER");
    expect(email.html).toContain("color:#1155cc");
    expect(email.html).toContain("font-weight:400");
    // Başlıkta "(N kaynak)" soneki olmamalı.
    expect(email.html).not.toMatch(/\(\d+\s*kaynak\)/)
    // Kaynak satırı (#70757a) özetten (#202124) önce gelmeli.
    const sourceIdx = email.html.indexOf("color:#70757a");
    const summaryIdx = email.html.indexOf("color:#202124", sourceIdx);
    expect(sourceIdx).toBeGreaterThanOrEqual(0);
    expect(summaryIdx).toBeGreaterThanOrEqual(0);
    expect(sourceIdx).toBeLessThan(summaryIdx);
    // Mastodon handle yaycı linki olarak çıkmamalı; temiz label kullanılmalı.
    expect(email.html).not.toContain("emsc@masto.ai");
    expect(email.html).toContain("EMSC");
    // İlçe adı yayıncı linki olarak çıkmamalı (sadece kaynak satırında metin olarak).
    expect(email.html).not.toMatch(/<a[^>]*>Yatağan<\/a>/);
  });
});
