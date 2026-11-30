// src/lib/geoUtils.ts
// Lightweight, tree-shakeable Turf.js v7 geospatial helpers for Muğla's 13 districts
// and multimodal transit stops.

import { distance } from "@turf/distance";
import { point } from "@turf/helpers";

export type GeoCoord = { lat: number; lon: number } | { lat: number; lng: number };

export interface GeoCandidateBase {
  id?: string;
  slug?: string;
  name: string;
  nameEn?: string;
  lat: number;
  lon?: number;
  lng?: number;
}

export interface FindNearestOptions {
  /**
   * Maximum geodesic snap distance in kilometers.
   * Coordinates farther than this limit are NOT silently matched (`match: null`)
   * and are explicitly flagged as out-of-range / external.
   * Defaults to 35 km.
   */
  maxDistanceKm?: number;
}

export interface NearestMatchResult<T extends GeoCandidateBase> {
  /** Matched district or stop ONLY when within `maxDistanceKm`; otherwise `null`. */
  match: T | null;
  /** Closest candidate regardless of threshold, retained for transparent external-hub labeling. */
  nearestCandidate: T | null;
  /** Geodesic distance in kilometers to `nearestCandidate` (`Infinity` if invalid/empty). */
  distanceKm: number;
  /** True when `nearestCandidate` is within `maxDistanceKm`. */
  withinRange: boolean;
  /** True when coordinates are invalid or exceed `maxDistanceKm`. */
  isOutOfRange: boolean;
  /** Applied maximum snap distance in kilometers. */
  maxDistanceKm: number;
  /** Human-readable Turkish attribution label (explicitly marks out-of-range/external points). */
  labelTr: string;
  /** Human-readable English attribution label (explicitly marks out-of-range/external points). */
  labelEn: string;
}

/**
 * Default snap radius (km) covering Muğla's 13 districts and airport corridors
 * (e.g. Turgutreis ↔ Bodrum ~15.5 km, Fethiye ↔ DLM ~31.5 km, Bodrum ↔ BJV ~31.6 km)
 * while rejecting out-of-province coordinates (e.g. Didim ~40.6 km, İzmir ~135 km, İstanbul ~420 km).
 */
export const DEFAULT_SNAP_MAX_DISTANCE_KM = 35;

/**
 * Tighter snap radius (km) for the dense local Muğla transit-stop network
 * (districts, neighborhoods, piers, airports): covers remote peninsulas (e.g. Bozburun ~20.9 km)
 * while rejecting cross-gulf external cities (e.g. Didim ~27.4 km across Güllük Bay).
 */
export const TRANSIT_STOP_SNAP_MAX_DISTANCE_KM = 25;

function readLon(coord: { lon?: number; lng?: number }): number {
  if (typeof coord.lon === "number") return coord.lon;
  if (typeof coord.lng === "number") return coord.lng;
  return NaN;
}

/** Validates WGS-84 latitude/longitude bounds (`lat ∈ [-90, 90]`, `lon/lng ∈ [-180, 180]`). */
export function isValidCoordinate(
  coord: { lat?: number; lon?: number; lng?: number } | null | undefined
): boolean {
  if (!coord || typeof coord.lat !== "number") return false;
  const lon = readLon(coord);
  return (
    Number.isFinite(coord.lat) &&
    Number.isFinite(lon) &&
    coord.lat >= -90 &&
    coord.lat <= 90 &&
    lon >= -180 &&
    lon <= 180
  );
}

/**
 * Calculates geodesic distance in kilometers between two WGS-84 coordinates
 * using modular Turf.js (`@turf/distance` + `@turf/helpers`).
 * Returns `NaN` if either coordinate is invalid/out of WGS-84 bounds.
 */
export function calculateDistanceKm(from: GeoCoord, to: GeoCoord): number {
  if (!isValidCoordinate(from) || !isValidCoordinate(to)) {
    return NaN;
  }
  const fromLon = readLon(from);
  const toLon = readLon(to);
  return distance(point([fromLon, from.lat]), point([toLon, to.lat]), {
    units: "kilometers",
  });
}

/**
 * Finds the nearest Muğla district or transit stop to `targetPoint` using Turf.js
 * geodesic distance with a strict `maxDistanceKm` guard.
 *
 * If the closest candidate exceeds `maxDistanceKm`, `match` is `null` and
 * `isOutOfRange` is `true`, with explicit TR/EN labels identifying the nearest hub
 * and distance so external/out-of-bounds coordinates are never silently snapped.
 */
export function findNearestDistrictOrStop<T extends GeoCandidateBase>(
  targetPoint: GeoCoord,
  candidates: readonly T[],
  options: FindNearestOptions = {}
): NearestMatchResult<T> {
  const maxDistanceKm =
    typeof options.maxDistanceKm === "number" && options.maxDistanceKm >= 0
      ? options.maxDistanceKm
      : DEFAULT_SNAP_MAX_DISTANCE_KM;

  if (!isValidCoordinate(targetPoint) || !Array.isArray(candidates) || candidates.length === 0) {
    return {
      match: null,
      nearestCandidate: null,
      distanceKm: Infinity,
      withinRange: false,
      isOutOfRange: true,
      maxDistanceKm,
      labelTr: "Geçersiz veya kapsam dışı koordinat",
      labelEn: "Invalid or out-of-bounds coordinate",
    };
  }

  let bestCandidate: T | null = null;
  let bestDistanceKm = Infinity;

  for (const candidate of candidates) {
    if (!isValidCoordinate(candidate)) continue;
    const candidateLon = readLon(candidate);
    const d = calculateDistanceKm(targetPoint, { lat: candidate.lat, lon: candidateLon });
    if (Number.isFinite(d) && d < bestDistanceKm) {
      bestDistanceKm = d;
      bestCandidate = candidate;
    }
  }

  if (!bestCandidate || !Number.isFinite(bestDistanceKm)) {
    return {
      match: null,
      nearestCandidate: null,
      distanceKm: Infinity,
      withinRange: false,
      isOutOfRange: true,
      maxDistanceKm,
      labelTr: "Eşleşen Muğla ilçesi veya durak bulunamadı",
      labelEn: "No matching Muğla district or stop found",
    };
  }

  const roundedKm = Math.round(bestDistanceKm * 100) / 100;
  const displayKm = roundedKm.toFixed(1);
  const nameTr = bestCandidate.name;
  const nameEn = bestCandidate.nameEn || bestCandidate.name;

  if (bestDistanceKm <= maxDistanceKm) {
    return {
      match: bestCandidate,
      nearestCandidate: bestCandidate,
      distanceKm: roundedKm,
      withinRange: true,
      isOutOfRange: false,
      maxDistanceKm,
      labelTr: `${nameTr} (${displayKm} km)`,
      labelEn: `${nameEn} (${displayKm} km)`,
    };
  }

  const limitLabel = Number.isFinite(maxDistanceKm) ? `${maxDistanceKm} km` : "∞";
  return {
    match: null,
    nearestCandidate: bestCandidate,
    distanceKm: roundedKm,
    withinRange: false,
    isOutOfRange: true,
    maxDistanceKm,
    labelTr: `Kapsam dışı / Harici konum — En yakın merkez: ${nameTr} (${displayKm} km > ${limitLabel} sınırı)`,
    labelEn: `Out of range / External location — Nearest hub: ${nameEn} (${displayKm} km > ${limitLabel} limit)`,
  };
}
