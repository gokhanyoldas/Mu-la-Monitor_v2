import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

/**
 * /api/flights — Vercel serverless proxy testleri.
 * Her test, modül önbelleğini sıfırlamak için `vi.resetModules()` + dinamik import kullanır.
 */

describe("/api/flights proxy", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("upstream erişilemezse ham hata sızdırmadan referans tarifeye düşer", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("adsb.fi access error")));
    const mod = await import("../../api/flights");
    const payload = await mod.getFlightsPayload();

    expect(payload.ok).toBe(true);
    expect(payload.source).toBe("reference");
    expect(payload.provider).toBe("reference");
    expect(payload.airports.DLM.flights.length).toBeGreaterThan(0);
    expect(payload.airports.BJV.flights.length).toBeGreaterThan(0);
    // Referans yükü hiçbir teknik hata metni içermemeli
    const serialized = JSON.stringify(payload);
    expect(serialized).not.toMatch(/access error|HttpError|ECONNREFUSED/i);
  });

  it("birincil kaynak (airplanes.live) erişilebilirse canlı veriyi kullanır", async () => {
    const live = {
      ac: [
        { flight: "THY123", lat: 36.72, lon: 28.78, alt_baro: 3000, gs: 200, baro_rate: -800, t: "B738" },
      ],
    };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => live }));
    const mod = await import("../../api/flights");
    const payload = await mod.getFlightsPayload();

    expect(payload.source).toBe("adsb");
    expect(payload.provider).toBe("airplanes.live");
    expect(payload.total_active).toBe(1);
    expect(payload.airports.DLM.active_count).toBe(1);
    expect(payload.airports.DLM.flights[0].callsign).toBe("THY123");
    expect(payload.airports.DLM.flights[0].altitude_ft).toBe(3000);
  });

  it("airplanes.live çöktüğünde OpenSky yedeğine geçer (metrik → emperyal dönüşüm)", async () => {
    const opensky = {
      states: [
        ["abc123", "THY9", "Turkey", 0, 0, 28.78, 36.72, 3000, false, 200, 90, -5, null, null, null, false, 0],
      ],
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (String(url).includes("airplanes.live")) throw new Error("primary down");
        return { ok: true, json: async () => opensky };
      })
    );
    const mod = await import("../../api/flights");
    const payload = await mod.getFlightsPayload();

    expect(payload.source).toBe("adsb");
    expect(payload.provider).toBe("opensky");
    expect(payload.total_active).toBe(1);
    const flight = payload.airports.DLM.flights[0];
    expect(flight.callsign).toBe("THY9");
    // 3000 m ≈ 9842 ft, 200 m/s ≈ 388 kts
    expect(flight.altitude_ft).toBe(9843);
    expect(flight.speed_kts).toBe(389);
  });

  it("attributeAircraftToAirports transit uçakları (yüksek irtifa) filtreler", async () => {
    const mod = await import("../../api/flights");
    const transitOnly = [
      {
        callsign: "TRANSIT1",
        lat: 37.0,
        lon: 28.25,
        altitudeFt: 35000,
        onGround: false,
        speedKts: 450,
        verticalRateFpm: 0,
      },
    ];
    const result = mod.attributeAircraftToAirports(transitOnly as never);
    expect(result.DLM.length + result.BJV.length).toBe(0);
  });

  it("attributeAircraftToAirports iniş yaklaşmasındaki uçağı doğru havalimanına atar", async () => {
    const mod = await import("../../api/flights");
    const approach = [
      {
        callsign: "THY42",
        lat: 36.72,
        lon: 28.78, // DLM yakını
        altitudeFt: 4000,
        onGround: false,
        speedKts: 180,
        verticalRateFpm: -1200,
      },
    ];
    const result = mod.attributeAircraftToAirports(approach as never);
    expect(result.DLM).toHaveLength(1);
    expect(result.BJV).toHaveLength(0);
    expect(result.DLM[0].direction).toBe("arrival");
  });
});
