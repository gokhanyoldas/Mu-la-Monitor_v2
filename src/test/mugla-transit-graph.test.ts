import { describe, it, expect } from "vitest";
import {
  planRoute,
  nextDepartureAbs,
  getAdjacency,
  getIstanbulClock,
  formatDurationTR,
  searchTransitNodes,
  nearestNode,
  type TransitDisruption,
} from "@/utils/muglaTransitGraph";
import { MUGLA_TRANSIT_NODES, MUGLA_TRANSIT_EDGES, TRANSIT_NODE_BY_ID } from "@/utils/muglaTransitData";

// İstanbul (TRT, sabit UTC+3) referans anları
const SUMMER_WED = new Date("2026-07-15T06:00:00+03:00"); // Çarşamba, yaz sezonu
const WINTER = new Date("2026-01-15T06:00:00+03:00"); // Ocak (feribot sezonu dışı)
const SUMMER_TUE = new Date("2026-07-14T06:00:00+03:00"); // Salı

const ferryDatcaEdge = () =>
  (getAdjacency().get("bodrum_iskele") ?? []).find(
    (e) => e.baseId === "ferry-bodrum-datca" && e.from === "bodrum_iskele"
  )!;

// nextDepartureAbs'in beklediği tarife bağlamını (ScheduleContext) kurar.
// İmleç günün 00:00'ında kabul edilir (startMod: 0), böylece dönen değer
// başlangıç günündeki duvar saati dakikasına eşit olur.
const makeCtx = (date: Date) => {
  const clock = getIstanbulClock(date);
  return { startDow: clock.dow, startMod: 0, startDate: date };
};

describe("muglaTransitGraph — grafik ve düğümler", () => {
  it("13 ilçe + 2 havalimanı + 2 iskele + 5 kavşak düğümü içerir", () => {
    const districts = MUGLA_TRANSIT_NODES.filter((n) => n.type === "district");
    const airports = MUGLA_TRANSIT_NODES.filter((n) => n.type === "airport");
    const piers = MUGLA_TRANSIT_NODES.filter((n) => n.type === "ferry_pier");
    const junctions = MUGLA_TRANSIT_NODES.filter((n) => n.type === "junction");
    expect(districts).toHaveLength(13);
    expect(airports.map((a) => a.id).sort()).toEqual(["bjv", "dlm"]);
    expect(piers.map((p) => p.id).sort()).toEqual(["bodrum_iskele", "datca_kormen"]);
    expect(junctions.length).toBeGreaterThanOrEqual(5);
    expect(TRANSIT_NODE_BY_ID.dlm).toBeTruthy();
    expect(TRANSIT_NODE_BY_ID.gokova_kavsagi).toBeTruthy();
  });

  it("çevrimdışı arama düğüm döndürür ve en yakın düğümü bulur", () => {
    const res = searchTransitNodes("dalaman");
    expect(res.some((n) => n.id === "dalaman")).toBe(true);

    const near = nearestNode(36.7167, 28.7833); // DLM koordinatı
    expect(near.id).toBe("dlm");
  });
});

describe("muglaTransitGraph — zaman-bağımlı rota", () => {
  it("Menteşe → Fethiye için kesintisiz rota keşfeder", () => {
    const plan = planRoute({
      fromNodeId: "mentese",
      toNodeId: "fethiye",
      departAt: SUMMER_WED,
    });
    expect(plan.found).toBe(true);
    expect(plan.legs.length).toBeGreaterThan(0);
    expect(plan.totalDurationMin).toBeGreaterThan(0);
    // Bütün bacaklar zincir hâlinde bağlı olmalı (Menteşe'den başlar, Fethiye'de biter)
    expect(plan.legs[0].fromNodeId).toBe("mentese");
    expect(plan.legs[plan.legs.length - 1].toNodeId).toBe("fethiye");
    for (let i = 1; i < plan.legs.length; i += 1) {
      expect(plan.legs[i].fromNodeId).toBe(plan.legs[i - 1].toNodeId);
    }
  });

  it("sadece karayolu bağlantısı olan çiftte 'Tahmini Süre' rozeti verir", () => {
    const plan = planRoute({ fromNodeId: "gocek", toNodeId: "fethiye", departAt: SUMMER_WED });
    expect(plan.found).toBe(true);
    expect(plan.legs).toHaveLength(1);
    expect(plan.legs[0].mode).toBe("road");
    expect(plan.legs[0].provenance).toBe("Tahmini Süre");
  });

  it("canlı uyarıdan etkilenen bacak 'Canlı Uyarı' rozeti alır ve cezalandırılır", () => {
    const disruption: TransitDisruption = {
      id: "test-road-fethiye",
      kind: "road",
      severity: "medium",
      districtIds: ["fethiye"],
      penaltyMin: 10,
      message: "Fethiye çevresinde geçici yol çalışması.",
      source: "Test Kaynağı",
    };
    const plan = planRoute({
      fromNodeId: "gocek",
      toNodeId: "fethiye",
      departAt: SUMMER_WED,
      disruptions: [disruption],
    });
    expect(plan.found).toBe(true);
    expect(plan.legs[0].provenance).toBe("Canlı Uyarı");
    expect(plan.legs[0].disruptionNotes).toContain(disruption.message);
    expect(plan.legs[0].durationMin).toBeGreaterThan(22); // 22 dk taban + 10 dk ceza
    expect(plan.warnings.some((w) => w.id === disruption.id)).toBe(true);
  });

  it("geçersiz düğüm için rota bulunamaz", () => {
    const plan = planRoute({ fromNodeId: "mentese", toNodeId: "yok-boyle-yer" });
    expect(plan.found).toBe(false);
    expect(plan.reason).toBeTruthy();
  });
});

describe("muglaTransitGraph — mevsimsel ve gün bazlı feribot filtresi", () => {
  it("yaz sezonunda (Temmuz) feribot kenarı kalkış saatini döndürür", () => {
    const edge = ferryDatcaEdge();
    // İlk kalkış 09:00 → 540. dakika
    expect(nextDepartureAbs(edge, 0, makeCtx(SUMMER_WED))).toBe(540);
  });

  it("kış sezonunda (Ocak) feribot 14 günlük pencerede hiç çalışmaz", () => {
    const edge = ferryDatcaEdge();
    expect(nextDepartureAbs(edge, 0, makeCtx(WINTER))).toBeNull();
  });

  it("rota motoru kışın feribot bacağı üretmez, yaz sezonunda üretir", () => {
    const summer = planRoute({
      fromNodeId: "bodrum_iskele",
      toNodeId: "datca_kormen",
      departAt: SUMMER_WED,
    });
    expect(summer.found).toBe(true);
    expect(summer.legs.some((l) => l.mode === "ferry")).toBe(true);
    expect(summer.legs.find((l) => l.mode === "ferry")?.provenance).toBe("Resmi Tarife");

    const winter = planRoute({
      fromNodeId: "bodrum_iskele",
      toNodeId: "datca_kormen",
      departAt: WINTER,
    });
    expect(winter.found).toBe(true);
    expect(winter.legs.every((l) => l.mode !== "ferry")).toBe(true);
  });

  it("iptal edilen (disabled) feribot kenarı rotadan düşürülür", () => {
    const cancellation: TransitDisruption = {
      id: "muttas-ferry-bodrum-datca-test",
      kind: "ferry",
      severity: "high",
      edgeIds: ["ferry-bodrum-datca"],
      disabled: true,
      message: "Bodrum–Datça feribot seferleri iptal edilmiştir.",
      source: "MUTTAŞ Duyurular",
      sourceUrl: "https://muttas.com.tr/duyurular",
    };
    const plan = planRoute({
      fromNodeId: "bodrum_iskele",
      toNodeId: "datca_kormen",
      departAt: SUMMER_WED,
      disruptions: [cancellation],
    });
    expect(plan.legs.every((l) => l.mode !== "ferry")).toBe(true);
  });

  it("gün kısıtı: haftada 3 gün çalışan feribot Salı günü ertesi işletme gününe kayar", () => {
    const edge = (getAdjacency().get("bodrum_iskele") ?? []).find(
      (e) => e.baseId === "ferry-bodrum-marmaris" && e.from === "bodrum_iskele"
    )!;
    const wedCtx = makeCtx(SUMMER_WED);
    // Çarşamba (dow=3) işletme günü → 08:30 = 510
    expect(nextDepartureAbs(edge, 0, wedCtx)).toBe(510);

    const tueCtx = makeCtx(SUMMER_TUE);
    // Salı (dow=2) değil → ertesi gün (Çarşamba) 08:30 = 1440 + 510 = 1950
    expect(nextDepartureAbs(edge, 0, tueCtx)).toBe(1950);
  });
});

describe("muglaTransitGraph — yardımcılar", () => {
  it("formatDurationTR saat/dakika biçimlendirir", () => {
    expect(formatDurationTR(25)).toBe("25dk");
    expect(formatDurationTR(60)).toBe("1s");
    expect(formatDurationTR(85)).toBe("1s 25dk");
    expect(formatDurationTR(85, "en")).toBe("1h 25min");
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// REGRESYON: Canlı testte bulunan dört kritik üretim hatasının kilidi.
// ═══════════════════════════════════════════════════════════════════════════

describe("regresyon — 48-22 ASLA Dalaman ile bağlanmaz", () => {
  it("48-22 kenarı YALNIZCA Menteşe ↔ Milas-Bodrum Havalimanı (BJV) bağlar", () => {
    const edges = MUGLA_TRANSIT_EDGES.filter((e) => e.lineCode === "48-22");
    expect(edges.length).toBeGreaterThan(0);
    for (const e of edges) {
      const pair = [e.from, e.to].sort();
      expect(pair).toEqual(["bjv", "mentese"]);
      // Dalaman (DLM) veya Marmaris/Fethiye ile ASLA bağlanmaz
      expect([e.from, e.to]).not.toContain("dlm");
      expect([e.from, e.to]).not.toContain("marmaris");
      expect([e.from, e.to]).not.toContain("fethiye");
    }
  });

  it("Menteşe → DLM toplu taşıma rotası 48-22 hattını KULLANMAZ", () => {
    const plan = planRoute({
      fromNodeId: "mentese",
      toNodeId: "dlm",
      departAt: SUMMER_WED,
      travelMode: "transit",
    });
    expect(plan.found).toBe(true);
    expect(plan.legs.some((l) => l.lineCode === "48-22")).toBe(false);
    // Toplu taşımada hiçbir özel araç (road) bacağı olmamalı
    expect(plan.legs.every((l) => l.mode !== "road")).toBe(true);
  });

  it("resmî hat bağlamaları doğru düğümlere sabitlenmiştir", () => {
    const bindings: Record<string, [string, string]> = {
      "48-24": ["bodrum", "bjv"],
      "48-25": ["fethiye", "dlm"],
      "8-11": ["dalaman", "dlm"],
    };
    for (const [line, pair] of Object.entries(bindings)) {
      const edges = MUGLA_TRANSIT_EDGES.filter((e) => e.lineCode === line);
      expect(edges.length).toBeGreaterThan(0);
      for (const e of edges) {
        expect([e.from, e.to].sort()).toEqual([...pair].sort());
      }
    }
    // 48-26: Marmaris ↔ DLM (Gökova-Köyceğiz-Ortaca-Dalaman üzerinden)
    const e48_26 = MUGLA_TRANSIT_EDGES.filter((e) => e.lineCode === "48-26");
    expect(e48_26.length).toBeGreaterThan(0);
    for (const e of e48_26) {
      expect([e.from, e.to].sort()).toEqual(["dlm", "marmaris"]);
    }
  });
});

describe("regresyon — Fethiye → Marmaris toplu taşımada parçalanmaz", () => {
  it("tek/kısa bacaklı, 'Karayolu' (road) içermeyen makul süreli rota döndürür", () => {
    const plan = planRoute({
      fromNodeId: "fethiye",
      toNodeId: "marmaris",
      departAt: SUMMER_WED,
      travelMode: "transit",
    });
    expect(plan.found).toBe(true);
    // 7 parçalı "Karayolu" hatası geri gelmesin: hiçbir bacak road olmamalı
    expect(plan.legs.filter((l) => l.mode === "road")).toHaveLength(0);
    // Parçalanma yok: en fazla 2 bacak (tek koridor veya 1 aktarma)
    expect(plan.legs.length).toBeLessThanOrEqual(2);
    // Gerçekçi toplu taşıma süresi (~2–3 saat)
    expect(plan.totalDurationMin).toBeGreaterThanOrEqual(100);
    expect(plan.totalDurationMin).toBeLessThanOrEqual(200);
  });

  it("Özel Araç modunda karayolu bacağı üretilebilir (mod ayrımı çalışıyor)", () => {
    const plan = planRoute({
      fromNodeId: "fethiye",
      toNodeId: "marmaris",
      departAt: SUMMER_WED,
      travelMode: "car",
    });
    expect(plan.found).toBe(true);
    expect(plan.legs.length).toBeGreaterThan(0);
  });
});

describe("regresyon — her toplu taşıma bacağı biniş/aktarma/iniş talimatı içerir", () => {
  const cases: [string, string][] = [
    ["mentese", "dlm"],
    ["fethiye", "marmaris"],
    ["mentese", "bodrum"],
  ];

  it.each(cases)("%s → %s bütün bacaklarda TR+EN talimat dolu", (from, to) => {
    const plan = planRoute({
      fromNodeId: from,
      toNodeId: to,
      departAt: SUMMER_WED,
      travelMode: "transit",
    });
    expect(plan.found).toBe(true);
    expect(plan.legs.length).toBeGreaterThan(0);
    for (const leg of plan.legs) {
      expect(leg.instructionTr.trim().length).toBeGreaterThan(0);
      expect(leg.instructionEn.trim().length).toBeGreaterThan(0);
      // Biniş/iniş anahtar sözcükleri talimatta bulunmalı
      expect(leg.instructionTr).toMatch(/bin|in|aktarma|izleyin/i);
      expect(leg.instructionEn).toMatch(/board|get off|transfer|drive/i);
    }
  });

  it("gece/kış araması süreyi gece beklemesiyle şişirmez (ilk bekleme ayrı raporlanır)", () => {
    // Gece 22:00 araması: ertesi sabah ilk seferi beklerken totalDurationMin şişmemeli
    const lateNight = planRoute({
      fromNodeId: "mentese",
      toNodeId: "dlm",
      departAt: new Date("2026-07-15T22:00:00+03:00"),
      travelMode: "transit",
    });
    expect(lateNight.found).toBe(true);
    // Toplam süre yalnızca araç + aktarma; ~10 saatlik gece beklemesi DAHİL DEĞİL
    expect(lateNight.totalDurationMin).toBeLessThan(300);
    // İlk bekleme ayrı alanda raporlanır ve gece beklemesini yansıtır
    expect(lateNight.initialWaitMin).toBeGreaterThan(0);
    expect(lateNight.firstDepartureClock).toMatch(/^\d{2}:\d{2}$/);
  });
});
