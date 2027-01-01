import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { mapWithConcurrency } from "../../supabase/functions/_shared/fetch";

const ROOT = path.resolve(__dirname, "../..");

function readFnSource(fn: string): string {
  return fs.readFileSync(path.join(ROOT, `supabase/functions/${fn}/index.ts`), "utf8");
}

describe("Edge Functions quota hardening", () => {
  describe("public-api — timeout + res.ok guards", () => {
    const src = readFnSource("public-api");

    it("all external fetch calls have a 10s AbortSignal.timeout", () => {
      expect(src).toContain("signal: AbortSignal.timeout(10000)");
    });

    it("getWeather / getEarthquakes / getAirQuality throw on !res.ok before parsing JSON", () => {
      expect(src).toContain("if (!res.ok) throw new Error(`Open-Meteo weather error");
      expect(src).toContain("if (!res.ok) throw new Error(`USGS earthquake error");
      expect(src).toContain("if (!res.ok) throw new Error(`Open-Meteo air quality error");
    });

    it("social_summary / historical guard JSON parsing behind res.ok", () => {
      expect(src).toContain("const posts = res.ok ? await res.json() : [];");
      expect(src).toContain("const rows = res.ok ? await res.json() : [];");
    });
  });

  describe("job-worker — timeout on internal edge-function fetch", () => {
    const src = readFnSource("job-worker");

    it("uses a 15s AbortSignal.timeout", () => {
      expect(src).toContain("signal: AbortSignal.timeout(15000)");
    });
  });

  describe("traffic-teyit — Gemini timeout", () => {
    const src = readFnSource("traffic-teyit");

    it("Gemini fetch has a 25s AbortSignal.timeout", () => {
      expect(src).toContain("signal: AbortSignal.timeout(25000)");
    });
  });

  describe("transport-scrape — bounded route scraping", () => {
    const src = readFnSource("transport-scrape");

    it("Firecrawl scrape has a 15s timeout", () => {
      expect(src).toContain("signal: AbortSignal.timeout(15000)");
    });

    it("intercity route scraping uses mapWithConcurrency with limit 3", () => {
      expect(src).toMatch(/mapWithConcurrency\(\s*INTERCITY_ROUTES,\s*3/);
    });

    it("does not fire all intercity routes at once via Promise.all", () => {
      expect(src).not.toContain("Promise.all(INTERCITY_ROUTES.map");
    });
  });

  describe("data-scrape — timeouts on all external fetches", () => {
    const src = readFnSource("data-scrape");

    it("weather / air quality / earthquakes / frankfurter / news have 10s timeouts", () => {
      expect(src).toContain("signal: AbortSignal.timeout(10000)");
      expect(src).toContain("AbortSignal.timeout(10000)");
    });

    it("Gemini discovery call has a 25s timeout", () => {
      expect(src).toContain("signal: AbortSignal.timeout(25000)");
    });

    it("weather / air quality / earthquakes throw on !res.ok before parsing JSON", () => {
      expect(src).toContain("if (!res.ok) throw new Error(`Open-Meteo weather error");
      expect(src).toContain("if (!res.ok) throw new Error(`Open-Meteo AQ error");
      expect(src).toContain("if (!res.ok) throw new Error(`USGS earthquake error");
    });

    it("news fetch guards JSON parsing behind res.ok", () => {
      expect(src).toContain("if (!res.ok) continue;");
    });
  });

  describe("reference-data — bounded TomTom burst + cache-first", () => {
    const src = readFnSource("reference-data");

    it("TomTom segment fetch has an 8s timeout and res.ok check (in _shared/tomtom.ts)", () => {
      const tomtomSrc = fs.readFileSync(path.join(ROOT, "supabase/functions/_shared/tomtom.ts"), "utf8");
      expect(tomtomSrc).toContain("signal: AbortSignal.timeout(8000)");
      expect(tomtomSrc).toContain("if (!res.ok)");
      expect(tomtomSrc).toContain("throw new Error(`TomTom");
    });

    it("TomTom district burst uses mapWithConcurrency with limit 3", () => {
      expect(src).toMatch(/mapWithConcurrency\(\s*todo,\s*3/);
    });

    it("traffic districts are re-scraped each call (cache-first short-circuit removed)", () => {
      // Cache-first short-circuit (todo filtresi) kaldırıldı: cache dolmuş
      // bile her çağrıda tüm ilçeler yeniden taranır (cron 5 dk).
      expect(src).not.toContain("const cachedNames = new Set(previousHotspots.map((h) => h.name));");
      expect(src).toContain("const todo = TRAFFIC_POINTS;");
    });
  });

  describe("osint-lookup — Nitter failover budget", () => {
    const src = readFnSource("osint-lookup");

    it("caps failover at max 3 instances and a 12s total budget", () => {
      expect(src).toContain("const maxInstances = 3;");
      expect(src).toContain("const totalBudgetMs = 12_000;");
      expect(src).toContain("signal: AbortSignal.timeout(Math.min(5000, remaining))");
    });
  });

  describe("mapWithConcurrency behavioral guard", () => {
    it("with limit 3, never exceeds 3 concurrent for 13 items", async () => {
      let inFlight = 0;
      let maxInFlight = 0;
      const items = Array.from({ length: 13 }, (_, i) => i);
      await mapWithConcurrency(items, 3, async (n) => {
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((r) => setTimeout(r, 5));
        inFlight--;
        return n;
      });
      expect(maxInFlight).toBeLessThanOrEqual(3);
    });
  });
});
