import { describe, it, expect } from "vitest";
import { buildMediaDigest } from "../../scripts/mediaDigestEngine.mjs";

const NOW = new Date("2026-12-27T10:00:00Z");

describe("Digest freshness (content-only rows)", () => {
  it("drops items older than 36 hours", () => {
    const old = {
      content: "Eski haber başlığı - Yerel Basın",
      author: "Yerel Basın",
      url: "https://example.com/old",
      publishedAt: new Date(NOW.getTime() - 40 * 60 * 60 * 1000).toISOString(),
    };
    const digest = buildMediaDigest({ items: [old], now: NOW });
    expect(digest.items).toHaveLength(0);
  });

  it("drops items with no date", () => {
    const noDate = {
      content: "Tarihsiz haber - Yerel Basın",
      author: "Yerel Basın",
      url: "https://example.com/nodate",
    };
    const digest = buildMediaDigest({ items: [noDate], now: NOW });
    expect(digest.items).toHaveLength(0);
  });

  it("keeps fresh items", () => {
    const fresh = {
      content: "Taze haber başlığı - Yerel Basın",
      author: "Yerel Basın",
      url: "https://example.com/fresh",
      publishedAt: NOW.toISOString(),
    };
    const digest = buildMediaDigest({ items: [fresh], now: NOW });
    expect(digest.items).toHaveLength(1);
  });
});
