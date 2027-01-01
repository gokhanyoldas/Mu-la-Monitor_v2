import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { buildDynamicCityPulse, type DynamicCityPulseInput } from "@/hooks/useAISummary";
import {
  TRAFFIC_MAX_AGE_MS,
  filterFreshTrafficHotspots,
  getTrafficFreshness,
  isHotspotFresh,
} from "@/lib/trafficStaleness";

const NOW = Date.parse("2026-12-27T12:00:00.000Z");
const at = (minutesAgo: number) => new Date(NOW - minutesAgo * 60_000).toISOString();

const hotspot = (name: string, minutesAgo: number) => ({
  name,
  density: 40,
  fetched_at: at(minutesAgo),
});

describe("traffic staleness helper", () => {
  it("treats data at or under 60 minutes as fresh", () => {
    expect(isHotspotFresh(hotspot("Bodrum", 0), NOW)).toBe(true);
    expect(isHotspotFresh(hotspot("Bodrum", 59), NOW)).toBe(true);
    expect(isHotspotFresh(hotspot("Bodrum", 60), NOW)).toBe(true);
  });

  it("marks data older than 60 minutes stale", () => {
    expect(isHotspotFresh(hotspot("Bodrum", 61), NOW)).toBe(false);
    expect(isHotspotFresh(hotspot("Bodrum", 120), NOW)).toBe(false);
  });

  it("never treats missing or invalid fetched_at as fresh", () => {
    expect(isHotspotFresh({ name: "Bodrum", density: 10 }, NOW)).toBe(false);
    expect(isHotspotFresh({ name: "Bodrum", density: 10, fetched_at: "not-a-date" }, NOW)).toBe(false);
    expect(isHotspotFresh(null, NOW)).toBe(false);
  });

  it("falls back to updated_at when fetched_at is missing", () => {
    expect(isHotspotFresh({ name: "Bodrum", density: 10, updated_at: at(10) }, NOW)).toBe(true);
  });

  it("marks the dataset stale when any hotspot is older than 60 minutes", () => {
    const snapshot = { hotspots: [hotspot("Bodrum", 5), hotspot("Fethiye", 90)] };
    const info = getTrafficFreshness(snapshot, NOW);
    expect(info.live).toBe(false);
    expect(info.total).toBe(2);
    expect(info.freshCount).toBe(1);
    expect(info.staleCount).toBe(1);
  });

  it("marks an all-fresh dataset live and ignores status/stale flags", () => {
    const snapshot = {
      hotspots: [hotspot("Bodrum", 2), hotspot("Fethiye", 30)],
      status: "live",
      stale: false,
    };
    expect(getTrafficFreshness(snapshot, NOW).live).toBe(true);
  });

  it("is not live when hotspots are missing or the snapshot is empty", () => {
    expect(getTrafficFreshness(null, NOW).live).toBe(false);
    expect(getTrafficFreshness({ hotspots: [] }, NOW).live).toBe(false);
    expect(getTrafficFreshness({ zones: [] }, NOW).live).toBe(false);
  });

  it("falls back to zones when hotspots are absent", () => {
    const snapshot = { zones: [hotspot("Milas", 10)] };
    const info = getTrafficFreshness(snapshot, NOW);
    expect(info.live).toBe(true);
    expect(info.total).toBe(1);
  });

  it("filters stale hotspots and reports the newest update time", () => {
    const snapshot = {
      hotspots: [hotspot("Bodrum", 2), hotspot("Fethiye", 90), hotspot("Marmaris", 45)],
    };
    const fresh = filterFreshTrafficHotspots(snapshot, NOW);
    expect(fresh.map((h) => h.name)).toEqual(["Bodrum", "Marmaris"]);

    const info = getTrafficFreshness(snapshot, NOW);
    expect(info.newestFetchedAt).toBe(at(2));
  });

  it("uses the default 60-minute max age", () => {
    expect(TRAFFIC_MAX_AGE_MS).toBe(60 * 60 * 1000);
  });
});

describe("City Pulse stale traffic exclusion", () => {
  const PULSE_NOW = Date.parse("2026-12-27T12:00:00.000Z");
  const pulseTraffic = (
    entries: Array<{ name: string; density: number; minutesAgo: number | null }>
  ) => ({
    hotspots: entries.map((e) => ({
      name: e.name,
      density: e.density,
      ...(e.minutesAgo === null
        ? {}
        : { fetched_at: new Date(PULSE_NOW - e.minutesAgo * 60_000).toISOString() }),
    })),
  });

  const baseInput = (
    traffic: DynamicCityPulseInput["traffic"]
  ): DynamicCityPulseInput => ({
    weather: { temperature: 21, condition: "Güneşli" },
    airQuality: { aqi: 26 },
    traffic,
    dams: {
      avgOccupancy: 80,
      verifiedCount: 1,
      latestSourceSummary: "test",
      latestMeasuredAt: null,
    },
    tourism: {
      hotelOccupancyPct: 68,
      annualTourists: null,
      occupancySourceSummary: "test",
      latestMeasuredAt: null,
    },
    security: {
      latestQuake: null,
      publicOrderEvents: [],
      latestSourceSummary: "test",
      latestMeasuredAt: null,
    },
  });

  it("excludes stale hotspots from the Turkish 'anlık' sentence", () => {
    const pulse = buildDynamicCityPulse(
      baseInput(
        pulseTraffic([
          { name: "Bodrum", density: 45, minutesAgo: 10 },
          { name: "Fethiye", density: 95, minutesAgo: 90 },
        ])
      ),
      "tr",
      PULSE_NOW
    );
    expect(pulse.summary).toContain("1 ilçede (toplam 2) anlık ortalama trafik yoğunluğu");
    expect(pulse.summary).toContain("Bodrum");
    expect(pulse.summary).not.toContain("Fethiye");
  });

  it("reports a stale-only dataset instead of an 'anlık' sentence", () => {
    const pulse = buildDynamicCityPulse(
      baseInput(pulseTraffic([{ name: "Bodrum", density: 45, minutesAgo: 90 }])),
      "tr",
      PULSE_NOW
    );
    expect(pulse.summary).toContain("60 dakikadan eskidir");
    expect(pulse.summary).not.toContain("anlık ortalama trafik yoğunluğu");
  });

  it("excludes stale hotspots in the English sentence", () => {
    const pulse = buildDynamicCityPulse(
      baseInput(
        pulseTraffic([
          { name: "Bodrum", density: 45, minutesAgo: 10 },
          { name: "Fethiye", density: 95, minutesAgo: 90 },
        ])
      ),
      "en",
      PULSE_NOW
    );
    expect(pulse.summary).toContain("1 of 2 districts");
    expect(pulse.summary).toContain("Bodrum");
    expect(pulse.summary).not.toContain("Fethiye");
  });

  it("does not treat a missing fetched_at as live", () => {
    const pulse = buildDynamicCityPulse(
      baseInput(pulseTraffic([{ name: "Bodrum", density: 45, minutesAgo: null }])),
      "tr",
      PULSE_NOW
    );
    expect(pulse.summary).toContain("60 dakikadan eskidir");
    expect(pulse.summary).not.toContain("anlık ortalama trafik yoğunluğu");
  });
});

describe("refresh-traffic-live migration", () => {
  const sql = readFileSync(
    resolve(process.cwd(), "supabase/migrations/20261227000001_reschedule_refresh_traffic_live.sql"),
    "utf8"
  );

  it("only alters the schedule of refresh-traffic-live", () => {
    expect(sql).toContain("cron.alter_job");
    expect(sql).toContain("job_id := jobid");
    expect(sql).toContain("schedule := '*/30 4-19 * * *'");
    expect(sql).toContain("from cron.job where jobname = 'refresh-traffic-live'");
    expect(sql).toContain("pg_extension");
  });

  it("never recreates the job or its command", () => {
    expect(sql).not.toContain("cron.schedule");
    expect(sql).not.toContain("cron.unschedule");
    expect(sql).not.toContain("app.anon_key");
    expect(sql).not.toContain("app.supabase_url");
  });

  it("does not touch any other cron job", () => {
    expect(sql).not.toMatch(/jobname = '(?!refresh-traffic-live)[^']+'/);
  });
});

describe("Dynamic City Pulse card timestamp & quake date", () => {
  const NOW = Date.parse("2026-12-27T12:00:00.000Z");

  const baseInput = (overrides: Partial<DynamicCityPulseInput> = {}): DynamicCityPulseInput => ({
    weather: { temperature: 21, condition: "Güneşli", fetched_at: null },
    airQuality: { aqi: 26, fetched_at: null },
    traffic: null,
    dams: { avgOccupancy: 80, verifiedCount: 1, latestSourceSummary: "test", latestMeasuredAt: null },
    tourism: { hotelOccupancyPct: 68, annualTourists: null, occupancySourceSummary: "test", latestMeasuredAt: null },
    security: { latestQuake: null, publicOrderEvents: [], latestSourceSummary: "test", latestMeasuredAt: null },
    ...overrides,
  });

  it("uses weather.fetched_at as the card timestamp when it is the newest", () => {
    const weatherFetchedAt = new Date(NOW - 5 * 60_000).toISOString();
    const pulse = buildDynamicCityPulse(
      baseInput({
        weather: { temperature: 21, condition: "Güneşli", fetched_at: weatherFetchedAt },
        airQuality: { aqi: 26, fetched_at: new Date(NOW - 120 * 60_000).toISOString() },
      }),
      "tr",
      NOW
    );
    expect(pulse.generated_at).toBe(weatherFetchedAt);
  });

  it("shows the earthquake date in the Turkish 'Son deprem' row", () => {
    const occurredAt = new Date(NOW - 90 * 60_000).toISOString();
    const pulse = buildDynamicCityPulse(
      baseInput({
        security: {
          latestQuake: {
            id: "q1",
            magnitude: 4.2,
            location: "Fethiye",
            depthKm: 10,
            occurredAt,
            sourceName: "USGS",
          },
          publicOrderEvents: [],
          latestSourceSummary: "test",
          latestMeasuredAt: null,
        },
      }),
      "tr",
      NOW
    );
    expect(pulse.summary).toContain("Muğla ve çevresinde son deprem");
    expect(pulse.summary).toContain("2026");
  });
});