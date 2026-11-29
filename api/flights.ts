import type { IncomingMessage, ServerResponse } from "node:http";

type VercelRequest = IncomingMessage & { method?: string; url?: string };
type VercelResponse = ServerResponse & {
  status?: (code: number) => VercelResponse;
  json?: (body: unknown) => void;
};

export interface FlightRecord {
  callsign: string;
  flight_no: string;
  airline: string;
  airport: "DLM" | "BJV";
  origin_or_dest: string;
  direction: "arrival" | "departure" | "approach";
  status: string;
  altitude_ft: number | null;
  speed_kts: number | null;
  distance_km: number | null;
  aircraft_type?: string;
  is_reference?: boolean;
}

export interface FlightsApiPayload {
  ok: true;
  source: "adsb" | "reference";
  /** Canlı veri sağlayıcısı (legacy 'source' alanı korunur) */
  provider?: "airplanes.live" | "opensky" | "reference";
  fetched_at: string;
  total_active: number;
  airports: {
    DLM: {
      iata: "DLM";
      name: string;
      active_count: number;
      daily_reference_flights: number;
      flights: FlightRecord[];
    };
    BJV: {
      iata: "BJV";
      name: string;
      active_count: number;
      daily_reference_flights: number;
      flights: FlightRecord[];
    };
  };
  flights: FlightRecord[];
  reference_note?: string;
}

const AIRPORTS = [
  { iata: "DLM" as const, name: "Dalaman Havalimanı", lat: 36.7167, lon: 28.7833, dailyRef: 118 },
  { iata: "BJV" as const, name: "Milas-Bodrum Havalimanı", lat: 37.2529, lon: 27.6643, dailyRef: 104 },
];

// DLM + BJV'yi kapsayan 100 NM yarıçap merkezi (airplanes.live point sorgusu)
const RADAR_CENTER = { lat: 36.95, lon: 28.25, radiusNm: 100 };
const AIRPLANES_LIVE_URL = `https://api.airplanes.live/v2/point/${RADAR_CENTER.lat}/${RADAR_CENTER.lon}/${RADAR_CENTER.radiusNm}`;
const OPENSKY_URL =
  "https://opensky-network.org/api/states/all?lamin=36.3&lomin=27.0&lamax=37.6&lomax=29.5";

const AIRLINE_MAP: Record<string, string> = {
  THY: "Türk Hava Yolları",
  PGT: "Pegasus",
  SXS: "SunExpress",
  VF: "AJet",
  TKJ: "AJet",
  OHY: "Onur Air",
  CXI: "Corendon",
  CAI: "Corendon",
  BAW: "British Airways",
  EZY: "easyJet",
  EXS: "Jet2",
  TOM: "TUI Airways",
  DLH: "Lufthansa",
  CFG: "Condor",
  RYR: "Ryanair",
};

const REFERENCE_FLIGHTS: FlightRecord[] = [
  {
    callsign: "THY2558",
    flight_no: "TK 2558",
    airline: "Türk Hava Yolları",
    airport: "DLM",
    origin_or_dest: "İstanbul (IST)",
    direction: "arrival",
    status: "Planlı",
    altitude_ft: null,
    speed_kts: null,
    distance_km: null,
    aircraft_type: "B738",
    is_reference: true,
  },
  {
    callsign: "PGT2292",
    flight_no: "PC 2292",
    airline: "Pegasus",
    airport: "DLM",
    origin_or_dest: "Sabiha Gökçen (SAW)",
    direction: "arrival",
    status: "Planlı",
    altitude_ft: null,
    speed_kts: null,
    distance_km: null,
    aircraft_type: "A20N",
    is_reference: true,
  },
  {
    callsign: "TKJ4136",
    flight_no: "VF 4136",
    airline: "AJet",
    airport: "DLM",
    origin_or_dest: "Ankara (ESB)",
    direction: "departure",
    status: "Planlı",
    altitude_ft: null,
    speed_kts: null,
    distance_km: null,
    aircraft_type: "B738",
    is_reference: true,
  },
  {
    callsign: "SXS512",
    flight_no: "XQ 512",
    airline: "SunExpress",
    airport: "DLM",
    origin_or_dest: "Londra (LGW)",
    direction: "arrival",
    status: "Planlı",
    altitude_ft: null,
    speed_kts: null,
    distance_km: null,
    aircraft_type: "B738",
    is_reference: true,
  },
  {
    callsign: "THY2514",
    flight_no: "TK 2514",
    airline: "Türk Hava Yolları",
    airport: "BJV",
    origin_or_dest: "İstanbul (IST)",
    direction: "arrival",
    status: "Planlı",
    altitude_ft: null,
    speed_kts: null,
    distance_km: null,
    aircraft_type: "A321",
    is_reference: true,
  },
  {
    callsign: "PGT2244",
    flight_no: "PC 2244",
    airline: "Pegasus",
    airport: "BJV",
    origin_or_dest: "Sabiha Gökçen (SAW)",
    direction: "departure",
    status: "Planlı",
    altitude_ft: null,
    speed_kts: null,
    distance_km: null,
    aircraft_type: "A21N",
    is_reference: true,
  },
  {
    callsign: "TKJ4122",
    flight_no: "VF 4122",
    airline: "AJet",
    airport: "BJV",
    origin_or_dest: "Ankara (ESB)",
    direction: "arrival",
    status: "Planlı",
    altitude_ft: null,
    speed_kts: null,
    distance_km: null,
    aircraft_type: "B738",
    is_reference: true,
  },
  {
    callsign: "EZY8841",
    flight_no: "U2 8841",
    airline: "easyJet",
    airport: "BJV",
    origin_or_dest: "Londra (LGW)",
    direction: "departure",
    status: "Planlı",
    altitude_ft: null,
    speed_kts: null,
    distance_km: null,
    aircraft_type: "A320",
    is_reference: true,
  },
];

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function inferAirline(callsign: string): string {
  const clean = callsign.trim().toUpperCase();
  const prefix3 = clean.slice(0, 3);
  const prefix2 = clean.slice(0, 2);
  return AIRLINE_MAP[prefix3] || AIRLINE_MAP[prefix2] || "Ticari Uçuş";
}

interface NormalizedAircraft {
  callsign: string;
  lat: number;
  lon: number;
  altitudeFt: number | null;
  onGround: boolean;
  speedKts: number | null;
  verticalRateFpm: number | null;
  aircraftType?: string;
}

function pickNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/** airplanes.live / readsb v2 formatını normalize eder. */
function parseAirplanesLive(json: unknown): NormalizedAircraft[] {
  const list = (json as { ac?: unknown[] } | null)?.ac;
  if (!Array.isArray(list)) return [];
  const out: NormalizedAircraft[] = [];
  for (const raw of list) {
    const ac = raw as Record<string, unknown>;
    const lat = pickNumber(ac.lat);
    const lon = pickNumber(ac.lon);
    if (lat === null || lon === null) continue;
    const onGround = ac.alt_baro === "ground";
    const altitudeFt = onGround ? 0 : pickNumber(ac.alt_baro);
    out.push({
      callsign: String(ac.flight ?? ac.hex ?? "").trim().toUpperCase(),
      lat,
      lon,
      altitudeFt,
      onGround,
      speedKts: pickNumber(ac.gs),
      verticalRateFpm: pickNumber(ac.baro_rate),
      aircraftType: typeof ac.t === "string" ? ac.t : undefined,
    });
  }
  return out;
}

/** OpenSky Network states/all formatını normalize eder (metrik → emperyal dönüşüm). */
function parseOpenSky(json: unknown): NormalizedAircraft[] {
  const states = (json as { states?: unknown[] } | null)?.states;
  if (!Array.isArray(states)) return [];
  const out: NormalizedAircraft[] = [];
  for (const raw of states) {
    if (!Array.isArray(raw)) continue;
    const callsign = String(raw[1] ?? "").trim().toUpperCase();
    const lon = pickNumber(raw[5]);
    const lat = pickNumber(raw[6]);
    if (lat === null || lon === null) continue;
    const altMeters = pickNumber(raw[7]);
    const onGround = raw[8] === true;
    const velocityMs = pickNumber(raw[9]);
    const verticalMs = pickNumber(raw[11]);
    out.push({
      callsign: callsign || String(raw[0] ?? "").toUpperCase(),
      lat,
      lon,
      altitudeFt: altMeters === null ? null : Math.round(altMeters * 3.28084),
      onGround,
      speedKts: velocityMs === null ? null : Math.round(velocityMs * 1.94384),
      verticalRateFpm: verticalMs === null ? null : Math.round(verticalMs * 196.85),
    });
  }
  return out;
}

async function fetchJson(url: string, timeoutMs = 6000): Promise<unknown | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: "application/json", "User-Agent": "MuglaMonitor/2.0" },
    });
    if (!resp.ok) return null;
    return await resp.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Önce airplanes.live, olmazsa OpenSky. Asla ham teknik hata dışarı sızmaz. */
async function fetchLiveAircraft(): Promise<{
  provider: "airplanes.live" | "opensky" | null;
  aircraft: NormalizedAircraft[];
}> {
  const primary = await fetchJson(AIRPLANES_LIVE_URL);
  if (primary) {
    const aircraft = parseAirplanesLive(primary);
    return { provider: "airplanes.live", aircraft };
  }
  const fallback = await fetchJson(OPENSKY_URL);
  if (fallback) {
    const aircraft = parseOpenSky(fallback);
    return { provider: "opensky", aircraft };
  }
  return { provider: null, aircraft: [] };
}

/**
 * Canlı uçakları en yakın havalimanına (DLM/BJV) atar; transit geçişleri
 * (60 km dışı + 22.000 ft üstü) filtreler. Her uçak yalnızca bir havalimanına sayılır.
 */
export function attributeAircraftToAirports(aircraft: NormalizedAircraft[]): Record<"DLM" | "BJV", FlightRecord[]> {
  const result: Record<"DLM" | "BJV", FlightRecord[]> = { DLM: [], BJV: [] };
  for (const ac of aircraft) {
    let bestAirport = AIRPORTS[0];
    let bestDist = Infinity;
    for (const airport of AIRPORTS) {
      const d = haversineKm(airport.lat, airport.lon, ac.lat, ac.lon);
      if (d < bestDist) {
        bestDist = d;
        bestAirport = airport;
      }
    }
    if (bestDist > 60) continue;
    if (ac.altitudeFt !== null && ac.altitudeFt > 22000) continue;
    if (!ac.callsign) continue;

    const distKm = Math.round(bestDist * 10) / 10;
    const rate = ac.verticalRateFpm ?? 0;
    const direction: FlightRecord["direction"] = ac.onGround
      ? "arrival"
      : rate < -250
        ? "arrival"
        : rate > 250
          ? "departure"
          : "approach";

    result[bestAirport.iata].push({
      callsign: ac.callsign,
      flight_no: ac.callsign,
      airline: inferAirline(ac.callsign),
      airport: bestAirport.iata,
      origin_or_dest: `${bestAirport.name} (${distKm} km)`,
      direction,
      status: ac.onGround
        ? "Alanda"
        : direction === "arrival"
          ? "İniş Yaklaşması"
          : direction === "departure"
            ? "Tırmanışta"
            : "Bölge Trafiği",
      altitude_ft: ac.altitudeFt,
      speed_kts: ac.speedKts === null ? null : Math.round(ac.speedKts),
      distance_km: distKm,
      aircraft_type: ac.aircraftType,
      is_reference: false,
    });
  }
  return result;
}

let cachedPayload: { data: FlightsApiPayload; expiresAt: number } | null = null;

export function buildReferenceFlightsPayload(nowIso = new Date().toISOString()): FlightsApiPayload {
  const dlmFlights = REFERENCE_FLIGHTS.filter((f) => f.airport === "DLM");
  const bjvFlights = REFERENCE_FLIGHTS.filter((f) => f.airport === "BJV");
  return {
    ok: true,
    source: "reference",
    provider: "reference",
    fetched_at: nowIso,
    total_active: REFERENCE_FLIGHTS.length,
    airports: {
      DLM: {
        iata: "DLM",
        name: "Dalaman Havalimanı",
        active_count: dlmFlights.length,
        daily_reference_flights: 118,
        flights: dlmFlights,
      },
      BJV: {
        iata: "BJV",
        name: "Milas-Bodrum Havalimanı",
        active_count: bjvFlights.length,
        daily_reference_flights: 104,
        flights: bjvFlights,
      },
    },
    flights: REFERENCE_FLIGHTS,
    reference_note: "DHMİ / DLM-BJV Referans Sefer Çizelgesi",
  };
}

export async function getFlightsPayload(): Promise<FlightsApiPayload> {
  const now = Date.now();
  if (cachedPayload && cachedPayload.expiresAt > now) {
    return cachedPayload.data;
  }

  const { provider, aircraft } = await fetchLiveAircraft();
  const nowIso = new Date().toISOString();

  if (provider) {
    const byAirport = attributeAircraftToAirports(aircraft);
    const allLive = [...byAirport.DLM, ...byAirport.BJV];
    const payload: FlightsApiPayload = {
      ok: true,
      source: "adsb",
      provider,
      fetched_at: nowIso,
      total_active: allLive.length,
      airports: {
        DLM: {
          iata: "DLM",
          name: "Dalaman Havalimanı",
          active_count: byAirport.DLM.length,
          daily_reference_flights: 118,
          flights: byAirport.DLM,
        },
        BJV: {
          iata: "BJV",
          name: "Milas-Bodrum Havalimanı",
          active_count: byAirport.BJV.length,
          daily_reference_flights: 104,
          flights: byAirport.BJV,
        },
      },
      flights: allLive,
    };
    cachedPayload = { data: payload, expiresAt: now + 30_000 };
    return payload;
  }

  const fallback = buildReferenceFlightsPayload(nowIso);
  cachedPayload = { data: fallback, expiresAt: now + 120_000 };
  return fallback;
}

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Accept",
};
const CACHE_CONTROL = "public, s-maxage=30, stale-while-revalidate=60";

export default async function handler(req: VercelRequest, res: VercelResponse) {
  for (const [key, value] of Object.entries(CORS_HEADERS)) res.setHeader(key, value);
  res.setHeader("Cache-Control", CACHE_CONTROL);

  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    res.end();
    return;
  }

  const payload = await getFlightsPayload();

  if (typeof res.status === "function" && typeof res.json === "function") {
    return res.status(200).json(payload);
  }
  res.statusCode = 200;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(payload));
}
