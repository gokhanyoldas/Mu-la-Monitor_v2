import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildMediaDigest,
  buildMediaMonitoringEmail,
  buildMediaMonitoringTelegramHtml,
  clusterMediaItems,
  deduplicateMediaItems,
  renderMediaDigestText,
} from "../../scripts/mediaDigestEngine.mjs";
import {
  HIGH_SIGNAL_TOPICS,
  INSTITUTIONS,
  MEDIA_WATCHLIST,
  PUBLIC_PROTOCOL_ROLES,
  VERIFIED_PROTOCOL_OFFICIALS,
  classifyMediaItem,
  extractMagnitudes,
} from "../../scripts/mediaWatchlist.mjs";
import {
  fetchOpenSourceRssFallback,
  readExtraRssFeeds,
} from "../../scripts/agent-collect.mjs";
import { buildAgentTelegramDigestHtml } from "../../scripts/agent-format.mjs";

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
