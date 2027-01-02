import { describe, it, expect } from "vitest";
import {
  buildProtocolEntityDictionary,
  aggregateProtocolRollups,
  matchesStrictPerson,
} from "@/lib/protocolStatsMatcher";

describe("protocolStatsMatcher — PR 2 institution aliases, strict person matching & syndication dedupe", () => {
  const entities = buildProtocolEntityDictionary([
    { isim: "Seddar YAVUZ", unvan: "VALİ", kategori: "" },
    { isim: "Acar ÜNLÜ", unvan: "Marmaris Belediye Başkanı", kategori: "VALİ YARDIMCILARI" },
    { isim: "Zehra Berna DALAMAN", unvan: "Hakim", kategori: "YARGI" },
    { isim: "Murat ACAR", unvan: "2. İdare Mahkemesi Başkanı", kategori: "YARGI" },
  ]);

  it("includes MBB/MUSKİ/MUTTAŞ/MSKÜ and all 13 district municipalities", () => {
    const keys = entities.map((e) => e.entityKey);
    expect(keys).toContain("inst:mugla-buyuksehir-belediyesi");
    expect(keys).toContain("inst:muski");
    expect(keys).toContain("inst:muttas");
    expect(keys).toContain("inst:msku");
    expect(keys).toContain("inst:mentese-belediyesi");
    expect(keys).toContain("inst:datca-belediyesi");
    expect(keys).toContain("inst:kavaklidere-belediyesi");
  });

  it("matches MBB alias, deduplicates syndicated headlines, and rejects person false positives", () => {
    const { rollups, evidence } = aggregateProtocolRollups(
      [
        {
          id: "p1",
          platform: "news",
          content: "MBB yeni ulaşım yatırımını açıkladı - Muğla Gazetesi",
          author: "Muğla Gazetesi",
          url: "https://example.com/1",
          sentiment: "positive",
          district: "Menteşe",
          published_at: "2027-01-02T08:00:00Z",
        },
        {
          id: "p2",
          platform: "news",
          content: "MBB yeni ulaşım yatırımını açıkladı - Bodrum Haber",
          author: "Bodrum Haber",
          url: "https://example.com/2",
          sentiment: "positive",
          district: "Menteşe",
          published_at: "2027-01-02T08:15:00Z",
        },
        {
          id: "p3",
          platform: "news",
          content: "Marmaris Belediye Başkanı Acar Ünlü Dalaman Havalimanı'nda konuştu.",
          author: "Marmaris Manşet",
          url: "https://example.com/3",
          sentiment: "neutral",
          district: "Marmaris",
          published_at: "2027-01-02T09:00:00Z",
        },
      ],
      entities
    );

    const mbb = rollups.find((r) => r.entity_key === "inst:mugla-buyuksehir-belediyesi");
    expect(mbb).toBeDefined();
    expect(mbb?.mention_count).toBe(2); // 2 syndicated articles
    expect(mbb?.unique_story_count).toBe(1); // 1 unique story!

    const acarUnlu = rollups.find((r) => r.entity_key === "person:acar-unlu");
    expect(acarUnlu?.mention_count).toBe(1);

    // No false positives for Dalaman surname or Acar first-name collision
    expect(rollups.find((r) => r.entity_key === "person:zehra-berna-dalaman")).toBeUndefined();
    expect(rollups.find((r) => r.entity_key === "person:murat-acar")).toBeUndefined();

    // Evidence rows linked cleanly
    const mbbEv = evidence.filter((e) => e.entity_key === "inst:mugla-buyuksehir-belediyesi");
    expect(mbbEv).toHaveLength(2);
    expect(mbbEv[0].source_url).toBe("https://example.com/1");
  });

  it("matchesStrictPerson enforces role-title compatibility so Vali Yavuz never leaks to other Yavuz members", () => {
    expect(matchesStrictPerson("Vali Yavuz Menteşe'de inceleme yaptı.", "Seddar YAVUZ", "Muğla Valisi")).toBe(true);
    expect(matchesStrictPerson("Vali Yavuz Menteşe'de inceleme yaptı.", "Özlem YAVUZ", "Büyükşehir Belediye Meclisi Üyesi")).toBe(false);
    expect(matchesStrictPerson("Vali Yavuz Menteşe'de inceleme yaptı.", "Ayşe YAVUZ", "2.Ağır Ceza Mahkeme Hakimi")).toBe(false);
    expect(matchesStrictPerson("Kaymakam Kaya vatandaşlarla buluştu.", "Nurullah KAYA", "Marmaris Kaymakamı")).toBe(true);
    expect(matchesStrictPerson("Kaymakam Kaya vatandaşlarla buluştu.", "Ozan KAYA", "Dalaman MYO Müdürü")).toBe(false);
    expect(
      matchesStrictPerson("Marmaris Belediye Başkanı Acar Ünlü konuştu.", "Murat ACAR", "2. İdare Mahkemesi Başkanı")
    ).toBe(false);
  });
});
