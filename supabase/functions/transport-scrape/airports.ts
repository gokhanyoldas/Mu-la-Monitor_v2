// adsb.fi / hava kodu doğrulama katmanı (test edilebilir).
// - Gelen airport kodları sadece DLM/BJV allowlist'ine tabidir (trim, uppercase, dedupe, max 2).
// - Boş/ geçersizse güvenli varsayılan ["DLM", "BJV"] döner.
// - scrapeAdsbAirports dış istekleri mapWithConcurrency limit=2 ile sınırlandırır.

import { mapWithConcurrency } from "../_shared/fetch.ts";

const AIRPORT_CODE_ALLOWLIST: ReadonlySet<string> = new Set(["DLM", "BJV"]);

export function normalizeAirportCodes(input: unknown): string[] {
  const fallback = ["DLM", "BJV"];
  if (!Array.isArray(input)) return fallback;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of input) {
    if (typeof item !== "string") continue;
    const code = item.trim().toUpperCase();
    if (!AIRPORT_CODE_ALLOWLIST.has(code)) continue;
    if (seen.has(code)) continue;
    seen.add(code);
    out.push(code);
    if (out.length >= 2) break;
  }
  return out.length > 0 ? out : fallback;
}

// adsb.fi open-data API: havalimanı merkezli canlı uçaklar (Firecrawl key gerektirmez).
const ADS_B_AC_CENTERS: Record<string, { lat: number; lon: number; name: string }> = {
  DLM: { lat: 36.7167, lon: 28.7833, name: "Dalaman Havalimanı" },
  BJV: { lat: 37.2529, lon: 27.6643, name: "Milas-Bodrum Havalimanı" },
};

export async function scrapeAdsbAirports(codes: string[]): Promise<any> {
  const airports = await mapWithConcurrency(
    codes,
    2,
    async (code) => {
      const center = ADS_B_AC_CENTERS[code];
      if (!center) {
        return { code, name: code, departures: [], arrivals: [], source: "adsb.fi" };
      }
      try {
        const res = await fetch(
          `https://opendata.adsb.fi/api/v3/lat/${center.lat}/lon/${center.lon}/dist/40`,
          { headers: { "User-Agent": "MuglaMonitor/1.0" }, signal: AbortSignal.timeout(12000) },
        );
        if (!res.ok) return { code, name: center.name, departures: [], arrivals: [], source: "adsb.fi" };
        const json = await res.json();
        const ac: any[] = json?.ac ?? [];

        // Havalimanı merkezine mesafe: 40 NM yarıçap içindeyken; 25 km'den uzaksa "geçiş" (transit).
        const km = (a: any) => {
          const dLat = (a.lat - center.lat) * 111.32;
          const dLon = (a.lon - center.lon) * 111.32 * Math.cos((center.lat * Math.PI) / 180);
          return Math.round(Math.sqrt(dLat * dLat + dLon * dLon));
        };

        const flights = ac.map((a: any) => ({
          flightNo: String(a.flight ?? a.callsign ?? "").trim(),
          airline: a.airline || a.desc || "",
          destination: a.hex ?? "",
          scheduled: "",
          estimated: "",
          status: "en_route",
          altitude: Number.isFinite(a.alt_baro) ? a.alt_baro : a.alt_geom ?? undefined,
          velocity: a.gs ?? undefined,
          distance_km: km(a),
          aircraft_type: a.t || "",
          is_transit: (a.distance_k_export ?? km(a)) > 25,
        }));

        return { code, name: center.name, departures: flights, arrivals: [], source: "adsb.fi" };
      } catch {
        return { code, name: center.name, departures: [], arrivals: [], source: "adsb.fi" };
      }
    },
  );
  return airports;
}
