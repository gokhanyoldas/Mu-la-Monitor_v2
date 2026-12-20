import { describe, it, expect } from "vitest";
import {
  METRIC_REGISTRY,
  METRIC_REGISTRY_SUMMARY,
  findMetricById,
  findMetricsByTab,
  isMetricStale,
  type MetricEntry,
} from "@/data/metricRegistry";

describe("METRIC_REGISTRY", () => {
  it("covers all 9 tabs plus ilceler", () => {
    const tabs = new Set(METRIC_REGISTRY.map((m) => m.tabKey));
    expect(tabs).toEqual(
      new Set([
        "genel",
        "ekonomi",
        "cevre",
        "turizm",
        "ulasim",
        "sosyal",
        "guvenlik",
        "enerji",
        "ilceler",
      ]),
    );
  });

  it("has at least one metric per tab", () => {
    const byTab = new Set<string>(METRIC_REGISTRY.map((m) => m.tabKey));
    const allTabs: ReadonlyArray<"genel" | "ekonomi" | "cevre" | "turizm" | "ulasim" | "sosyal" | "guvenlik" | "enerji" | "ilceler"> = [
      "genel",
      "ekonomi",
      "cevre",
      "turizm",
      "ulasim",
      "sosyal",
      "guvenlik",
      "enerji",
      "ilceler",
    ];
    for (const tab of allTabs) {
      expect(byTab.has(tab as unknown as string)).toBe(true);
    }
  });

  it("every entry has required fields", () => {
    for (const m of METRIC_REGISTRY) {
      expect(typeof m.id).toBe("string");
      expect(m.id.length).toBeGreaterThan(0);
      expect(typeof m.label).toBe("string");
      expect(typeof m.unit).toBe("string");
      expect(typeof m.period).toBe("string");
      expect(typeof m.sourceName).toBe("string");
      expect(m.sourceName.length).toBeGreaterThan(0);
      expect(typeof m.staleAfterDays).toBe("number");
      expect(m.staleAfterDays).toBeGreaterThan(0);
      expect(["live_api", "reference_official"]).toContain(m.kind);
    }
  });

  it("airport metrics are tagged with airportCode", () => {
    const bjv = findMetricById("turizm-bjv-yolcu");
    const dlm = findMetricById("turizm-dlm-yolcu");
    expect(bjv?.airportCode).toBe("BJV");
    expect(dlm?.airportCode).toBe("DLM");
    // Annual tourists must NOT be tagged as an airport metric (alias protection)
    const annual = findMetricById("turizm-yillik-turist");
    expect(annual?.airportCode).toBeUndefined();
  });
});

describe("METRIC_REGISTRY_SUMMARY", () => {
  it("counts live_api and reference_official correctly", () => {
    const live = METRIC_REGISTRY.filter((m) => m.kind === "live_api").length;
    const ref = METRIC_REGISTRY.filter((m) => m.kind === "reference_official").length;
    expect(METRIC_REGISTRY_SUMMARY.liveApiCount).toBe(live);
    expect(METRIC_REGISTRY_SUMMARY.referenceCount).toBe(ref);
    expect(METRIC_REGISTRY_SUMMARY.totalMetrics).toBe(live + ref);
    expect(METRIC_REGISTRY_SUMMARY.totalMetrics).toBe(METRIC_REGISTRY.length);
  });
});

describe("findMetricById", () => {
  it("finds existing metric by id", () => {
    const m = findMetricById("genel-nufus");
    expect(m).toBeDefined();
    expect(m?.label).toBe("Nüfus");
    expect(m?.tabKey).toBe("genel");
  });

  it("returns undefined for unknown id", () => {
    expect(findMetricById("no-such-metric")).toBeUndefined();
  });
});

describe("findMetricsByTab", () => {
  it("returns metrics for a given tab", () => {
    const genel = findMetricsByTab("genel");
    expect(genel.length).toBeGreaterThan(0);
    expect(genel.every((m) => m.tabKey === "genel")).toBe(true);
  });

  it("returns empty array for unknown tab", () => {
    expect(findMetricsByTab("no-such-tab")).toEqual([]);
  });
});

describe("isMetricStale", () => {
  it("returns true when no measuredAt is provided", () => {
    const m: MetricEntry = METRIC_REGISTRY[0];
    expect(isMetricStale(m, null)).toBe(true);
    expect(isMetricStale(m, undefined)).toBe(true);
    expect(isMetricStale(m, "")).toBe(true);
    expect(isMetricStale(m, "not-a-date")).toBe(true);
  });

  it("returns false for recently measured metric", () => {
    const m: MetricEntry = METRIC_REGISTRY.find((x) => x.kind === "live_api")!;
    const now = new Date().toISOString();
    expect(isMetricStale(m, now)).toBe(false);
  });

  it("returns true for old measurement beyond staleAfterDays", () => {
    const m: MetricEntry = METRIC_REGISTRY.find((x) => x.kind === "reference_official")!;
    // reference_official staleAfterDays is typically 365; use a date 2 years ago
    const old = new Date(Date.now() - 800 * 24 * 60 * 60 * 1000).toISOString();
    expect(isMetricStale(m, old)).toBe(true);
  });
});
