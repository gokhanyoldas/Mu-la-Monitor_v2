import { describe, expect, it } from "vitest";
import { mergeLivePayload } from "@/hooks/useLiveData";

const fresh = new Date().toISOString();
const stale = new Date(Date.now() - 10 * 24 * 3600 * 1000).toISOString();
const veryOld = new Date(Date.now() - 20 * 24 * 3600 * 1000).toISOString();
const nowChecked = new Date().toISOString();

describe("mergeLivePayload — donmuş cache", () => {
  it("canlı payload, eski cache fetched_at'ini ezer", () => {
    const merged = mergeLivePayload(
      {
        hotspots: [{ name: "Bodrum", density: 40 }],
        source: "TomTom canlı",
        fetched_at: fresh,
        is_real_time: true,
      },
      {
        data: { hotspots: [{ name: "Bodrum", density: 99 }], source: "eski" },
        fetched_at: stale,
        expires_at: stale,
      },
      "traffic_density",
    ) as any;

    expect(merged.fetched_at).toBe(fresh);
    expect(merged.source).toBe("TomTom canlı");
    expect(merged.hotspots[0].density).toBe(40);
    expect(merged.stale).toBe(false);
    expect(merged.is_real_time).toBe(true);
  });

  it("iki kaynak da eskiyse stale=true ve canlı değil", () => {
    const merged = mergeLivePayload(
      { source: "eski", fetched_at: stale, is_real_time: true },
      { data: { source: "daha eski" }, fetched_at: stale, expires_at: stale },
      "traffic_density",
    ) as any;

    expect(merged.stale).toBe(true);
    expect(merged.is_real_time).toBe(false);
  });

  it("cache tazeyse ve payload fetched_at yoksa cache kullanılır", () => {
    const merged = mergeLivePayload(
      { source: "payload" },
      { data: { source: "cache" }, fetched_at: fresh, expires_at: new Date(Date.now() + 60_000).toISOString() },
      "traffic_density",
    ) as any;

    expect(merged.fetched_at).toBe(fresh);
    expect(merged.source).toBe("payload");
    expect(merged.stale).toBe(false);
  });
});

describe("mergeLivePayload — last_checked_at tazelik", () => {
  const payload = {
    hotspots: [{ name: "Bodrum", density: 40 }],
    source: "TomTom",
  };

  it("payload çok eski, cache last_checked_at yakın → stale değil (ölçüm tarihi cache fetched_at kalır)", () => {
    const merged = mergeLivePayload(
      { ...payload, fetched_at: veryOld },
      {
        data: payload,
        fetched_at: stale,
        last_checked_at: nowChecked,
      },
      "traffic_density",
    ) as any;

    expect(merged.fetched_at).toBe(stale); // cache fetched_at (ölçüm tarihi değişmez)
    expect(merged.stale).toBe(false);      // last_checked_at yakın → taze
  });

  it("payload ve cache fetched_at eşittir, last_checked_at eski → stale", () => {
    const merged = mergeLivePayload(
      { ...payload, fetched_at: stale },
      {
        data: payload,
        fetched_at: stale,
        last_checked_at: stale,
      },
      "traffic_density",
    ) as any;

    expect(merged.stale).toBe(true);
  });

  it("last_checked_at yoksa (migration yapılmamış) fetched_at'e düşülür → stale", () => {
    const merged = mergeLivePayload(
      { ...payload, fetched_at: stale },
      {
        data: payload,
        fetched_at: stale,
      },
      "traffic_density",
    ) as any;

    expect(merged.stale).toBe(true);
  });

  it("error doluysa stale=true (taze görünmez)", () => {
    const merged = mergeLivePayload(
      { ...payload, fetched_at: nowChecked },
      {
        data: payload,
        fetched_at: nowChecked,
        last_checked_at: nowChecked,
        error: "TomTom API hatası",
      },
      "traffic_density",
    ) as any;

    expect(merged.stale).toBe(true);
    expect(merged.is_real_time).toBe(false);
  });

  it("fetched_at ve expires_at 3 gün eski, last_checked_at 1 dakika önce -> stale=false", () => {
    const threeDaysAgo = new Date(Date.now() - 3 * 24 * 3600 * 1000).toISOString();
    const oneMinuteAgo = new Date(Date.now() - 60_000).toISOString();
    const merged = mergeLivePayload(
      { ...payload, fetched_at: threeDaysAgo },
      {
        data: payload,
        fetched_at: threeDaysAgo,
        expires_at: threeDaysAgo,
        last_checked_at: oneMinuteAgo,
      },
      "traffic_density",
    ) as any;

    expect(merged.stale).toBe(false);
    expect(merged.is_real_time).toBe(true);
  });

  it("fetched_at ve expires_at 3 gün eski, last_checked_at 1 dakika önce ama error varsa -> stale=true", () => {
    const threeDaysAgo = new Date(Date.now() - 3 * 24 * 3600 * 1000).toISOString();
    const oneMinuteAgo = new Date(Date.now() - 60_000).toISOString();
    const merged = mergeLivePayload(
      { ...payload, fetched_at: threeDaysAgo },
      {
        data: payload,
        fetched_at: threeDaysAgo,
        expires_at: threeDaysAgo,
        last_checked_at: oneMinuteAgo,
        error: "TomTom API hatası",
      },
      "traffic_density",
    ) as any;

    expect(merged.stale).toBe(true);
    expect(merged.is_real_time).toBe(false);
  });

  it("payload daha yeniyse payload fetched_at kazanır ve taze sayılır", () => {
    const merged = mergeLivePayload(
      { ...payload, fetched_at: fresh },
      {
        data: payload,
        fetched_at: stale,
        last_checked_at: nowChecked,
      },
      "traffic_density",
    ) as any;

    expect(merged.fetched_at).toBe(fresh); // payload fetched_at kazanır
    expect(merged.stale).toBe(false);
    expect(merged.is_real_time).toBe(true);
  });
});

describe("mergeLivePayload — air_quality TTL (cron 10 dk, TTL 30 dk)", () => {
  const aqPayload = { aqi: 60, aqi_label: "Orta", source: "Open-Meteo Canlı" };

  it("last_checked_at 35 dakika önce (TTL 30dk'ı geçti) → stale=true (gerçekten eski, REFERANS)", () => {
    const thirtyFiveMinutesAgo = new Date(Date.now() - 35 * 60_000).toISOString();
    const merged = mergeLivePayload(
      { ...aqPayload, fetched_at: thirtyFiveMinutesAgo },
      {
        data: aqPayload,
        fetched_at: thirtyFiveMinutesAgo,
        expires_at: thirtyFiveMinutesAgo,
        last_checked_at: thirtyFiveMinutesAgo,
      },
      "air_quality",
    ) as any;

    expect(merged.stale).toBe(true);
    expect(merged.is_real_time).toBe(false);
  });

  it("last_checked_at 5 dakika önce → stale=false (taze)", () => {
    const fiveMinutesAgo = new Date(Date.now() - 5 * 60_000).toISOString();
    const merged = mergeLivePayload(
      { ...aqPayload, fetched_at: fiveMinutesAgo },
      {
        data: aqPayload,
        fetched_at: fiveMinutesAgo,
        expires_at: fiveMinutesAgo,
        last_checked_at: fiveMinutesAgo,
      },
      "air_quality",
    ) as any;

    expect(merged.stale).toBe(false);
    expect(merged.is_real_time).toBe(true);
  });

  it("air_quality error varsa son kullanma zamanı yakın olsa bile stale=true", () => {
    const oneMinuteAgo = new Date(Date.now() - 60_000).toISOString();
    const merged = mergeLivePayload(
      { ...aqPayload, fetched_at: oneMinuteAgo },
      {
        data: aqPayload,
        fetched_at: oneMinuteAgo,
        expires_at: oneMinuteAgo,
        last_checked_at: oneMinuteAgo,
        error: "Open-Meteo API hatası",
      },
      "air_quality",
    ) as any;

    expect(merged.stale).toBe(true);
    expect(merged.is_real_time).toBe(false);
  });
});
