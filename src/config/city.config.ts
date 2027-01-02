// src/config/city.config.ts
// Çok şehirli açık sivil monitör çekirdek yapılandırması (Faz A).
// Muğla Monitör v2'nin il, ilçe, koordinat, ulaşım, harita ve resmî kaynak
// tanımlarını tek modüler sözleşmede toplar; yeni bir il eklemek için
// yalnızca yeni bir CityConfig örneği ve ilgili ulaşım/kaynak adaptörü gerekir.

import { DISTRICTS, type District } from "@/data/districts";
import { MUGLA_BBOX } from "@/lib/muglaRelevance";

export interface CityBoundingBox {
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
}

export interface CityTransitAdapterConfig {
  operatorName: string;
  secondaryOperators: string[];
  officialPortalUrl: string;
  dailySyncCronTrt: string;
  scheduleTable: string;
}

export interface CityOfficialSources {
  governorshipUrl: string;
  protocolListUrl: string;
  municipalityUrl: string;
  waterUtilityName: string;
  electricityUtilityName: string;
}

export interface CityCivicCoreRules {
  monthlyBudgetCeilingUsd: number;
  citizenCoreFreeAndAdFree: boolean;
  minSingleSourceEarthquakeMagnitude: number;
  requireApprovalQueueForEntityGraph: boolean;
  mapEngine: "maplibre-openfreemap";
  mapTileOrigin: string;
}

export interface CityConfig {
  id: string;
  name: string;
  brandTitle: string;
  subtitleTr: string;
  subtitleEn: string;
  plateCode: string;
  timezone: string;
  defaultLocale: "tr-TR";
  canonicalCenterDistrict: string;
  center: { lat: number; lng: number };
  boundingBox: CityBoundingBox;
  districts: readonly District[];
  transit: CityTransitAdapterConfig;
  officialSources: CityOfficialSources;
  civicCoreRules: CityCivicCoreRules;
}

export const MUGLA_CITY_CONFIG: CityConfig = Object.freeze({
  id: "mugla",
  name: "Muğla",
  brandTitle: "Muğla Monitör",
  subtitleTr: "Muğla'nın 13 ilçesi için açık sivil istihbarat ve şehir meydanı",
  subtitleEn: "Open civic intelligence & living town square for all 13 districts of Muğla",
  plateCode: "48",
  timezone: "Europe/Istanbul",
  defaultLocale: "tr-TR",
  canonicalCenterDistrict: "Menteşe",
  center: { lat: 37.2153, lng: 28.3636 },
  boundingBox: MUGLA_BBOX,
  districts: DISTRICTS,
  transit: {
    operatorName: "MUTTAŞ",
    secondaryOperators: ["ÖTT"],
    officialPortalUrl: "https://ulasim.muttas.com.tr",
    dailySyncCronTrt: "04:15",
    scheduleTable: "bus_schedule",
  },
  officialSources: {
    governorshipUrl: "https://www.mugla.gov.tr",
    protocolListUrl: "https://www.mugla.gov.tr/il-protokol-listesi",
    municipalityUrl: "https://www.mugla.bel.tr",
    waterUtilityName: "MUSKİ",
    electricityUtilityName: "ADM Elektrik",
  },
  civicCoreRules: {
    monthlyBudgetCeilingUsd: 0,
    citizenCoreFreeAndAdFree: true,
    minSingleSourceEarthquakeMagnitude: 3.0,
    requireApprovalQueueForEntityGraph: true,
    mapEngine: "maplibre-openfreemap" as const,
    mapTileOrigin: "https://tiles.openfreemap.org",
  },
});

/** Aktif dağıtım şehir yapılandırması (varsayılan: Muğla). */
export const ACTIVE_CITY_CONFIG: CityConfig = MUGLA_CITY_CONFIG;

function normalizeDistrictLookup(value: string): string {
  return value
    .trim()
    .toLocaleLowerCase("tr-TR")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/ı/g, "i")
    .replace(/[^a-z0-9]+/g, "");
}

/** Verilen ilçe adı, slug veya takma addan (ör. "Muğla Merkez" → "Menteşe") kanonik ilçeyi çözer. */
export function resolveCityDistrict(
  query: string | null | undefined,
  config: CityConfig = ACTIVE_CITY_CONFIG
): District | undefined {
  if (!query) return undefined;
  const target = normalizeDistrictLookup(query);
  if (!target) return undefined;

  if (target === "muglamerkez" || target === "muglamerkezi" || target === "merkez") {
    return config.districts.find((d) => d.name === config.canonicalCenterDistrict);
  }

  return config.districts.find((district) =>
    [district.slug, district.name, ...district.aliases].some(
      (candidate) => normalizeDistrictLookup(candidate) === target
    )
  );
}

/** Verilen koordinatın aktif şehrin coğrafi kutusunda olup olmadığını döndürür. */
export function isCoordinateInCityBBox(
  lat: number | null | undefined,
  lng: number | null | undefined,
  config: CityConfig = ACTIVE_CITY_CONFIG
): boolean {
  if (lat == null || lng == null || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    return false;
  }
  const { minLat, maxLat, minLng, maxLng } = config.boundingBox;
  return lat >= minLat && lat <= maxLat && lng >= minLng && lng <= maxLng;
}
