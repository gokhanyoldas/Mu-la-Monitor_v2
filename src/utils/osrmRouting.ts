// OSRM + OpenStreetMap tüketen serbest rota aracı (0 USD).
// - Geocoding: Nominatim (Muğla öncelikli viewbox) — PlacePicker tarafında kullanılır.
// - Rota: https://router.project-osrm.org/route/v1/{driving|foot}/... (steps=true, overview=full).
// - Adımlar: maneuver / sokak adı / mesafe / süre.

export interface GeoCoordinate {
  lat: number;
  lon: number;
}

export interface OsrmStepInfo {
  maneuver: string;
  street: string;
  distanceKm: number;
  durationMin: number;
}

export interface OsrmRouteResult {
  steps: OsrmStepInfo[];
  distanceKm: number;
  durationMin: number;
  /** [lon, lat] geometrisi (draw için) */
  geometry: [number, number][];
}

interface OsrmStepRaw {
  maneuver?: { type?: string; modifier?: string; instruction?: string };
  name?: string;
  distance?: number;
  duration?: number;
}

interface OsrmRouteRaw {
  code?: string;
  message?: string;
  geometry?: { coordinates?: [number, number][] };
  legs?: { steps?: OsrmStepRaw[] }[];
}

const OSRM_BASE = "https://router.project-osrm.org/route/v1";

/**
 * İki koordinat arasında OSRM ile yollar; adımlar (steps=true) döner.
 * Zaman aşımı 10 sn; !res.ok → null.
 */
export async function fetchOsrmRoute(
  origin: GeoCoordinate,
  destination: GeoCoordinate,
  mode: "driving" | "foot" = "driving"
): Promise<OsrmRouteResult | null> {
  const url = `${OSRM_BASE}/${mode}/${origin.lon},${origin.lat};${destination.lon},${destination.lat}?steps=true&overview=full`;
  let resp: Response;
  try {
    resp = await fetch(url, { signal: AbortSignal.timeout(10000) });
  } catch {
    return null;
  }
  if (!resp.ok) return null;
  const json = (await resp.json()) as OsrmRouteRaw;
  if (!json || !Array.isArray(json.legs) || json.legs.length === 0 || !json.geometry?.coordinates || json.geometry.coordinates.length < 2) {
    return null;
  }

  const steps: OsrmStepInfo[] = (json.legs[0].steps ?? []).map((s) => ({
    maneuver: s.maneuver?.instruction ?? s.maneuver?.type ?? "Yol aşımı",
    street: s.name ?? "",
    distanceKm: (s.distance ?? 0) / 1000,
    durationMin: (s.duration ?? 0) / 60,
  }));

  let distanceKm = 0;
  let durationMin = 0;
  for (const s of steps) {
    distanceKm += s.distanceKm;
    durationMin += s.durationMin;
  }
  if (steps.length === 0) {
    // Adım yoksa toplam mesafe/süre geometriden hesapla
    for (let i = 1; i < json.geometry.coordinates.length; i++) {
      const dx = json.geometry.coordinates[i][0] - json.geometry.coordinates[i - 1][0];
      const dy = json.geometry.coordinates[i][1] - json.geometry.coordinates[i - 1][1];
      distanceKm += Math.hypot(dx, dy) * 111.32;
    }
    durationMin = steps.length > 0 ? steps[0].durationMin : 0;
  }

  return {
    steps,
    distanceKm,
    durationMin,
    geometry: json.geometry.coordinates,
  };
}
