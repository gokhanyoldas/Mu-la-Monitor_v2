import { describe, it, expect } from "vitest";
import {
  decodeHtmlEntities,
  enrichHtmlItems,
  extractDetailDate,
  parseDateLike,
  parseHtmlListItems,
} from "../../supabase/functions/news-scrape/html";

const NOW = new Date("2026-12-27T00:00:00.000Z");

describe("news-html-quality: HTML entity decoding", () => {
  it("decodes named and numeric entities including Turkish characters", () => {
    expect(decodeHtmlEntities("Tom &amp; &#231; &#x15e; &rsquo;")).toBe("Tom & ç Ş ’");
    expect(decodeHtmlEntities("&Uuml; &ccedil; &scedil;")).toBe("Ü ç ş");
  });

  it("preserves unknown and malformed entities", () => {
    expect(decodeHtmlEntities("&not_a_real_entity; &#0;")).toBe("&not_a_real_entity; &#0;");
  });
});

describe("news-html-quality: date parsing and extraction", () => {
  it("parses Turkish, dotted and ISO dates", () => {
    expect(parseDateLike("14 Aralık 2026")).toBe("2026-12-14T00:00:00.000Z");
    expect(parseDateLike("31 Ağustos 2026")).toBe("2026-08-31T00:00:00.000Z");
    expect(parseDateLike("14.12.2026")).toBe("2026-12-14T00:00:00.000Z");
    expect(parseDateLike("2026-12-14T09:00:00Z")).toBe("2026-12-14T09:00:00.000Z");
  });

  it("rejects invalid dates and non-dates", () => {
    expect(parseDateLike("31.02.2026")).toBeNull();
    expect(parseDateLike("not a date")).toBeNull();
  });

  it("extracts dates from meta, <time>, text and ISO fallbacks", () => {
    expect(
      extractDetailDate('<meta property="article:published_time" content="2026-12-14T09:00:00Z">'),
    ).toBe("2026-12-14T09:00:00.000Z");
    expect(
      extractDetailDate('<time datetime="2026-12-14T09:00:00Z">14 Aralık 2026</time>'),
    ).toBe("2026-12-14T09:00:00.000Z");
    expect(extractDetailDate("14 Aralık 2026 - Pazartesi - 9:00")).toBe(
      "2026-12-14T00:00:00.000Z",
    );
    expect(extractDetailDate("<span>2026-12-14</span>")).toBe("2026-12-14T00:00:00.000Z");
    expect(extractDetailDate("<html><body>no date</body></html>")).toBeNull();
  });
});

describe("news-html-quality: list parsing", () => {
  it("decodes entities in titles and links and skips short text", () => {
    const html =
      '<a href="/AnaSayfa/HaberDetay?a=1&amp;b=2">Fethiye &#231; &#x15e; belediyesi haberi</a>' +
      '<a href="/AnaSayfa/HaberDetay?x=1">Short</a>';
    const items = parseHtmlListItems(html);
    expect(items).toHaveLength(1);
    expect(items[0].title).toBe("Fethiye ç Ş belediyesi haberi");
    expect(items[0].link).toBe("/AnaSayfa/HaberDetay?a=1&b=2");
  });

  it("honours the list limit", () => {
    const html = Array.from(
      { length: 10 },
      (_, i) => `<a href="/Haber/${i}">News item number ${i} here</a>`,
    ).join("");
    expect(parseHtmlListItems(html, 3)).toHaveLength(3);
  });
});

describe("news-html-quality: enrichment and 14-day window", () => {
  it("keeps items with verifiable recent dates and skips items without a date", async () => {
    const items = [
      { title: "A", link: "https://example.com/haber/1", canonical: "https://example.com/haber/1" },
      { title: "B", link: "https://example.com/haber/2", canonical: "https://example.com/haber/2" },
    ];
    const fetchDetail = async (url: string) =>
      url.endsWith("/1")
        ? "<html>14 Aralık 2026 - Pazartesi - 9:00</html>"
        : null;

    const result = await enrichHtmlItems(items, fetchDetail, { now: NOW });

    expect(result.items).toHaveLength(1);
    expect(result.items[0].title).toBe("A");
    expect(result.items[0].publishedAt).toBe("2026-12-14T00:00:00.000Z");
    expect(result.skippedNoDate).toBe(1);
    expect(result.skippedOld).toBe(0);
  });

  it("skips items older than 14 days", async () => {
    const items = [
      { title: "old", link: "https://example.com/haber/old", canonical: "https://example.com/haber/old" },
      { title: "new", link: "https://example.com/haber/new", canonical: "https://example.com/haber/new" },
    ];
    const fetchDetail = async (url: string) =>
      url.endsWith("/old") ? "01 Aralık 2026" : "20 Aralık 2026";

    const result = await enrichHtmlItems(items, fetchDetail, { now: NOW });

    expect(result.items.map((i) => i.title)).toEqual(["new"]);
    expect(result.skippedOld).toBe(1);
  });

  it("caps detail requests per source", async () => {
    const items = Array.from({ length: 5 }, (_, i) => ({
      title: `item ${i}`,
      link: `https://example.com/haber/${i}`,
      canonical: `https://example.com/haber/${i}`,
    }));
    let calls = 0;
    const fetchDetail = async () => {
      calls++;
      return "14 Aralık 2026";
    };

    const result = await enrichHtmlItems(items, fetchDetail, {
      now: NOW,
      maxFetches: 2,
      ttlDays: 14,
    });

    expect(calls).toBe(2);
    expect(result.fetched).toBe(2);
    expect(result.items).toHaveLength(2);
    expect(result.skippedNoDate).toBe(3);
  });
});