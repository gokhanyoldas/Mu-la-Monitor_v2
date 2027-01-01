import { describe, expect, it } from "vitest";
import {
  fetchTurkishEarthquakes,
  mergeEarthquakeEvents,
  parseAfadJson,
  parseKandilliHtml,
} from "../../supabase/functions/_shared/earthquake-feeds.ts";

describe("AFAD/Kandilli earthquake feeds", () => {
  it("filters AFAD events to the Muğla box and M1.3+, and normalizes Turkey", () => {
    const events = parseAfadJson([
      {
        EventID: "a1",
        Latitude: 36.8,
        Longitude: 28.1,
        Magnitude: 2.2,
        DateTime: "2026-12-26 12:00:00",
        Place: "Muğla, Turkey",
        Depth: 7.5,
      },
      {
        EventID: "a2",
        Latitude: 39.0,
        Longitude: 30.0,
        Magnitude: 3.0,
        DateTime: "2026-12-26 12:05:00",
        Place: "Samsun, Turkey",
      },
      {
        EventID: "a3",
        Latitude: 37.0,
        Longitude: 28.0,
        Magnitude: 1.2,
        DateTime: "2026-12-26 12:10:00",
        Place: "Muğla, Turkey",
      },
    ]);

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      id: "a1",
      magnitude: 2.2,
      lat: 36.8,
      lon: 28.1,
      source: "AFAD",
      local: true,
    });
    expect(events[0].place).toBe("Muğla, Türkiye");
  });

  it("parses AFAD v2 JSON array with string fields and UTC date", () => {
    const events = parseAfadJson([
      {
        eventID: "afad-1",
        location: "Muğla Merkez",
        latitude: "36.8",
        longitude: "28.1",
        depth: "7.5",
        type: "Deprem",
        magnitude: "2.2",
        province: "Muğla",
        district: "Menteşe",
        date: "2026-12-26T12:00:00",
      },
      {
        eventID: "afad-2",
        location: "İstanbul",
        latitude: "41.0",
        longitude: "29.0",
        depth: "5.0",
        type: "Deprem",
        magnitude: "3.0",
        province: "İstanbul",
        district: "Kadıköy",
        date: "2026-12-26T13:00:00",
      },
    ]);

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      id: "afad-1",
      magnitude: 2.2,
      lat: 36.8,
      lon: 28.1,
      depth_km: 7.5,
      place: "Muğla Merkez",
      source: "AFAD",
      local: true,
    });
    // "date" zonasız ve UTC: saat kaydırılmadan ISO olarak dönmeli.
    expect(events[0].time).toBe("2026-12-26T12:00:00.000Z");
  });

  it("parses Kandilli HTML rows with dot-formatted dates", () => {
    const html = `<table><tr>
      <td>26.12.2026</td><td>12:34:56</td><td>36.7500</td><td>28.1000</td>
      <td>2.1</td><td>5.0 km</td><td>Muğla</td>
    </tr></table>`;
    const events = parseKandilliHtml(html);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      magnitude: 2.1,
      lat: 36.75,
      lon: 28.1,
      source: "Kandilli",
    });
    expect(events[0].time).toContain("2026-12-26T12:34:56");
  });

  it("falls back to Kandilli when AFAD is unavailable and reports explicit unavailable otherwise", async () => {
    const calls: string[] = [];
    const fetchImpl = (async (url: string) => {
      calls.push(String(url));
      if (String(url).includes("afad.gov.tr")) {
        return new Response("boom", { status: 502 });
      }
      return new Response(
        "<table><tr><td>26.12.2026</td><td>12:34:56</td><td>36.75</td><td>28.10</td><td>2.1</td><td>5.0 km</td><td>Muğla</td></tr></table>",
        { status: 200, headers: { "Content-Type": "text/html" } },
      );
    }) as unknown as typeof fetch;

    const result = await fetchTurkishEarthquakes(fetchImpl as never, 1000);
    expect(result.available).toBe(true);
    expect(result.source).toBe("Kandilli");
    expect(result.earthquakes).toHaveLength(1);
    expect(calls.some((u) => u.includes("afad.gov.tr"))).toBe(true);

    const offline = await fetchTurkishEarthquakes(
      (async () => new Response("nope", { status: 503 })) as unknown as typeof fetch,
      1000,
    );
    expect(offline.available).toBe(false);
    expect(offline.earthquakes).toEqual([]);
    expect(offline.error).toContain("AFAD");
  });

  it("AFAD istek URL'si son-7-günlük UTC aralığı ve Muğla kutusu ile oluşturulur", async () => {
    const calls: string[] = [];
    const fetchImpl = (async (url: string) => {
      calls.push(String(url));
      return new Response(
        JSON.stringify([
          {
            eventID: "afad-1",
            location: "Muğla Merkez",
            latitude: "36.8",
            longitude: "28.1",
            depth: "7.5",
            type: "Deprem",
            magnitude: "2.2",
            province: "Muğla",
            district: "Menteşe",
            date: "2026-12-26T12:00:00",
          },
        ]),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as unknown as typeof fetch;

    // Date'i sabitlemek için dışarıdan verilemeyeceği için şu anki UTC
    // aralığının URL'de geçtiğini doğrula.
    const result = await fetchTurkishEarthquakes(fetchImpl as never, 1000);
    expect(result.available).toBe(true);
    expect(result.source).toBe("AFAD");
    expect(result.earthquakes).toHaveLength(1);

    const afadUrl = calls.find((u) => u.includes("servisnet.afad.gov.tr"));
    expect(afadUrl).toBeDefined();
    expect(afadUrl).toContain("event/filter");
    expect(afadUrl).toContain("minlat=36.2&maxlat=37.7&minlon=27.0&maxlon=29.7");
    expect(afadUrl).toContain("orderby=timedesc");
    expect(afadUrl).toMatch(/start=\d{4}-\d{2}-\d{2}T\d{2}(%3A|:)\d{2}(%3A|:)\d{2}/);
    expect(afadUrl).toMatch(/end=\d{4}-\d{2}-\d{2}T\d{2}(%3A|:)\d{2}(%3A|:)\d{2}/);

    // Bitiş, başlangıçtan 7 gün sonra olmalı.
    const startMatch = afadUrl!.match(/start=([^&]+)/);
    const endMatch = afadUrl!.match(/end=([^&]+)/);
    const start = new Date(decodeURIComponent(startMatch![1]));
    const end = new Date(decodeURIComponent(endMatch![1]));
    expect(end.getTime() - start.getTime()).toBeCloseTo(7 * 24 * 60 * 60 * 1000, -1);
  });

  it("merges and dedupes USGS + Turkish events by coordinates/time", () => {
    const base = {
      place: "Muğla",
      depth_km: 5,
      url: undefined,
      local: true,
    } as const;
    const usgs = [
      { ...base, id: "usg1", magnitude: 2.0, time: "2026-12-26T12:00:00.000Z", lat: 36.8, lon: 28.1, source: "USGS" as const },
    ];
    const turkish = [
      { ...base, id: "afad1", magnitude: 2.0, time: "2026-12-26T12:00:00.000Z", lat: 36.8, lon: 28.1, source: "AFAD" as const },
      { ...base, id: "afad2", magnitude: 1.5, time: "2026-12-26T13:00:00.000Z", lat: 37.0, lon: 28.2, source: "AFAD" as const },
    ];
    const merged = mergeEarthquakeEvents(usgs, turkish);
    expect(merged).toHaveLength(2);
    expect(merged.map((e) => e.id).sort()).toEqual(["afad2", "usg1"]);
  });
});