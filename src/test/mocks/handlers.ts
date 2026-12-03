/**
 * MSW v2 HTTP handlers for Muğla Monitor integration tests.
 *
 * These handlers intercept real network calls made by React Query hooks
 * (Open-Meteo weather, TomTom traffic, airplanes.live flights) so tests
 * can exercise 200 OK, 429, and 500 paths without fragile global.fetch stubs.
 *
 * Each handler can be overridden per-test via `server.use(...)` to simulate
 * error responses (429/500) and verify graceful fallback behavior.
 */

import { http, HttpResponse } from "msw";

// ── Realistic 200 OK response bodies ────────────────────────────────────────

/** Open-Meteo forecast API — current weather for Muğla (37.2153, 28.3636) */
export const OPEN_METEO_WEATHER_BODY = {
  current: {
    temperature_2m: 24.5,
    relative_humidity_2m: 55,
    wind_speed_10m: 12,
    weather_code: 1,
  },
  daily: {
    uv_index_max: [6.2],
  },
} as const;

/** Open-Meteo air-quality API — European AQI for Muğla */
export const OPEN_METEO_AIR_QUALITY_BODY = {
  current: {
    european_aqi: 42,
    pm2_5: 12.5,
    pm10: 18.3,
  },
} as const;

/** TomTom Traffic Flow Segment API — absolute speed for a Muğla district */
export const TOMTOM_TRAFFIC_BODY = {
  flowSegmentData: {
    currentSpeed: 45,
    freeFlowSpeed: 60,
    currentTravelTime: 120,
    freeFlowTravelTime: 90,
    confidence: 0.95,
    roadClosure: false,
  },
} as const;

/** airplanes.live v2 point query — live aircraft near DLM/BJV */
export const AIRPLANES_LIVE_BODY = {
  ac: [
    {
      flight: "THY123",
      lat: 36.72,
      lon: 28.78,
      alt_baro: 3000,
      gs: 200,
      baro_rate: -800,
      t: "B738",
    },
    {
      flight: "PCG4567",
      lat: 37.25,
      lon: 27.66,
      alt_baro: 5000,
      gs: 180,
      baro_rate: 600,
      t: "A320",
    },
  ],
  total: 2,
  pt: "2026-12-03T06:00:00.000Z",
} as const;

/** OpenSky Network states API — fallback live aircraft (metric units) */
export const OPENSKY_BODY = {
  time: 1733214000,
  states: [
    [
      "abc123",
      "THY9",
      "Turkey",
      0,
      0,
      28.78,
      36.72,
      3000,
      false,
      200,
      90,
      -5,
      null,
      null,
      null,
      false,
      0,
    ],
  ],
} as const;

// ── Base handlers (200 OK) ──────────────────────────────────────────────────

export const openMeteoWeatherHandler = http.get(
  "https://api.open-meteo.com/v1/forecast",
  () => HttpResponse.json(OPEN_METEO_WEATHER_BODY),
);

export const openMeteoAirQualityHandler = http.get(
  "https://air-quality-api.open-meteo.com/v1/air-quality",
  () => HttpResponse.json(OPEN_METEO_AIR_QUALITY_BODY),
);

export const tomtomTrafficHandler = http.get(
  "https://api.tomtom.com/traffic/services/4/flowSegmentData/absolute/18/json",
  () => HttpResponse.json(TOMTOM_TRAFFIC_BODY),
);

export const airplanesLiveHandler = http.get(
  "https://api.airplanes.live/v2/point/36.95/28.25/100",
  () => HttpResponse.json(AIRPLANES_LIVE_BODY),
);

export const openskyHandler = http.get(
  "https://opensky-network.org/api/states/all",
  () => HttpResponse.json(OPENSKY_BODY),
);

/** Default handler set used by the reusable test server. */
export const defaultHandlers = [
  openMeteoWeatherHandler,
  openMeteoAirQualityHandler,
  tomtomTrafficHandler,
  airplanesLiveHandler,
  openskyHandler,
];

// ── Error-response helpers (for server.use overrides in tests) ──────────────

/** Returns a 429 Too Many Requests handler for the given URL pattern. */
export function make429Handler(url: string) {
  return http.get(url, () =>
    new HttpResponse(null, { status: 429, statusText: "Too Many Requests" }),
  );
}

/** Returns a 500 Internal Server Error handler for the given URL pattern. */
export function make500Handler(url: string) {
  return http.get(url, () =>
    new HttpResponse(null, { status: 500, statusText: "Internal Server Error" }),
  );
}