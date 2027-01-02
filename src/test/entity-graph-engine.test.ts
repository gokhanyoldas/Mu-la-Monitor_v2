import { describe, expect, it } from "vitest";
import {
  buildCivicEntityGraph,
  hydrateProtocolWatchlist,
  normalizeWatchlist,
  runCivicEntityGraphSync,
} from "../../scripts/entityGraphEngine.mjs";
import { MEDIA_WATCHLIST, normalizeMediaText } from "../../scripts/mediaWatchlist.mjs";
import * as agentBarrel from "../../scripts/run-autonomous-agent.mjs";

const item = (overrides = {}) => ({
  title: "",
  summary: "",
  url: "https://example.com/item",
  source: "Muğla Gazetesi",
  platform: "web_grounding",
  published_at: "2026-12-19T16:54:00Z",
  ...overrides,
});

const norm = (value) => normalizeMediaText(String(value || ""));

const findEntity = (graph, name) =>
  graph.entities.find((entity) => norm(entity.canonical_name) === norm(name));

const findRelations = (graph, sourceName, targetName, relationType) =>
  graph.relations.filter((relation) => {
    const source = graph.entities.find((entity) => entity.id === relation.source_entity_id);
    const target = graph.entities.find((entity) => entity.id === relation.target_entity_id);
    return (
      norm(source?.canonical_name) === norm(sourceName) &&
      norm(target?.canonical_name) === norm(targetName) &&
      (!relationType || relation.relation_type === relationType)
    );
  });

const protocolRows = [
  {
    id: "11111111-1111-4111-8111-111111111111",
    isim: "Ahmet ARAS",
    unvan: "Muğla Büyükşehir Belediye Başkanı",
    kategori: "Yerel Yönetim",
    district: "Menteşe",
    updated_at: "2026-12-01T00:00:00Z",
  },
  {
    id: "22222222-2222-4222-8222-222222222222",
    isim: "Süleyman Soydemir",
    unvan: "Genel Sekreter Yardımcısı",
    kategori: "",
    district: "",
    updated_at: "2026-12-01T00:00:00Z",
  },
];

const supabaseWith = (handlers) => ({
  select: async (table, query) => {
    const handler = handlers?.[table];
    if (!handler) throw new Error(`unexpected select: ${table}`);
    return handler(query);
  },
  upsert: async (table, rows, options) => {
    const handler = handlers?.[`upsert:${table}`];
    if (!handler) throw new Error(`unexpected upsert: ${table}`);
    return handler(rows, options);
  },
});

describe("civic entity graph engine", () => {
  it("hydrates live protocol_members into 1st-hop people and derived institutions", async () => {
    const hydrated = await hydrateProtocolWatchlist(
      supabaseWith({
        protocol_members: async () => ({ data: protocolRows, error: null }),
      }),
      MEDIA_WATCHLIST
    );

    expect(hydrated.source).toBe("protocol_sync");
    expect(hydrated.fallbackUsed).toBe(false);
    expect(hydrated.rowCount).toBe(2);

    const ahmet = hydrated.entities.find(
      (entity) => norm(entity.canonical_name) === "ahmet aras"
    );
    expect(ahmet).toBeDefined();
    expect(ahmet.source_origin).toBe("protocol_sync");
    expect(ahmet.title_role).toContain("Belediye Başkanı");

    const municipality = hydrated.entities.find(
      (entity) => norm(entity.canonical_name) === "mugla buyuksehir belediyesi"
    );
    expect(municipality).toBeDefined();
    expect(municipality.entity_type).toBe("institution");
    expect(municipality.source_origin).toBe("protocol_sync");
  });

  it("falls back to the static watchlist when protocol_members is empty, failing, or unusable", async () => {
    const empty = await hydrateProtocolWatchlist(
      supabaseWith({ protocol_members: async () => ({ data: [], error: null }) }),
      MEDIA_WATCHLIST
    );
    expect(empty.fallbackUsed).toBe(true);
    expect(empty.source).toBe("watchlist");
    expect(empty.entities.length).toBeGreaterThan(0);

    const failing = await hydrateProtocolWatchlist(
      supabaseWith({
        protocol_members: async () => {
          throw new Error("connection reset");
        },
      }),
      MEDIA_WATCHLIST
    );
    expect(failing.fallbackUsed).toBe(true);
    expect(failing.error).toBeInstanceOf(Error);

    const malformed = await hydrateProtocolWatchlist(
      supabaseWith({
        protocol_members: async () => ({
          data: [{ id: "1", kategori: "x" }],
          error: null,
        }),
      }),
      MEDIA_WATCHLIST
    );
    expect(malformed.fallbackUsed).toBe(true);
    expect(malformed.entities.length).toBeGreaterThan(0);
  });

  it("builds an appointment edge from the watchlist person to a discovered person", () => {
    const graph = buildCivicEntityGraph(
      [
        item({
          title: "Ahmet Aras, Genel Sekreter Yardımcısı Süleyman Soydemir'i göreve atadı",
          summary:
            "Muğla Büyükşehir Belediye Başkanı Ahmet Aras, Süleyman Soydemir'i Genel Sekreter Yardımcısı olarak atadı.",
          url: "https://example.com/news/aras-soydemir-atama",
        }),
      ],
      MEDIA_WATCHLIST
    );

    const edges = findRelations(graph, "Ahmet ARAS", "Süleyman Soydemir", "appointment");
    expect(edges).toHaveLength(1);
    expect(edges[0].evidence_url).toBe("https://example.com/news/aras-soydemir-atama");

    const target = findEntity(graph, "Süleyman Soydemir");
    expect(target).toBeDefined();
    expect(target.source_origin).toBe("discovered");
    expect(target.status).toBe("pending_review");
    expect(target.entity_type).toBe("person");
    expect(target.distinct_source_count).toBe(1);
    expect(target.eligibleForAutoTrack).toBe(false);
  });

  it("builds a procurement edge to a discovered company with the Ltd. Şti. suffix", () => {
    const graph = buildCivicEntityGraph(
      [
        item({
          title:
            "Muğla Büyükşehir Belediyesi, Emek Personel Ltd. Şti. ile 7 daimi işçi alımı için ihale ilan etti",
          summary:
            "Belediye, Emek Personel Ltd. Şti. tarafından 7 daimi işçi alınması için ihale yayımladı.",
          url: "https://example.com/news/emek-personel-ihale",
        }),
      ],
      MEDIA_WATCHLIST
    );

    const company = findEntity(graph, "Emek Personel Ltd. Şti.");
    expect(company).toBeDefined();
    expect(company.entity_type).toBe("company");
    expect(company.source_origin).toBe("discovered");
    expect(company.status).toBe("pending_review");

    const edges = findRelations(graph, "Muğla Büyükşehir Belediyesi", "Emek Personel Ltd. Şti.", "procurement");
    expect(edges).toHaveLength(1);
    expect(edges[0].topic).toBe("ihale");
  });

  it("builds a meeting edge to a discovered association", () => {
    const graph = buildCivicEntityGraph(
      [
        item({
          title: "Ahmet Aras, Kıyı Belediyeler Birliği encümen toplantısında bulundu",
          summary:
            "Büyükşehir Belediye Başkanı Ahmet Aras, Kıyı Belediyeler Birliği encümen toplantısına katıldı.",
          url: "https://example.com/news/kiyibirligi-toplanti",
        }),
      ],
      MEDIA_WATCHLIST
    );

    const association = findEntity(graph, "Kıyı Belediyeler Birliği");
    expect(association).toBeDefined();
    expect(association.entity_type).toBe("association");
    expect(association.source_origin).toBe("discovered");

    const edges = findRelations(graph, "Ahmet ARAS", "Kıyı Belediyeler Birliği", "meeting");
    expect(edges).toHaveLength(1);
  });

  it("builds a lawsuit edge to a discovered project", () => {
    const graph = buildCivicEntityGraph(
      [
        item({
          title: "Muğla Valiliği, Datça Yat Limanı hakkında dava açtı",
          summary: "Muğla Valiliği, Datça Yat Limanı'na dava açtı.",
          url: "https://example.com/news/datca-liman-dava",
        }),
      ],
      MEDIA_WATCHLIST
    );

    const project = findEntity(graph, "Datça Yat Limanı");
    expect(project).toBeDefined();
    expect(project.entity_type).toBe("project");
    expect(project.source_origin).toBe("discovered");

    const edges = findRelations(graph, "Muğla Valiliği", "Datça Yat Limanı", "lawsuit");
    expect(edges).toHaveLength(1);
    expect(edges[0].topic).toBe("dava");
  });

  it("never ingests dirty rows: tabKey, JSON snapshots, foreign quakes, tech brands, dip memes, scanners", () => {
    const graph = buildCivicEntityGraph(
      [
        {
          tabKey: "dashboard",
          title: "Temiz bir haber",
          summary: "İçerik.",
          url: "https://example.com/dirty-tabkey",
          source: "Test",
        },
        {
          title: '{"tabKey":"dashboard","rows":[]}',
          summary: "JSON snapshot",
          url: "https://example.com/dirty-json",
          source: "Test",
        },
        item({
          title:
            "M 4.5 - 170 km ESE of Kimbe, Papua New Guinea Location:6.1818degS;151.540degE",
          summary: "USGS earthquake report.",
          source: "USGS",
          platform: "rss_fallback",
          url: "https://example.com/dirty-kimbe",
        }),
        item({
          title: "Huawei Pura X Max 2 katlanma izini azaltabilir",
          summary: "Yeni telefon özelliği.",
          source: "Teknoloji Blogu",
          url: "https://example.com/dirty-huawei",
        }),
        item({
          title:
            "2025'te dip noktaya ulaştığımı düşünüyordum, 2026'da dip noktanın altında bir bodrum katı daha olduğunu keşfettim.",
          summary: "Bir tarih anekdotu.",
          source: "Kullanici",
          platform: "twitter",
          url: "https://example.com/dirty-dip",
        }),
        item({
          title: "Spike Scanner: Ani yoğunluk sıçraması: x",
          source: "Spike Scanner",
          url: "https://example.com/dirty-spike",
        }),
      ],
      MEDIA_WATCHLIST
    );

    expect(graph.discoveredEntities).toHaveLength(0);
    expect(graph.relations).toHaveLength(0);
    for (const entity of graph.entities) {
      expect(
        /kimbe|papua|huawei|iphone|samsung|bodrum katı|dip nokta|spike/i.test(
          entity.canonical_name
        )
      ).toBe(false);
    }
    expect(graph.stats.dirtyDropped).toBe(6);
  });

  it("suppresses duplicate edges per evidence URL and promotes after two distinct sources", () => {
    const sharedUrl = "https://example.com/news/aras-soydemir-same";
    const graph = buildCivicEntityGraph(
      [
        item({ title: "Ahmet Aras, Süleyman Soydemir'i göreve atadı", url: sharedUrl }),
        item({ title: "Ahmet Aras atadı Süleyman Soydemir", url: sharedUrl }),
        item({
          title: "Ahmet Aras, Süleyman Soydemir yeniden atandı",
          url: "https://example.com/news/aras-soydemir-other",
        }),
      ],
      MEDIA_WATCHLIST
    );

    const target = findEntity(graph, "Süleyman Soydemir");
    expect(target).toBeDefined();
    expect(target.distinct_source_count).toBe(2);
    expect(target.status).toBe("pending_review");
    expect(target.eligibleForAutoTrack).toBe(true);

    const appointmentEdges = graph.relations.filter(
      (relation) =>
        relation.relation_type === "appointment" &&
        relation.target_entity_id === target.id
    );
    expect(appointmentEdges).toHaveLength(2);
    expect(new Set(appointmentEdges.map((edge) => edge.evidence_url)).size).toBe(2);
  });

  it("handles atadı without göreve and avoids self-edges or role fragments", () => {
    const graph = buildCivicEntityGraph(
      [
        item({
          title: "Ahmet Aras Süleyman Soydemir'i göreve atadı",
          url: "https://example.com/news/adjacent-names",
        }),
      ],
      MEDIA_WATCHLIST
    );

    expect(findEntity(graph, "Süleyman Soydemir")).toBeDefined();
    expect(
      findRelations(graph, "Ahmet ARAS", "Süleyman Soydemir", "appointment")
    ).toHaveLength(1);
    expect(graph.relations.some((relation) => relation.source_entity_id === relation.target_entity_id)).toBe(false);
    expect(graph.discoveredEntities.some((entity) => /sekreter/i.test(entity.canonical_name))).toBe(false);
  });

  it("keeps genuine 3-token names and splits adjacent names", () => {
    const watchlist = {
      verifiedProtocolOfficials: [
        {
          name: "Mehmet Ali Erdoğan",
          title: "Örnek Unvan",
          category: "test",
          district: "Muğla",
        },
      ],
    };
    const graph = buildCivicEntityGraph(
      [
        item({
          title: "Mehmet Ali Erdoğan ve Recep Tayyip Erdoğan toplantıda buluştu.",
          url: "https://example.com/news/three-token-name",
        }),
      ],
      watchlist
    );

    expect(findEntity(graph, "Mehmet Ali Erdoğan")).toBeDefined();
    expect(findEntity(graph, "Recep Tayyip Erdoğan")).toBeDefined();
    expect(findEntity(graph, "Ali Erdoğan")).toBeUndefined();
    expect(
      findRelations(graph, "Mehmet Ali Erdoğan", "Recep Tayyip Erdoğan", "meeting")
    ).toHaveLength(1);
  });

  it("keeps watchlist entities eligible but discovered entities gated by distinct sources", () => {
    const graph = buildCivicEntityGraph(
      [
        item({
          title: "Ahmet Aras, Süleyman Soydemir'i göreve atadı",
          url: "https://example.com/news/single-source",
        }),
      ],
      MEDIA_WATCHLIST
    );

    const municipality = findEntity(graph, "Muğla Büyükşehir Belediyesi");
    expect(municipality).toBeDefined();
    expect(municipality.source_origin).not.toBe("discovered");
    expect(municipality.eligibleForAutoTrack).toBe(true);

    const target = findEntity(graph, "Süleyman Soydemir");
    expect(target.distinct_source_count).toBe(1);
    expect(target.eligibleForAutoTrack).toBe(false);
  });

  it("is non-fatal when the civic graph migration tables are missing", async () => {
    const result = await runCivicEntityGraphSync(
      supabaseWith({
        protocol_members: async () => ({ data: protocolRows, error: null }),
        "upsert:civic_entities": async () => ({
          data: null,
          error: { message: 'relation "public.civic_entities" does not exist' },
        }),
      }),
      [
        item({
          title: "Ahmet Aras, Süleyman Soydemir'i göreve atadı",
          url: "https://example.com/news/missing-tables",
        }),
      ],
      MEDIA_WATCHLIST
    );

    expect(result.fatal).toBe(false);
    expect(result.ok).toBe(false);
    expect(result.sync.missingTable).toBe(true);
    expect(result.warning).toMatch(/henüz mevcut değil/i);
    expect(result.entityCount).toBeGreaterThan(0);
    expect(result.relationCount).toBeGreaterThan(0);
  });

  it("does not write during dry-run and still returns the computed graph", async () => {
    let upserts = 0;
    const result = await runCivicEntityGraphSync(
      supabaseWith({
        protocol_members: async () => ({ data: protocolRows, error: null }),
        "upsert:civic_entities": async () => {
          upserts += 1;
          return { data: [], error: null };
        },
        "upsert:civic_entity_relations": async () => {
          upserts += 1;
          return { data: [], error: null };
        },
      }),
      [
        item({
          title: "Ahmet Aras, Süleyman Soydemir'i göreve atadı",
          url: "https://example.com/news/dry-run",
        }),
      ],
      MEDIA_WATCHLIST,
      { dryRun: true }
    );

    expect(upserts).toBe(0);
    expect(result.sync.skipped).toBe(true);
    expect(result.entityCount).toBeGreaterThan(0);
    expect(result.relationCount).toBeGreaterThan(0);
  });

  it("normalizes watchlist objects, entity arrays, and protocol rows", () => {
    const fromObject = normalizeWatchlist(MEDIA_WATCHLIST);
    expect(fromObject.length).toBeGreaterThan(0);
    expect(fromEntityNamed(fromObject, "Muğla Büyükşehir Belediyesi")).toBeDefined();
    expect(fromEntityNamed(fromObject, "Ahmet ARAS")).toBeDefined();

    const fromEntities = normalizeWatchlist(fromObject);
    expect(fromEntities).toHaveLength(fromObject.length);

    const fromRows = normalizeWatchlist(protocolRows);
    expect(fromRows.some((entity) => norm(entity.canonical_name) === "ahmet aras")).toBe(true);
    expect(
      fromRows.some(
        (entity) => norm(entity.canonical_name) === "mugla buyuksehir belediyesi"
      )
    ).toBe(true);
  });

  it("re-exports the public engine API from the ESM barrel", () => {
    for (const exportName of [
      "hydrateProtocolWatchlist",
      "buildProtocolEntities",
      "normalizeWatchlist",
      "extractEntitiesAndRelations",
      "buildCivicEntityGraph",
      "classifyRelation",
      "detectTone",
      "syncCivicEntityGraph",
      "runCivicEntityGraphSync",
      "isGraphNoiseItem",
    ]) {
      expect(agentBarrel[exportName], exportName).toBeTypeOf("function");
    }
    expect(agentBarrel.CIVIC_ENTITY_TYPES).toContain("company");
    expect(agentBarrel.CIVIC_RELATION_TYPES).toContain("procurement");
    expect(agentBarrel.CIVIC_TONES).toContain("Eleştiri / Şikâyet");
  });

  it("rejects media outlets & headline fragments as person nodes and strips leading media prefixes from organizations", () => {
    const graph = buildCivicEntityGraph(
      [
        item({
          title:
            "Muğla Valisi Seddar Yavuz başkanlığında toplantı yapıldı - Son Dakika Muğla Valisi Seddar Yavuz başkanlığında toplantı yapıldı Son Dakika",
          url: "https://example.com/news/son-dakika-1",
        }),
        item({
          title:
            "Muğla Büyükşehir Belediyesi ve Muğla Gazetesi Yatağan Belediyesi Personel Alımı Yapacak: Başvuru Tarihleri Belli Oldu",
          url: "https://example.com/news/personel-alimi-1",
        }),
        item({
          title:
            "Bodrum Belediyesi'nin 2027 İlk Meclisi Toplanıyor: Kente Değer Katacak Kararlar Masada - Hamle Gazetesi",
          url: "https://example.com/news/meclis-1",
        }),
        item({
          title:
            "Ahmet Aras ve Anka Haber Menteşe Belediyesi yeni ihale duyurusu yayımladı",
          url: "https://example.com/news/anka-1",
        }),
      ],
      MEDIA_WATCHLIST
    );

    for (const noise of [
      "Son Dakika",
      "Personel Alımı",
      "Başvuru Tarihleri Belli",
      "İlk Meclisi Toplanıyor",
      "Kente Değer Katacak",
      "Hamle Gazetesi",
      "Muğla Gazetesi",
      "Muğla Gazetesi Yatağan Belediyesi",
      "Anka Haber Menteşe Belediyesi",
    ]) {
      expect(findEntity(graph, noise), `should reject noise entity: ${noise}`).toBeUndefined();
    }
    expect(findEntity(graph, "Menteşe Belediyesi")).toBeDefined();
    expect(findEntity(graph, "Yatağan Belediyesi")).toBeDefined();
  });
});

function fromEntityNamed(entities, name) {
  return entities.find((entity) => norm(entity.canonical_name) === norm(name));
}