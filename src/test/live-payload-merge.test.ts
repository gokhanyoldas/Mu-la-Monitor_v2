import { describe, expect, it } from "vitest";
import { mergeLivePayload } from "@/hooks/useLiveData";

const fresh = new Date().toISOString();
const stale = new Date(Date.now() - 10 * 24 * 3600 * 1000).toISOString();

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