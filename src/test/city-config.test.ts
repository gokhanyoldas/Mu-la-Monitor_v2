import { describe, it, expect } from "vitest";
import {
  ACTIVE_CITY_CONFIG,
  MUGLA_CITY_CONFIG,
  resolveCityDistrict,
  isCoordinateInCityBBox,
} from "@/config/city.config";

describe("city.config.ts — multi-city reusable core (Faz A)", () => {
  it("defines Muğla with all 13 canonical districts including Menteşe and Datça", () => {
    expect(ACTIVE_CITY_CONFIG.id).toBe("mugla");
    expect(ACTIVE_CITY_CONFIG.plateCode).toBe("48");
    expect(ACTIVE_CITY_CONFIG.canonicalCenterDistrict).toBe("Menteşe");
    expect(ACTIVE_CITY_CONFIG.districts).toHaveLength(13);

    const names = ACTIVE_CITY_CONFIG.districts.map((d) => d.name);
    expect(names).toContain("Menteşe");
    expect(names).toContain("Datça");
    expect(names).toContain("Kavaklıdere");
    expect(names).not.toContain("Muğla Merkez");
  });

  it("maps legacy 'Muğla Merkez' alias to canonical Menteşe and resolves slugs", () => {
    expect(resolveCityDistrict("Muğla Merkez")?.name).toBe("Menteşe");
    expect(resolveCityDistrict("datca")?.name).toBe("Datça");
    expect(resolveCityDistrict("koycegiz")?.name).toBe("Köyceğiz");
    expect(resolveCityDistrict("bilinmeyen-ilce")).toBeUndefined();
  });

  it("enforces $0 civic core rules, M 3.0 threshold, approval queue gate, and MapLibre/OpenFreeMap", () => {
    expect(MUGLA_CITY_CONFIG.civicCoreRules.monthlyBudgetCeilingUsd).toBe(0);
    expect(MUGLA_CITY_CONFIG.civicCoreRules.citizenCoreFreeAndAdFree).toBe(true);
    expect(MUGLA_CITY_CONFIG.civicCoreRules.minSingleSourceEarthquakeMagnitude).toBe(3.0);
    expect(MUGLA_CITY_CONFIG.civicCoreRules.requireApprovalQueueForEntityGraph).toBe(true);
    expect(MUGLA_CITY_CONFIG.civicCoreRules.mapTileOrigin).toBe("https://tiles.openfreemap.org");
  });

  it("validates coordinates against Muğla bounding box", () => {
    expect(isCoordinateInCityBBox(37.2153, 28.3636)).toBe(true); // Menteşe
    expect(isCoordinateInCityBBox(36.7278, 27.6869)).toBe(true); // Datça
    expect(isCoordinateInCityBBox(41.0082, 28.9784)).toBe(false); // İstanbul
    expect(isCoordinateInCityBBox(null, 28.36)).toBe(false);
  });
});
