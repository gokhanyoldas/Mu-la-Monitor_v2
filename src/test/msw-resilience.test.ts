/**
 * MSW v2 integration tests — graceful fallback on 429 / 500 upstream errors.
 *
 * These tests use the reusable Node server from `./mocks/server` to intercept
 * real `fetch` calls made by React Query hooks and the /api/flights module.
 * No fragile `global.fetch` stubs — MSW handles interception transparently.
 */

import {
  describe,
  it,
  expect,
  vi,
  beforeAll,
  beforeEach,
  afterEach,
  afterAll,
} from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ReactNode } from "react";
import { http, HttpResponse } from "msw";
import { server } from "./mocks/server";
import {
  OPEN_METEO_WEATHER_BODY,
} from "./mocks/handlers";

// ── Server lifecycle ────────────────────────────────────────────────────────

beforeAll(() => server.listen({ onUnhandledRequest: "bypass" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

// ── Helpers ─────────────────────────────────────────────────────────────────

function createWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        gcTime: 0,
        staleTime: 0,
      },
    },
  });
  return ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client: queryClient }, children);
}

// ── 1. Open-Meteo Weather — graceful fallback ───────────────────────────────

describe("useOpenMeteoWeatherQuery — MSW resilience", () => {
  it("returns live data on 200 OK", async () => {
    const { useOpenMeteoWeatherQuery } = await import(
      "@/queries/dashboardQueries"
    );

    const { result } = renderHook(() => useOpenMeteoWeatherQuery(), {
      wrapper: createWrapper(),
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    const data = result.current.data!;
    expect(data.isReference).toBe(false);
    expect(data.temperature).toBe(
      Math.round(OPEN_METEO_WEATHER_BODY.current.temperature_2m),
    );
    expect(data.source).toBe("Open-Meteo Canlı");
  });

  it("falls back to reference snapshot on 429 Too Many Requests", async () => {
    server.use(
      http.get("https://api.open-meteo.com/v1/forecast", () =>
        new HttpResponse(null, {
          status: 429,
          statusText: "Too Many Requests",
        }),
      ),
    );

    const { useOpenMeteoWeatherQuery } = await import(
      "@/queries/dashboardQueries"
    );

    const { result } = renderHook(() => useOpenMeteoWeatherQuery(), {
      wrapper: createWrapper(),
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    const data = result.current.data!;
    // fetchWithTimeout returns null on non-ok → DEFAULT_WEATHER_SNAPSHOT
    expect(data.isReference).toBe(true);
    expect(data.source).toContain("Referans");
  });

  it("falls back to reference snapshot on 500 Internal Server Error", async () => {
    server.use(
      http.get("https://api.open-meteo.com/v1/forecast", () =>
        new HttpResponse(null, {
          status: 500,
          statusText: "Internal Server Error",
        }),
      ),
    );

    const { useOpenMeteoWeatherQuery } = await import(
      "@/queries/dashboardQueries"
    );

    const { result } = renderHook(() => useOpenMeteoWeatherQuery(), {
      wrapper: createWrapper(),
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    const data = result.current.data!;
    expect(data.isReference).toBe(true);
  });
});

// ── 2. Open-Meteo Air Quality — graceful fallback ───────────────────────────

describe("useOpenMeteoAirQualityQuery — MSW resilience", () => {
  it("returns live AQI on 200 OK", async () => {
    const { useOpenMeteoAirQualityQuery } = await import(
      "@/queries/dashboardQueries"
    );

    const { result } = renderHook(() => useOpenMeteoAirQualityQuery(), {
      wrapper: createWrapper(),
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    const data = result.current.data!;
    expect(data.isReference).toBe(false);
    expect(data.source).toBe("Open-Meteo EAQI Canlı");
  });

  it("falls back to reference AQI on 429", async () => {
    server.use(
      http.get("https://air-quality-api.open-meteo.com/v1/air-quality", () =>
        new HttpResponse(null, {
          status: 429,
          statusText: "Too Many Requests",
        }),
      ),
    );

    const { useOpenMeteoAirQualityQuery } = await import(
      "@/queries/dashboardQueries"
    );

    const { result } = renderHook(() => useOpenMeteoAirQualityQuery(), {
      wrapper: createWrapper(),
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    const data = result.current.data!;
    expect(data.isReference).toBe(true);
  });
});

// ── 3. airplanes.live Flights — graceful fallback ───────────────────────────

describe("getFlightsPayload — airplanes.live MSW resilience", () => {
  beforeEach(() => {
    // Reset module-level cache so each test gets a fresh fetch
    vi.resetModules();
  });

  it("uses live airplanes.live data on 200 OK", async () => {
    const mod = await import("../../api/flights");
    const payload = await mod.getFlightsPayload();

    expect(payload.source).toBe("adsb");
    expect(payload.provider).toBe("airplanes.live");
    expect(payload.total_active).toBe(2);
    expect(payload.airports.DLM.flights.length).toBeGreaterThan(0);
  });

  it("falls back to OpenSky when airplanes.live returns 429", async () => {
    server.use(
      http.get(
        "https://api.airplanes.live/v2/point/36.95/28.25/100",
        () =>
          new HttpResponse(null, {
            status: 429,
            statusText: "Too Many Requests",
          }),
      ),
    );

    const mod = await import("../../api/flights");
    const payload = await mod.getFlightsPayload();

    expect(payload.source).toBe("adsb");
    expect(payload.provider).toBe("opensky");
    expect(payload.total_active).toBe(1);
  });

  it("falls back to OpenSky when airplanes.live returns 500", async () => {
    server.use(
      http.get(
        "https://api.airplanes.live/v2/point/36.95/28.25/100",
        () =>
          new HttpResponse(null, {
            status: 500,
            statusText: "Internal Server Error",
          }),
      ),
    );

    const mod = await import("../../api/flights");
    const payload = await mod.getFlightsPayload();

    expect(payload.source).toBe("adsb");
    expect(payload.provider).toBe("opensky");
  });

  it("falls back to reference schedule when both upstreams return 500", async () => {
    server.use(
      http.get(
        "https://api.airplanes.live/v2/point/36.95/28.25/100",
        () =>
          new HttpResponse(null, {
            status: 500,
            statusText: "Internal Server Error",
          }),
      ),
      http.get("https://opensky-network.org/api/states/all", () =>
        new HttpResponse(null, {
          status: 500,
          statusText: "Internal Server Error",
        }),
      ),
    );

    const mod = await import("../../api/flights");
    const payload = await mod.getFlightsPayload();

    expect(payload.source).toBe("reference");
    expect(payload.provider).toBe("reference");
    expect(payload.airports.DLM.flights.length).toBeGreaterThan(0);
    expect(payload.airports.BJV.flights.length).toBeGreaterThan(0);
    // No technical error text leaks into reference payload
    const serialized = JSON.stringify(payload);
    expect(serialized).not.toMatch(/ECONNREFUSED|HttpError|500|429/i);
  });
});

// ── 4. TomTom Traffic — handler smoke test ──────────────────────────────────

describe("TomTom traffic handler — MSW smoke", () => {
  const TOMTOM_URL =
    "https://api.tomtom.com/traffic/services/4/flowSegmentData/absolute/18/json" +
    "?point=37.2153,28.3636&unit=kmph&key=test-key";

  it("returns 200 with flowSegmentData shape", async () => {
    const resp = await fetch(TOMTOM_URL);
    expect(resp.status).toBe(200);
    const json = (await resp.json()) as {
      flowSegmentData: { currentSpeed: number };
    };
    expect(json.flowSegmentData.currentSpeed).toBe(45);
  });

  it("can be overridden to 429 for fallback testing", async () => {
    server.use(
      http.get(
        "https://api.tomtom.com/traffic/services/4/flowSegmentData/absolute/18/json",
        () =>
          new HttpResponse(null, {
            status: 429,
            statusText: "Too Many Requests",
          }),
      ),
    );

    const resp = await fetch(TOMTOM_URL);
    expect(resp.status).toBe(429);
  });
});