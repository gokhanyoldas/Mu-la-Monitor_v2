import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  fetchOpenMeteoWeatherSnapshot,
  fetchOpenMeteoAirQualitySnapshot,
  resetOpenMeteoCooldownForTest,
} from "@/hooks/useLiveData";

describe("PR 4 — District-aware Open-Meteo weather/AQI & 429 cooldown", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    resetOpenMeteoCooldownForTest();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    resetOpenMeteoCooldownForTest();
  });

  it("queries Open-Meteo using the selected district coordinates and marks sea_temp_estimated", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        current: {
          temperature_2m: 15.4,
          relative_humidity_2m: 62,
          wind_speed_10m: 14,
          weather_code: 1,
        },
        daily: { uv_index_max: [5] },
      }),
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const snap = await fetchOpenMeteoWeatherSnapshot(undefined, {
      lat: 36.729,
      lng: 27.69,
      districtName: "Datça",
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const calledUrl = String(fetchMock.mock.calls[0][0]);
    expect(calledUrl).toContain("latitude=36.729");
    expect(calledUrl).toContain("longitude=27.69");
    expect(snap.temperature).toBe(15);
    expect(snap.districtName).toBe("Datça");
    expect(snap.source).toBe("Open-Meteo Canlı (Datça)");
    expect(snap.sea_temp_estimated).toBe(true);
    expect(snap.isReference).toBe(false);
  });

  it("queries Open-Meteo Air Quality for the selected district coordinates", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        current: {
          european_aqi: 24,
          pm2_5: 8.2,
          pm10: 14.1,
        },
      }),
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const snap = await fetchOpenMeteoAirQualitySnapshot(undefined, {
      lat: 37.034,
      lng: 27.43,
      districtName: "Bodrum",
    });

    expect(String(fetchMock.mock.calls[0][0])).toContain("latitude=37.034");
    expect(snap.aqi).toBe(24);
    expect(snap.districtName).toBe("Bodrum");
    expect(snap.source).toBe("Open-Meteo EAQI Canlı (Bodrum)");
    expect(snap.isReference).toBe(false);
  });

  it("backs off cleanly on HTTP 429 Too Many Requests instead of hammering Open-Meteo", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 429,
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const first = await fetchOpenMeteoWeatherSnapshot(undefined, {
      lat: 37.034,
      lng: 27.43,
      districtName: "Bodrum",
    });
    expect(first.isReference).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Aynı host (api.open-meteo.com) için cooldown aktifken ikinci çağrı ağa istek atmaz
    const second = await fetchOpenMeteoWeatherSnapshot(undefined, {
      lat: 36.729,
      lng: 27.69,
      districtName: "Datça",
    });
    expect(second.isReference).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
