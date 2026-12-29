import { describe, it, expect } from "vitest";
import { buildMediaDigest } from "../../scripts/mediaDigestEngine.mjs";
import { extractMagnitudes } from "../../scripts/mediaWatchlist.mjs";

const NOW = new Date("2026-12-27T10:00:00Z");

describe("Digest magnitude (content-only rows)", () => {
  it("does not extract magnitude from time phrases", () => {
    const text = "Ege Denizi’nde hareketli gece: 3,5 saat içinde dört deprem meydana geldi";
    expect(extractMagnitudes(text)).toEqual([]);
  });

  it("Toplam 2,5 saat süren deprem -> []", () => {
    expect(extractMagnitudes("Toplam 2,5 saat süren deprem")).toEqual([]);
  });

  it("Büyüklüğü 4,2 olarak ölçüldü -> [4.2]", () => {
    expect(extractMagnitudes("Büyüklüğü 4,2 olarak ölçüldü")).toEqual([4.2]);
  });

  it("büyüklüğü 4.2 olan deprem -> [4.2]", () => {
    expect(extractMagnitudes("büyüklüğü 4.2 olan deprem")).toEqual([4.2]);
  });

  it("extracts magnitude only when explicitly tied", () => {
    const item = {
      content: "Datça açıklarında 4.2 büyüklüğünde deprem - Yerel Basın",
      author: "Yerel Basın",
      url: "https://example.com/datca",
      publishedAt: NOW.toISOString(),
    };
    const digest = buildMediaDigest({ items: [item], now: NOW });
    expect(digest.items[0].magnitudes).toEqual([4.2]);
  });

  it("36h filter ignores collected_at/created_at/updated_at", () => {
    const item = {
      content: "Taze haber - Yerel Basın",
      author: "Yerel Basın",
      url: "https://example.com/taze",
      collected_at: NOW.toISOString(),
      created_at: NOW.toISOString(),
      updated_at: NOW.toISOString(),
    };
    const digest = buildMediaDigest({ items: [item], now: NOW });
    expect(digest.items).toHaveLength(0);
  });

  it("metadata.published_at accepted; 36h filter applies", () => {
    const fresh = {
      content: "Meta taze haber - Yerel Basın",
      author: "Yerel Basın",
      url: "https://example.com/meta-fresh",
      metadata: { published_at: NOW.toISOString() },
    };
    const digest = buildMediaDigest({ items: [fresh], now: NOW });
    expect(digest.items).toHaveLength(1);

    const old = {
      content: "Meta eski haber - Yerel Basın",
      author: "Yerel Basın",
      url: "https://example.com/meta-old",
      metadata: { published_at: new Date(NOW.getTime() - 40 * 60 * 60 * 1000).toISOString() },
    };
    const digest2 = buildMediaDigest({ items: [old], now: NOW });
    expect(digest2.items).toHaveLength(0);
  });
});
