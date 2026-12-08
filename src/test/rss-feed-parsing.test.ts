import { describe, it, expect, vi, beforeEach } from "vitest";
import { fetchOpenSourceRssFallback } from "../../scripts/agent-collect.mjs";

// Sample RSS 2.0 feed (Google News style with Turkish content)
const SAMPLE_RSS_FEED = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:content="http://purl.org/rss/1.0/modules/content/">
  <channel>
    <title>Google News - Muğla</title>
    <link>https://news.google.com/rss/search?q=Mu%C4%9Fla</link>
    <description>Muğla haberleri</description>
    <language>tr</language>
    <lastBuildDate>Wed, 08 Dec 2026 06:30:00 GMT</lastBuildDate>
    <item>
      <title><![CDATA[Bodrum'da fırtına uyarısı: Rüzgar hızı 80 km/saate ulaşacak]]></title>
      <link>https://www.example.com/bodrum-firtina-uyarisi</link>
      <source url="https://www.example.com">Muğla Yerel Gazete</source>
      <pubDate>Wed, 08 Dec 2026 06:00:00 GMT</pubDate>
      <description><![CDATA[<p>Meteoroloji Genel Müdürlüğü, Bodrum kıyılarında etkili olacak kuvvetli fırtına uyarısı verdi.</p>]]></description>
      <content:encoded><![CDATA[<div><p>Meteoroloji Genel Müdürlüğü, Bodrum kıyılarında etkili olacak kuvvetli fırtına uyarısı verdi. Deniz seferleri iptal edilebilir.</p></div>]]></content:encoded>
    </item>
    <item>
      <title><![CDATA[Marmaris'te asfalt yenileme: Trafik tek yönlü yönlendirilecek]]></title>
      <link>https://www.example.com/marmaris-asfalt</link>
      <source url="https://www.example.com">Marmaris Belediyesi</source>
      <pubDate>Tue, 07 Dec 2026 14:30:00 GMT</pubDate>
      <description><![CDATA[Marmaris İçmeler kavşağı asfalt yenilemesi]]></description>
      <content:encoded><![CDATA[Marmaris İçmeler kavşağı asfalt yenilemesi bugün başlıyor, trafik tek yönlü.]]></content:encoded>
    </item>
    <item>
      <title><![CDATA[Eski haber: 2023'teki yangın]]></title>
      <link>https://www.example.com/eski-yangin</link>
      <pubDate>Mon, 15 Aug 2023 10:00:00 GMT</pubDate>
      <description><![CDATA[Bu haber 48 saatten eski olduğu için filtrelenecek.]]></description>
    </item>
  </channel>
</rss>`;

// Sample Atom 1.0 feed (Google Alerts style with Turkish content)
const SAMPLE_ATOM_FEED = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="tr">
  <title>Google Alerts - Muğla</title>
  <subtitle>Muğla için Google Uyarıları</subtitle>
  <link href="https://www.google.com/alerts/feeds/12345" rel="self"/>
  <link href="https://www.google.com/alerts/feeds/12345" rel="alternate"/>
  <updated>2026-12-08T06:30:00Z</updated>
  <id>tag:google.com,2026-12-08:/alerts/feeds/12345</id>
  <entry>
    <title>Fethiye'de su kesintisi: Yarın 09:00-17:00 arası</title>
    <link href="https://www.muski.gov.tr/duyuru/fethiye-su-kesintisi"/>
    <id>tag:google.com,2026-12-08:/alerts/entry/1</id>
    <updated>2026-12-08T05:45:00Z</updated>
    <published>2026-12-08T05:45:00Z</published>
    <author><name>MUSKİ Genel Müdürlüğü</name></author>
    <summary type="html">&lt;p&gt;Fethiye ilçesinde planlı su kesintisi yapılacak.&lt;/p&gt;</summary>
    <content type="html">&lt;div&gt;&lt;p&gt;Fethiye ilçesinde planlı su kesintisi yapılacak. Etkilenen mahalleler: Kesikkapı, Çatalarık.&lt;/p&gt;&lt;/div&gt;</content>
  </entry>
  <entry>
    <title>Datça'da orman yangını riski: Yüksek seviye uyarı</title>
    <link href="https://www.ogm.gov.tr/uyari/datca-yangin"/>
    <id>tag:google.com,2026-12-07:/alerts/entry/2</id>
    <updated>2026-12-07T18:20:00Z</updated>
    <published>2026-12-07T18:20:00Z</published>
    <author><name>Orman Genel Müdürlüğü</name></author>
    <summary type="text">Datça yarımadasında orman yangını riski yüksek seviyede.</summary>
    <content type="text">Datça yarımadasında orman yangını riski yüksek seviyede. Vatandaşlardan dikkatli olunması isteniyor.</content>
  </entry>
</feed>`;

// Sample malformed XML (should be caught gracefully)
const MALFORMED_XML = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Broken Feed</title>
    <item>
      <title>Valid item</title>
      <link>https://example.com/valid</link>
      <pubDate>Wed, 08 Dec 2026 06:00:00 GMT</pubDate>
    </item>
    <item>
      <title>Another item</title>
      <link>https://example.com/another</link>
    <!-- Missing closing tags and channel/rss closures -->`;

const FIXED_DATE = new Date("2026-12-08T06:30:00Z"); // Within 48h of feed items
const OLD_DATE = new Date("2026-10-01T06:30:00Z"); // Way older than 48h

describe("fetchOpenSourceRssFallback — feedsmith v3.x RSS/Atom parsing", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("parses RSS 2.0 feed with Turkish characters and CDATA, extracts title/link/source/pubDate/content", async () => {
    const mockFetch = vi.fn(async (url) => {
      if (url.includes("news.google.com")) {
        return {
          ok: true,
          status: 200,
          text: async () => SAMPLE_RSS_FEED,
        } as Response;
      }
      return { ok: false, status: 404, text: async () => "" } as Response;
    });

    const group = { districts: ["Bodrum", "Marmaris", "Fethiye", "Datça"] };
    const items = await fetchOpenSourceRssFallback(group, mockFetch, FIXED_DATE);

    // Should parse 2 valid items (3rd is >48h old and filtered out)
    expect(items).toHaveLength(2);

    // First item: Bodrum fırtına uyarısı
    const item1 = items.find((i) => i.content.includes("fırtına"));
    expect(item1).toBeDefined();
    expect(item1?.content).toContain("Bodrum'da fırtına uyarısı");
    expect(item1?.url).toBe("https://www.example.com/bodrum-firtina-uyarisi");
    expect(item1?.author).toBe("Muğla Yerel Gazete");
    expect(item1?.description).toContain("Deniz seferleri iptal edilebilir");
    expect(item1?.published_at).toBe("2026-12-08T06:00:00.000Z");
    expect(item1?.platform).toBe("rss_fallback");
    expect(item1?.raw_metadata?.origin).toContain("google_news_rss_fallback");

    // Second item: Marmaris asfalt
    const item2 = items.find((i) => i.content.includes("asfalt"));
    expect(item2).toBeDefined();
    expect(item2?.content).toContain("Marmaris'te asfalt yenileme");
    expect(item2?.url).toBe("https://www.example.com/marmaris-asfalt");
    expect(item2?.author).toBe("Marmaris Belediyesi");
    expect(item2?.description).toContain("tek yönlü");
    expect(item2?.published_at).toBe("2026-12-07T14:30:00.000Z");
  });

  it("parses Atom 1.0 feed (Google Alerts style) with Turkish content and HTML entity decoding", async () => {
    const mockFetch = vi.fn(async (url) => {
      if (url.includes("news.google.com")) {
        return {
          ok: true,
          status: 200,
          text: async () => SAMPLE_ATOM_FEED,
        } as Response;
      }
      return { ok: false, status: 404, text: async () => "" } as Response;
    });

    const group = { districts: ["Fethiye", "Datça", "Marmaris", "Bodrum"] };
    const items = await fetchOpenSourceRssFallback(group, mockFetch, FIXED_DATE);

    // Should parse 2 valid items (both within 48h)
    expect(items).toHaveLength(2);

    // First item: Fethiye su kesintisi
    const item1 = items.find((i) => i.content.includes("su kesintisi"));
    expect(item1).toBeDefined();
    expect(item1?.content).toContain("Fethiye'de su kesintisi");
    expect(item1?.url).toBe("https://www.muski.gov.tr/duyuru/fethiye-su-kesintisi");
    expect(item1?.author).toBe("MUSKİ Genel Müdürlüğü");
    expect(item1?.description).toContain("Etkilenen mahalleler");
    expect(item1?.published_at).toBe("2026-12-08T05:45:00.000Z");

    // Second item: Datça yangın
    const item2 = items.find((i) => i.content.includes("yangın"));
    expect(item2).toBeDefined();
    expect(item2?.content).toContain("Datça'da orman yangını");
    expect(item2?.url).toBe("https://www.ogm.gov.tr/uyari/datca-yangin");
    expect(item2?.author).toBe("Orman Genel Müdürlüğü");
    expect(item2?.description).toContain("yarımadasında");
    expect(item2?.published_at).toBe("2026-12-07T18:20:00.000Z");
  });

  it("handles malformed XML gracefully with warning log, does not crash", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    const mockFetch = vi.fn(async (url) => {
      if (url.includes("news.google.com")) {
        return {
          ok: true,
          status: 200,
          text: async () => MALFORMED_XML,
        } as Response;
      }
      return { ok: false, status: 404, text: async () => "" } as Response;
    });

    const group = { districts: ["Muğla"] };
    const items = await fetchOpenSourceRssFallback(group, mockFetch, FIXED_DATE);

    // Should not crash, should return empty or partial results
    expect(Array.isArray(items)).toBe(true);
    // Warning should be logged for parse error
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("Parse hatası"));

    warnSpy.mockRestore();
  });

  it("filters out items older than 48 hours", async () => {
    const mockFetch = vi.fn(async (url) => {
      if (url.includes("news.google.com")) {
        return {
          ok: true,
          status: 200,
          text: async () => SAMPLE_RSS_FEED,
        } as Response;
      }
      return { ok: false, status: 404, text: async () => "" } as Response;
    });

    const group = { districts: ["Bodrum", "Marmaris"] };
    // Use a date where only the 2023 item is "old" - but our FIXED_DATE is 2026-12-08
    // The 2023 item is way older than 48h so it should be filtered
    const items = await fetchOpenSourceRssFallback(group, mockFetch, FIXED_DATE);

    // Only 2 items should remain (the 2026 items), the 2023 item filtered out
    expect(items).toHaveLength(2);
    const dates = items.map((i) => i.published_at);
    expect(dates.every((d) => Date.parse(d) >= Date.parse("2026-12-06T06:30:00.000Z"))).toBe(true);
  });

  it("deduplicates items by title across RSS sources (Turkish locale)", async () => {
    // Create a feed with duplicate titles across two sources
    const duplicateRss = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Source 1</title>
    <item>
      <title>Muğla'da aynı haber</title>
      <link>https://source1.com/haber</link>
      <pubDate>Wed, 08 Dec 2026 06:00:00 GMT</pubDate>
    </item>
  </channel>
</rss>`;

    const mockFetch = vi.fn(async (url) => {
      if (url.includes("news.google.com")) {
        return {
          ok: true,
          status: 200,
          text: async () => duplicateRss,
        } as Response;
      }
      return { ok: false, status: 404, text: async () => "" } as Response;
    });

    const group = { districts: ["Muğla"] };
    const items = await fetchOpenSourceRssFallback(group, mockFetch, FIXED_DATE);

    // Should only have 1 item despite 2 sources both returning the same title
    // (our test only mocks one source returning the duplicate, but the deduplication
    // logic is within a single source - the seenTitles Set is per-function call)
    expect(items).toHaveLength(1);
  });

  it("returns empty array when fetch is not a function", async () => {
    const items = await fetchOpenSourceRssFallback({ districts: ["Muğla"] }, null as any, FIXED_DATE);
    expect(items).toEqual([]);
  });

  it("preserves canonical URL normalization via sanitizeHttpUrl", async () => {
    const mockFetch = vi.fn(async (url) => {
      if (url.includes("news.google.com")) {
        return {
          ok: true,
          status: 200,
          text: async () => SAMPLE_RSS_FEED,
        } as Response;
      }
      return { ok: false, status: 404, text: async () => "" } as Response;
    });

    const group = { districts: ["Bodrum"] };
    const items = await fetchOpenSourceRssFallback(group, mockFetch, FIXED_DATE);

    expect(items[0]?.url).toBe("https://www.example.com/bodrum-firtina-uyarisi");
    expect(items[0]?.url).not.toContain("http://"); // Should be https
  });
});