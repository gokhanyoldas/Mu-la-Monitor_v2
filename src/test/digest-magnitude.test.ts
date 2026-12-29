import { describe, it, expect } from "vitest";
import { buildMediaDigest } from "../../scripts/mediaDigestEngine.mjs";
import { extractMagnitudes } from "../../scripts/mediaWatchlist.mjs";

const NOW = new Date("2026-12-27T10:00:00Z");

describe("Digest magnitude (content-only rows)", () => {
  it("does not extract magnitude from time phrases", () => {
    const text = "Ege Denizi’nde hareketli gece: 3,5 saat içinde dört deprem meydana geldi";
    expect(extractMagnitudes(text)).toEqual([]);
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
});
