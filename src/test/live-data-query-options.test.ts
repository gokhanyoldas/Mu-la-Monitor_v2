import { describe, expect, it } from "vitest";
import { liveDataQueryOptions } from "@/hooks/useLiveData";
import type { DataType } from "@/hooks/useLiveData";

const TTL_MS = 30 * 60 * 1000; // air_quality TTL (REFERENCE_TYPES)
const CRON_MS = 10 * 60 * 1000; // refresh-live-fast cron (migration 20261213000002)

describe("liveDataQueryOptions — air_quality refresh vs TTL", () => {
  it("air_quality refetchInterval TTL'e eşit (veri expire olmadan önce yenilenir)", () => {
    const opts = liveDataQueryOptions("air_quality" as DataType);
    expect(opts.refetchInterval).toBe(TTL_MS);
  });

  it("air_quality staleTime TTL'e eşit", () => {
    const opts = liveDataQueryOptions("air_quality" as DataType);
    expect(opts.staleTime).toBe(TTL_MS);
  });

  it("air_quality refetchInterval cron aralığından kısa değil (10 dk cron, 30 dk refetch)", () => {
    const opts = liveDataQueryOptions("air_quality" as DataType);
    expect(opts.refetchInterval).toBeGreaterThanOrEqual(CRON_MS);
  });

  it("refetchInterval asla staleTime'ı aşmaz (veri expire olmadan önce yenilenir)", () => {
    const opts = liveDataQueryOptions("air_quality" as DataType);
    expect(opts.refetchInterval).toBeLessThanOrEqual(TTL_MS);
  });

  it("diğer REFERANCE_TYPES da TTL'e eşittir", () => {
    for (const type of [
      "demographics",
      "education",
      "health",
      "agriculture",
      "gastronomy",
      "budget",
      "culture",
      "life_quality",
    ] as DataType[]) {
      const opts = liveDataQueryOptions(type);
      expect(opts.refetchInterval).toBe(TTL_MS);
      expect(opts.staleTime).toBe(TTL_MS);
    }
  });
});
