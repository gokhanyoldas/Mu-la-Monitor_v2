import { describe, it, expect } from "vitest";
import {
  isMuğlaRelevant,
  extractMuğlaDistricts,
  hasMuğlaAirport,
  hasMuğlaInstitution,
  hasNonMuğlaCity,
  contentDedupKey,
  dedupePostsByContentHash,
  assessMuğlaRelevance,
  MUGLA_DISTRICTS,
  normalizeMuğlaText,
} from "@/lib/muglaRelevance";

describe("normalizeMuğlaText", () => {
  it("lowercases and removes Turkish diacritics", () => {
    expect(normalizeMuğlaText("Muğla")).toBe("mugla");
    expect(normalizeMuğlaText("İstanbul")).toBe("istanbul");
    expect(normalizeMuğlaText("Şanlıurfa")).toBe("sanliurfa");
    expect(normalizeMuğlaText("Ören")).toBe("oren");
    expect(normalizeMuğlaText("Çeşme")).toBe("cesme");
    expect(normalizeMuğlaText("Üsküdar")).toBe("uskudar");
  });

  it("collapses whitespace and trims", () => {
    expect(normalizeMuğlaText("  Muğla   Bodrum  ")).toBe("mugla bodrum");
  });

  it("returns empty string for non-string input", () => {
    expect(normalizeMuğlaText(null as unknown as string)).toBe("");
    expect(normalizeMuğlaText(123 as unknown as string)).toBe("");
  });
});

describe("MUGLA_DISTRICTS", () => {
  it("contains 13 verified districts", () => {
    expect(MUGLA_DISTRICTS).toHaveLength(13);
    expect(MUGLA_DISTRICTS).toContain("Bodrum");
    expect(MUGLA_DISTRICTS).toContain("Datça");
    expect(MUGLA_DISTRICTS).toContain("Dalaman");
    expect(MUGLA_DISTRICTS).toContain("Fethiye");
    expect(MUGLA_DISTRICTS).toContain("Kavaklıdere");
    expect(MUGLA_DISTRICTS).toContain("Köyceğiz");
    expect(MUGLA_DISTRICTS).toContain("Marmaris");
    expect(MUGLA_DISTRICTS).toContain("Menteşe");
    expect(MUGLA_DISTRICTS).toContain("Milas");
    expect(MUGLA_DISTRICTS).toContain("Ortaca");
    expect(MUGLA_DISTRICTS).toContain("Seydikemer");
    expect(MUGLA_DISTRICTS).toContain("Ula");
    expect(MUGLA_DISTRICTS).toContain("Yatağan");
  });
});

describe("extractMuğlaDistricts", () => {
  it("extracts a single district by name", () => {
    expect(extractMuğlaDistricts("Bodrum'da rüzgar rengi")).toEqual([
      "Bodrum",
    ]);
    expect(extractMuğlaDistricts("Marmaris kale turu")).toEqual(["Marmaris"]);
  });

  it("extracts multiple districts", () => {
    const result = extractMuğlaDistricts("Bodrum ve Marmaris arasında");
    expect(result).toContain("Bodrum");
    expect(result).toContain("Marmaris");
  });

  it("maps 'Muğla' alone to Menteşe (il merkezi alias)", () => {
    // "mugla" is an explicit district alias pointing to Menteşe.
    expect(extractMuğlaDistricts("Muğla")).toEqual(["Menteşe"]);
  });

  it("returns empty for non-Muğla cities", () => {
    expect(extractMuğlaDistricts("İstanbul'dan gelen haber")).toEqual([]);
    expect(extractMuğlaDistricts("Ankara'da toplantı")).toEqual([]);
    expect(extractMuğlaDistricts("")).toEqual([]);
  });
});

describe("isMuğlaRelevant", () => {
  it("returns true for district mentions", () => {
    expect(isMuğlaRelevant("Bodrum’da yeni marina projesi")).toBe(true);
    expect(isMuğlaRelevant("Fethiye perde rüzgarı")).toBe(true);
  });

  it("returns true for Muğla airports (BJV/DLM)", () => {
    expect(isMuğlaRelevant("Milas-Bodrum (BJV) yolcu sayısı")).toBe(true);
    expect(isMuğlaRelevant("Dalaman (DLM) havalimanı")).toBe(true);
    expect(isMuğlaRelevant("BJV uçuşları")).toBe(true);
    // "DLM" alone is not a standalone airport key (only "Dalaman DLM" is);
    // "Dalaman" alone matches as a district alias.
    expect(isMuğlaRelevant("Dalaman")).toBe(true);
    expect(isMuğlaRelevant("Dalaman DLM")).toBe(true);
  });

  it("returns true for verified Muğla institutions", () => {
    expect(isMuğlaRelevant("DSİ baraj raporu")).toBe(true);
    expect(isMuğlaRelevant("TÜİK verisi")).toBe(true);
    expect(isMuğlaRelevant("DHMİ meteoroloji")).toBe(true);
  });

  it("returns true for 'Muğla' il geneli", () => {
    expect(isMuğlaRelevant("Muğla ilinde yağış")).toBe(true);
  });

  it("returns false for non-Muğla cities without Muğla link", () => {
    expect(isMuğlaRelevant("Sabiha Gökçen havalimanı")).toBe(false);
    expect(isMuğlaRelevant("Batman Belediyesi toplantısı")).toBe(false);
    expect(isMuğlaRelevant("İstanbul metro hattı")).toBe(false);
    expect(isMuğlaRelevant("")).toBe(false);
  });
});

describe("assessMuğlaRelevance", () => {
  it("returns a report with relevant=true and reason for district", () => {
    const report = assessMuğlaRelevance("Marmaris kale");
    expect(report.relevant).toBe(true);
    expect(report.districts).toContain("Marmaris");
    expect(report.reason).toContain("ilçe");
  });

  it("returns a report with relevant=false for non-Muğla", () => {
    const report = assessMuğlaRelevance("Sabiha Gökçen");
    expect(report.relevant).toBe(false);
    expect(report.reason).toBe("Muğla ilişki yok");
  });
});

describe("contentDedupKey", () => {
  it("produces a deterministic key", () => {
    const a = contentDedupKey({ platform: "news", title: "Merhaba", content: "dünya" });
    const b = contentDedupKey({ platform: "news", title: "Merhaba", content: "dünya" });
    expect(a).toBe(b);
    expect(typeof a).toBe("string");
    expect(a.length).toBeGreaterThan(0);
  });

  it("produces different keys for different content", () => {
    const a = contentDedupKey({ platform: "news", title: "A", content: "B" });
    const b = contentDedupKey({ platform: "news", title: "A", content: "C" });
    expect(a).not.toBe(b);
  });

  it("uses defaults when fields omitted", () => {
    expect(() => contentDedupKey({})).not.toThrow();
    expect(contentDedupKey({})).toBe(contentDedupKey({}));
  });
});

describe("dedupePostsByContentHash", () => {
  it("accepts unique posts and drops duplicates", () => {
    const posts = [
      { platform: "news", title: "A", content: "x" },
      { platform: "news", title: "B", content: "y" },
      { platform: "news", title: "A", content: "x" },
    ];
    const { accepted, dropped } = dedupePostsByContentHash(posts);
    expect(accepted).toHaveLength(2);
    expect(dropped).toHaveLength(1);
  });

  it("carries over seenKeys across calls", () => {
    const seen = new Set<string>();
    const first = dedupePostsByContentHash(
      [{ platform: "news", title: "A", content: "x" }],
      seen,
    );
    const second = dedupePostsByContentHash(
      [{ platform: "news", title: "A", content: "x" }],
      seen,
    );
    expect(first.accepted).toHaveLength(1);
    expect(second.accepted).toHaveLength(0);
    expect(second.dropped).toHaveLength(1);
  });
});

describe("hasMuğlaAirport / hasMuğlaInstitution / hasNonMuğlaCity", () => {
  it("airport detection", () => {
    expect(hasMuğlaAirport("BJV")).toBe(true);
    expect(hasMuğlaAirport("Dalaman DLM")).toBe(true);
    expect(hasMuğlaAirport("Milas-Bodrum (BJV)")).toBe(true);
    expect(hasMuğlaAirport("Sabiha Gökçen")).toBe(false);
    // "Dalaman" alone is not a standalone airport key
    expect(hasMuğlaAirport("Dalaman")).toBe(false);
    expect(hasMuğlaAirport("DLM")).toBe(false);
  });

  it("institution detection", () => {
    expect(hasMuğlaInstitution("DSİ")).toBe(true);
    expect(hasMuğlaInstitution("TÜİK")).toBe(true);
    expect(hasMuğlaInstitution("İstanbul Büyükşehir")).toBe(false);
  });

  it("non-Muğla city detection", () => {
    expect(hasNonMuğlaCity("Batman Belediyesi")).toBe(true);
    expect(hasNonMuğlaCity("İstanbul")).toBe(true);
    expect(hasNonMuğlaCity("Bodrum")).toBe(false);
  });
});
