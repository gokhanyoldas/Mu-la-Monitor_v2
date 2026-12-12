import { describe, it, expect, vi, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { normalizeAirportCodes, scrapeAdsbAirports } from "../../supabase/functions/transport-scrape/airports";

const ROOT = path.resolve(__dirname, "../..");

function readFnSource(fn: string): string {
  return fs.readFileSync(path.join(ROOT, `supabase/functions/${fn}/index.ts`), "utf8");
}

function readAirportsSource(): string {
  return fs.readFileSync(path.join(ROOT, "supabase/functions/transport-scrape/airports.ts"), "utf8");
}

describe("transport-scrape airport codes — allowlist (DLM/BJV) enforcement", () => {
  it("defaults to [\"DLM\", \"BJV\"] when input is missing, non-array, empty or has no valid codes", () => {
    expect(normalizeAirportCodes(undefined)).toEqual(["DLM", "BJV"]);
    expect(normalizeAirportCodes(null)).toEqual(["DLM", "BJV"]);
    expect(normalizeAirportCodes("DLM")).toEqual(["DLM", "BJV"]);
    expect(normalizeAirportCodes([])).toEqual(["DLM", "BJV"]);
    expect(normalizeAirportCodes(["XXX", "foo", ""])).toEqual(["DLM", "BJV"]);
  });

  it("accepts only allowlisted codes, trimming and uppercasing", () => {
    expect(normalizeAirportCodes(["dlm", " dlm ", "bjv"])).toEqual(["DLM", "BJV"]);
    expect(normalizeAirportCodes(["DLM", "XXX"])).toEqual(["DLM"]);
    expect(normalizeAirportCodes(["dLM", "  BJV  "])).toEqual(["DLM", "BJV"]);
  });

  it("deduplicates and caps at 2 items", () => {
    expect(normalizeAirportCodes(["DLM", "DLM", "BJV"])).toEqual(["DLM", "BJV"]);
    expect(normalizeAirportCodes(["DLM", "BJV", "XXX"])).toEqual(["DLM", "BJV"]);
    expect(normalizeAirportCodes(["DLM", "BJV", "XXX", "foo"])).toEqual(["DLM", "BJV"]);
  });
});

describe("transport-scrape airport codes — bounded concurrency (<= 2)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("scrapeAdsbAirports never exceeds 2 concurrent external requests", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const fetchMock = vi.fn(async () => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 25));
      inFlight--;
      return { ok: true, json: async () => ({ ac: [] }) };
    });
    vi.stubGlobal("fetch", fetchMock);

    // 3 kod var (DLM tekrar) — limit 2 olmadan 3 eşzamanlı istek olurdu.
    const airports = await scrapeAdsbAirports(["DLM", "BJV", "DLM"]);

    expect(airports).toHaveLength(3);
    expect(airports.map((a: any) => a.code)).toEqual(["DLM", "BJV", "DLM"]);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(maxInFlight).toBeLessThanOrEqual(2);
  });

  it("airports.ts scrapeAdsbAirports uses mapWithConcurrency with limit 2", () => {
    const src = readAirportsSource();
    expect(src).toMatch(/mapWithConcurrency\(\s*codes,\s*2,/);
    expect(src).not.toContain("Promise.all(codes.map");
  });
});

describe("transport-scrape index.ts wiring", () => {
  const src = readFnSource("transport-scrape");

  it("imports normalizeAirportCodes and scrapeAdsbAirports from ./airports.ts", () => {
    expect(src).toContain('import { normalizeAirportCodes, scrapeAdsbAirports } from "./airports.ts";');
  });

  it("sanitizes request airports via normalizeAirportCodes (allowlist enforced at index level)", () => {
    expect(src).toContain("const codes = normalizeAirportCodes(airports);");
    expect(src).not.toContain('airports || ["DLM", "BJV"]');
  });

  it("does not fire all codes at once via unbounded Promise.all", () => {
    expect(src).not.toContain("Promise.all(codes.map");
  });

  it("firecrawl flight flow uses mapWithConcurrency with limit 2", () => {
    expect(src).toContain("const results = await mapWithConcurrency(codes, 2, (c: string) => scrapeFlight(apiKey, c));");
  });
});
