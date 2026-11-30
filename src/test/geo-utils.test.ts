import { describe, it, expect } from "vitest";
import {
  calculateDistanceKm,
  DEFAULT_SNAP_MAX_DISTANCE_KM,
  TRANSIT_STOP_SNAP_MAX_DISTANCE_KM,
  findNearestDistrictOrStop,
  isValidCoordinate,
} from "@/lib/geoUtils";
import { DISTRICTS, getNearestDistrict } from "@/data/districts";
import { MUGLA_TRANSIT_NODES, TRANSIT_NODE_BY_ID } from "@/utils/muglaTransitData";
import { nearestNodeMatch, planPlaceRoute } from "@/utils/muglaTransitGraph";

describe("Turf.js geoUtils — calculateDistanceKm & findNearestDistrictOrStop", () => {
  const bodrum = TRANSIT_NODE_BY_ID.bodrum;
  const turgutreis = TRANSIT_NODE_BY_ID.turgutreis;
  const fethiye = TRANSIT_NODE_BY_ID.fethiye;
  const dlm = TRANSIT_NODE_BY_ID.dlm;
  const bjv = TRANSIT_NODE_BY_ID.bjv;

  it("computes accurate geodesic distance for Bodrum–Turgutreis (~15.5 km)", () => {
    const dist = calculateDistanceKm(bodrum, turgutreis);
    const reverseDist = calculateDistanceKm(turgutreis, bodrum);

    expect(dist).toBeGreaterThan(14.5);
    expect(dist).toBeLessThan(16.5);
    expect(Math.abs(dist - reverseDist)).toBeLessThan(1e-9);
    expect(calculateDistanceKm(bodrum, bodrum)).toBe(0);
  });

  it("computes accurate geodesic distance for Fethiye–DLM (~31.5 km) and supports both lon/lng", () => {
    const fethiyeDistrict = DISTRICTS.find((d) => d.slug === "fethiye")!;
    const distFromNode = calculateDistanceKm(fethiye, dlm);
    const distFromDistrict = calculateDistanceKm(fethiyeDistrict, dlm);

    expect(distFromNode).toBeGreaterThan(30);
    expect(distFromNode).toBeLessThan(33);
    expect(distFromDistrict).toBeGreaterThan(30);
    expect(distFromDistrict).toBeLessThan(33);
  });

  it("snaps Turgutreis to Bodrum among Muğla's 13 districts and to Turgutreis among transit stops", () => {
    const districtRes = getNearestDistrict({ lat: turgutreis.lat, lon: turgutreis.lon });
    expect(districtRes.withinRange).toBe(true);
    expect(districtRes.isOutOfRange).toBe(false);
    expect(districtRes.match?.slug).toBe("bodrum");
    expect(districtRes.distanceKm).toBeGreaterThan(14.5);
    expect(districtRes.distanceKm).toBeLessThan(16.5);
    expect(districtRes.labelTr).toContain("Bodrum");

    const stopRes = findNearestDistrictOrStop(
      { lat: turgutreis.lat + 0.002, lon: turgutreis.lon - 0.002 },
      MUGLA_TRANSIT_NODES,
      { maxDistanceKm: 10 }
    );
    expect(stopRes.withinRange).toBe(true);
    expect(stopRes.match?.id).toBe("turgutreis");
    expect(stopRes.distanceKm).toBeLessThan(1);
  });

  it("snaps Fethiye to DLM among Muğla airports within default 35 km guard, and rejects when maxDistanceKm is tighter", () => {
    const airports = [bjv, dlm];

    const withinDefault = findNearestDistrictOrStop(fethiye, airports, {
      maxDistanceKm: DEFAULT_SNAP_MAX_DISTANCE_KM,
    });
    expect(withinDefault.withinRange).toBe(true);
    expect(withinDefault.isOutOfRange).toBe(false);
    expect(withinDefault.match?.id).toBe("dlm");
    expect(withinDefault.distanceKm).toBeGreaterThan(30);
    expect(withinDefault.distanceKm).toBeLessThan(33);

    const strictRejected = findNearestDistrictOrStop(fethiye, airports, {
      maxDistanceKm: 20,
    });
    expect(strictRejected.withinRange).toBe(false);
    expect(strictRejected.isOutOfRange).toBe(true);
    expect(strictRejected.match).toBeNull();
    expect(strictRejected.nearestCandidate?.id).toBe("dlm");
    expect(strictRejected.labelTr).toMatch(/Kapsam dışı|Harici/i);
    expect(strictRejected.labelTr).toContain(dlm.name);
    expect(strictRejected.labelEn).toMatch(/Out of range|External/i);
    expect(strictRejected.labelEn).toContain(dlm.nameEn);
  });

  it("guards against out-of-bounds / external coordinates (Didim, İstanbul, Atlantic, invalid WGS-84)", () => {
    // Didim (Aydın) — ~27.4 km across Güllük Bay from Gündoğan, ~40.6 km from Bodrum district center
    const didimRes = nearestNodeMatch(37.3755, 27.2675);
    expect(didimRes.match).toBeNull();
    expect(didimRes.withinRange).toBe(false);
    expect(didimRes.isOutOfRange).toBe(true);
    expect(didimRes.nearestCandidate).not.toBeNull();
    expect(didimRes.distanceKm).toBeGreaterThan(TRANSIT_STOP_SNAP_MAX_DISTANCE_KM);
    expect(didimRes.labelTr).toMatch(/Kapsam dışı|Harici/i);
    expect(didimRes.labelEn).toMatch(/Out of range|External/i);

    const didimDistrictRes = getNearestDistrict({ lat: 37.3755, lon: 27.2675 });
    expect(didimDistrictRes.match).toBeNull();
    expect(didimDistrictRes.isOutOfRange).toBe(true);
    expect(didimDistrictRes.distanceKm).toBeGreaterThan(DEFAULT_SNAP_MAX_DISTANCE_KM);

    // İstanbul — >400 km away
    const istanbulDistrictRes = getNearestDistrict({ lat: 41.0082, lon: 28.9784 });
    expect(istanbulDistrictRes.match).toBeNull();
    expect(istanbulDistrictRes.isOutOfRange).toBe(true);
    expect(istanbulDistrictRes.distanceKm).toBeGreaterThan(350);
    expect(istanbulDistrictRes.labelTr).toContain("35 km");

    // Null Island (0, 0) — thousands of km away
    const nullIslandRes = findNearestDistrictOrStop({ lat: 0, lon: 0 }, MUGLA_TRANSIT_NODES);
    expect(nullIslandRes.match).toBeNull();
    expect(nullIslandRes.isOutOfRange).toBe(true);
    expect(nullIslandRes.distanceKm).toBeGreaterThan(4000);

    // Invalid WGS-84 coordinates
    expect(isValidCoordinate({ lat: 95, lon: 28 })).toBe(false);
    expect(isValidCoordinate({ lat: 37, lon: 200 })).toBe(false);
    expect(Number.isNaN(calculateDistanceKm({ lat: 95, lon: 28 }, bodrum))).toBe(true);

    const invalidRes = findNearestDistrictOrStop({ lat: NaN, lon: 28 }, DISTRICTS);
    expect(invalidRes.match).toBeNull();
    expect(invalidRes.nearestCandidate).toBeNull();
    expect(invalidRes.isOutOfRange).toBe(true);
    expect(invalidRes.distanceKm).toBe(Infinity);
    expect(invalidRes.labelTr).toMatch(/Geçersiz/i);
    expect(invalidRes.labelEn).toMatch(/Invalid/i);
  });

  it("prevents out-of-range coordinates from silently snapping as local Muğla last-mile in planPlaceRoute", () => {
    const plan = planPlaceRoute({
      fromPlace: {
        id: "ext-istanbul-raw",
        name: "İstanbul Kadıköy",
        nameEn: "Istanbul Kadikoy",
        lat: 40.9909,
        lon: 29.0293,
        source: "nominatim",
        kind: "external",
        province: "İstanbul",
      },
      toPlace: {
        id: "bodrum",
        name: "Bodrum",
        nameEn: "Bodrum",
        lat: bodrum.lat,
        lon: bodrum.lon,
        source: "graph",
        kind: "district",
        province: "Muğla",
        graphNodeId: "bodrum",
      },
      departAt: new Date("2026-07-12T06:00:00Z"),
      travelMode: "transit",
    });

    expect(plan.found).toBe(true);
    expect(plan.legs[0].mode).toBe("flight");
    expect(plan.legs[0].toNodeId).toBe("bjv");
    expect(plan.legs[0].operator).toMatch(/Giriş Kapısı/i);
  });
});
