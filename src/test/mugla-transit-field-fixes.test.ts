import { describe, it, expect, vi } from "vitest";
import {
  planRoute,
  planPlaceRoute,
  deduplicateDisruptions,
  type TransitDisruption,
} from "@/utils/muglaTransitGraph";
import {
  searchOfflinePlaces,
  isInsideMugla,
  resolveExternalEntryGate,
  calculateMuglaTaxiEstimate,
  fetchNearbyAccommodations,
  type GeoPlace,
} from "@/utils/geo";

// Referans tarihler (Europe/Istanbul, sabit UTC+3)
const SUMMER_SUN_0800 = new Date("2026-07-19T08:00:00+03:00"); // Pazar 08:00
const SUMMER_TUE_0800 = new Date("2026-07-14T08:00:00+03:00"); // Salı 08:00
const SUMMER_THU_0800 = new Date("2026-07-16T08:00:00+03:00"); // Perşembe 08:00
const SUMMER_SAT_0800 = new Date("2026-07-18T08:00:00+03:00"); // Cumartesi 08:00
const DAYTIME_0900 = new Date("2026-07-15T09:00:00+03:00");
const NIGHT_2245 = new Date("2026-07-15T22:45:00+03:00");

function getPlace(query: string): GeoPlace {
  const match = searchOfflinePlaces(query, 5)[0];
  if (!match) throw new Error(`Place not found in offline catalog: ${query}`);
  return match;
}

describe("Saha Testi Düzeltmeleri — Doğrudan İlçe Hatları, Ücret ve Trafik Sınırı", () => {
  it("Fethiye → Bodrum (toplu taşıma) havalimanından dolaşmadan Menteşe üzerinden ~3,5–4,5 saatte gider ve road bacağı içermez", () => {
    const plan = planRoute({
      fromNodeId: "fethiye",
      toNodeId: "bodrum",
      departAt: DAYTIME_0900,
      travelMode: "transit",
    });

    expect(plan.found).toBe(true);
    expect(plan.legs.every((l) => l.mode !== "road")).toBe(true);
    // Havalimanından (dlm/bjv) dolaşmamalı
    expect(plan.legs.some((l) => l.fromNodeId === "dlm" || l.toNodeId === "dlm" || l.fromNodeId === "bjv" || l.toNodeId === "bjv")).toBe(false);
    // Menteşe üzerinden geçmeli
    expect(plan.legs.some((l) => l.fromNodeId === "mentese" || l.toNodeId === "mentese")).toBe(true);
    // Toplam süre ~3.5–4.5 saat bandında (200–290 dk arası, eski 8s 50dk hatası yok)
    expect(plan.totalDurationMin).toBeGreaterThanOrEqual(200);
    expect(plan.totalDurationMin).toBeLessThanOrEqual(290);
    // Muğla UKOME taksi tahmini her zaman hesaplanır
    expect(plan.taxiEstimate.fareTRY).toBeGreaterThan(1000);
  });

  it("48-24 (Bodrum ↔ BJV) resmi ücreti 320 ₺'dir ve ağır trafik cezası +%40 ile sınırlanır (45–65 dk)", () => {
    const heavyDisruptions: TransitDisruption[] = [
      {
        id: "t1",
        kind: "road",
        severity: "high",
        districtIds: ["bodrum"],
        appliesToModes: ["bus", "road"],
        penaltyMin: 60,
        message: "⚠️ Trafik: Bodrum çıkışında ağır yoğunluk",
        source: "TomTom Trafik Akışı",
      },
      {
        id: "t2",
        kind: "road",
        severity: "high",
        districtIds: ["milas"],
        appliesToModes: ["bus", "road"],
        penaltyMin: 55,
        message: "Milas yolu yoğun",
        source: "Basın Teyidi",
      },
    ];

    const plan = planRoute({
      fromNodeId: "bodrum",
      toNodeId: "bjv",
      departAt: new Date("2026-07-15T08:00:00+03:00"),
      disruptions: heavyDisruptions,
      travelMode: "transit",
    });

    expect(plan.found).toBe(true);
    const shuttleLeg = plan.legs.find((l) => [l.fromNodeId, l.toNodeId].sort().join() === ["bodrum", "bjv"].sort().join());
    expect(shuttleLeg).toBeTruthy();
    expect(shuttleLeg!.fareTRY).toBe(320);
    // 45 dk * 1.40 = 63 dk (asla 2s 20dk / 140 dk şişmez)
    expect(shuttleLeg!.durationMin).toBeGreaterThanOrEqual(45);
    expect(shuttleLeg!.durationMin).toBeLessThanOrEqual(65);
  });
});

describe("Saha Testi Düzeltmeleri — Feribot ve Toplu Taşıma İzolasyonu", () => {
  it("Bodrum → Datça Körmen 08:00 (Pazar/Salı/Perşembe/Cumartesi) 09:00 feribotunu seçer ve road bacağı içermez", () => {
    for (const dt of [SUMMER_SUN_0800, SUMMER_TUE_0800, SUMMER_THU_0800, SUMMER_SAT_0800]) {
      const plan = planRoute({
        fromNodeId: "bodrum",
        toNodeId: "datca_kormen",
        departAt: dt,
        travelMode: "transit",
      });

      expect(plan.found).toBe(true);
      expect(plan.legs.every((l) => l.mode !== "road")).toBe(true);

      const ferryLeg = plan.legs.find((l) => l.mode === "ferry");
      expect(ferryLeg).toBeTruthy();
      expect(ferryLeg!.fromNodeId).toBe("bodrum_iskele");
      expect(ferryLeg!.toNodeId).toBe("datca_kormen");
      // 08:00 başlangıcından +60 dk = 09:00 kalkışı
      expect(ferryLeg!.departMinAbs).toBe(60);
    }
  });
});

describe("Saha Testi Düzeltmeleri — Mahalleler, Son Mil ve İl Dışı Giriş Kapıları", () => {
  it("BJV → Turgutreis (mahalle) doğrudan 48-24 (320 ₺) + Bodrum–Turgutreis dolmuşu ile birleşir", () => {
    const plan = planPlaceRoute({
      fromPlace: getPlace("bjv"),
      toPlace: getPlace("Turgutreis"),
      departAt: DAYTIME_0900,
      travelMode: "transit",
    });

    expect(plan.found).toBe(true);
    expect(plan.legs.every((l) => l.mode !== "road")).toBe(true);
    expect(plan.legs.some((l) => l.fareTRY === 320)).toBe(true);
    expect(plan.legs[plan.legs.length - 1].toNodeId).toBe("turgutreis");
    expect(plan.legs[plan.legs.length - 1].mode).toBe("dolmus");
  });

  it("çevrimdışı yedek liste tüm ana Muğla mahallelerini (Turgutreis, Yalıkavak, Ölüdeniz, Dalyan, Ören vb.) içerir", () => {
    const required = [
      "Turgutreis",
      "Yalıkavak",
      "Bitez",
      "Gündoğan",
      "Ölüdeniz",
      "Göcek",
      "İçmeler",
      "Akyaka",
      "Dalyan",
      "Palamutbükü",
      "Güllük",
      "Ören",
    ];
    for (const name of required) {
      const results = searchOfflinePlaces(name, 5);
      expect(results.some((r) => r.name.toLocaleLowerCase("tr-TR").includes(name.toLocaleLowerCase("tr-TR")))).toBe(true);
    }
  });

  it("Didim → Menteşe il dışı başlangıcını Milas giriş kapısına bağlayıp il içi otobüsle birleştirir", () => {
    const didim = getPlace("Didim");
    const mentese = getPlace("Menteşe");

    expect(isInsideMugla(didim.lat, didim.lon, didim.name)).toBe(false);

    const plan = planPlaceRoute({
      fromPlace: didim,
      toPlace: mentese,
      departAt: DAYTIME_0900,
      travelMode: "transit",
    });

    expect(plan.found).toBe(true);
    expect(plan.legs.every((l) => l.mode !== "road")).toBe(true);
    // İlk bacak Didim → Milas (il dışı giriş kapısı)
    expect(plan.legs[0].fromLabel).toBe("Didim");
    expect(plan.legs[0].toNodeId).toBe("milas");
    // Son bacak Menteşe'de biter
    expect(plan.legs[plan.legs.length - 1].toNodeId).toBe("mentese");
  });

  it(">250 km il dışı kalkış (İstanbul → Bodrum) BJV havalimanı giriş kapısını seçer", () => {
    const istanbul = getPlace("İstanbul");
    const gate = resolveExternalEntryGate(istanbul, "bodrum");
    expect(gate.mode).toBe("flight");
    expect(gate.gateNodeId).toBe("bjv");
  });
});

describe("Saha Testi Düzeltmeleri — Gece 22:45 Yedeği, Taksi ve Konaklama", () => {
  it("22:45 gece aramasında hata vermez, yarınki ilk seferi planlar ve >3s gece beklemesini işaretler", () => {
    const plan = planRoute({
      fromNodeId: "fethiye",
      toNodeId: "bodrum",
      departAt: NIGHT_2245,
      travelMode: "transit",
    });

    expect(plan.found).toBe(true);
    expect(plan.nextDayDeparture).toBe(true);
    expect(plan.isOvernightWait).toBe(true);
    expect(plan.totalWaitMin).toBeGreaterThanOrEqual(180);
    expect(plan.legs.every((l) => l.mode !== "road")).toBe(true);
    expect(plan.taxiEstimate.minFareTRY).toBeGreaterThan(0);
    expect(plan.taxiEstimate.maxFareTRY).toBeGreaterThanOrEqual(plan.taxiEstimate.minFareTRY);
  });

  it("calculateMuglaTaxiEstimate UKOME tarifesini uygular ve fetchNearbyAccommodations Overpass + yedek döndürür", async () => {
    const shortRide = calculateMuglaTaxiEstimate(2);
    expect(shortRide.fareTRY).toBe(130); // minimum indi-bindi

    const bjvBodrum = calculateMuglaTaxiEstimate(36);
    expect(bjvBodrum.fareTRY).toBe(40 + 36 * 32);

    // Overpass başarılı yanıtı
    const okFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        elements: [
          { id: 1, lat: 37.216, lon: 28.364, tags: { name: "Muğla Park Otel", tourism: "hotel" } },
        ],
      }),
    }) as unknown as typeof fetch;
    const liveStays = await fetchNearbyAccommodations(37.2153, 28.3636, "mentese", okFetch);
    expect(liveStays[0].name).toBe("Muğla Park Otel");
    expect(liveStays[0].source).toBe("overpass");

    // Overpass erişilemezse güvenli çevrimdışı yedek döner
    const failFetch = vi.fn().mockRejectedValue(new Error("timeout")) as unknown as typeof fetch;
    const fallbackStays = await fetchNearbyAccommodations(37.2153, 28.3636, "mentese", failFetch);
    expect(fallbackStays.length).toBeGreaterThan(0);
    expect(fallbackStays[0].source).toBe("reference");
  });
});

describe("Saha Testi Düzeltmeleri — Uyarı Tekilleştirme", () => {
  it("tekrar eden '⚠️ Trafik: Bodrum' uyarılarını en fazla 1 kayda indirger", () => {
    const raw: TransitDisruption[] = [
      {
        id: "traffic-bodrum-1",
        kind: "road",
        severity: "medium",
        districtIds: ["bodrum"],
        appliesToModes: ["bus", "road"],
        penaltyMin: 12,
        message: "⚠️ Trafik: Bodrum çevresinde yoğunluk %72",
        source: "TomTom Trafik Akışı",
      },
      {
        id: "alert-bodrum-2",
        kind: "road",
        severity: "high",
        districtIds: ["bodrum"],
        appliesToModes: ["bus", "road"],
        penaltyMin: 10,
        message: "Trafik: Bodrum girişinde yoğunluk",
        source: "Basın Teyidi",
      },
      {
        id: "alert-bodrum-3",
        kind: "road",
        severity: "low",
        districtIds: ["bodrum"],
        appliesToModes: ["bus", "road"],
        penaltyMin: 8,
        message: "⚠️ Trafik: Bodrum",
        source: "Basın Teyidi",
      },
    ];

    const unique = deduplicateDisruptions(raw);
    expect(unique).toHaveLength(1);
    expect(unique[0].severity).toBe("high");

    const plan = planRoute({
      fromNodeId: "bodrum",
      toNodeId: "bjv",
      departAt: DAYTIME_0900,
      disruptions: raw,
      travelMode: "transit",
    });
    expect(plan.warnings).toHaveLength(1);
  });
});
