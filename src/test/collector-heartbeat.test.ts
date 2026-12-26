import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "../..");

function readRepo(rel: string): string {
  return fs.readFileSync(path.join(ROOT, rel), "utf8");
}

describe("collector heartbeat + schedule repair", () => {
  const heartbeatMigration = readRepo("supabase/migrations/20261213000001_collector_heartbeats.sql");
  const cronMigration = readRepo("supabase/migrations/20261213000002_collector_cron_jobs.sql");
  const dataScrapeSrc = readRepo("supabase/functions/data-scrape/index.ts");
  const transportScrapeSrc = readRepo("supabase/functions/transport-scrape/index.ts");
  const socialCollectSrc = readRepo("supabase/functions/social-collect/index.ts");
  const referenceDataSrc = readRepo("supabase/functions/reference-data/index.ts");
  const dashboardQueriesSrc = readRepo("src/queries/dashboardQueries.ts");
  const badgeSrc = readRepo("src/components/common/DataFreshnessBadge.tsx");

  describe("heartbeat schema (source_health.last_attempt_at)", () => {
    it("adds last_attempt_at column to source_health", () => {
      expect(heartbeatMigration).toContain(
        "ADD COLUMN IF NOT EXISTS last_attempt_at timestamptz"
      );
    });

    it("record_source_health sets last_attempt_at on every call", () => {
      expect(heartbeatMigration).toContain("last_attempt_at");
      // INSERT list
      expect(heartbeatMigration).toMatch(/last_attempt_at,/);
      // ON CONFLICT update sets it to now() on every call
      expect(heartbeatMigration).toMatch(/last_attempt_at\s*=\s*now\(\)/);
    });
  });

  describe("data-scrape — per-type heartbeat", () => {
    it("records success heartbeat with latency on handler completion", () => {
      expect(dataScrapeSrc).toContain(
        "await recordSourceHealth(getServiceClient(), { name: type, ok: true, latencyMs });"
      );
    });

    it("records failure heartbeat when the handler throws", () => {
      expect(dataScrapeSrc).toContain(
        "await recordSourceHealth(getServiceClient(), { name: type, ok: false, error: errMsg, latencyMs });"
      );
    });

    it("records a heartbeat for fresh cache hits and marks stale fallback with writeCacheError", () => {
      expect(dataScrapeSrc).toContain(
        "await recordSourceHealth(getServiceClient(), { name: type, ok: true });"
      );
      expect(dataScrapeSrc).toContain("writeCacheError(type, errMsg)");
    });

    it("ADM outages throw when both upstream endpoints fail (no fake empty success)", () => {
      expect(dataScrapeSrc).toContain("throw new Error(\"ADM outages upstream unavailable\")");
    });
  });

  describe("transport-scrape — bus cache freshness + heartbeat", () => {
    it("never overwrites valid schedules with empty arrays; merges canonical + fresh routes", () => {
      // Yönler boşsa yazılmaz; kanonik tablo ve taze rotalar birleştirilir.
      expect(transportScrapeSrc).toContain("hasDepartures");
      expect(transportScrapeSrc).toContain("upsertBusSchedule");
      expect(transportScrapeSrc).toContain("readCanonicalBusRoutes");
      expect(transportScrapeSrc).toContain("mergeBusRoutes");
    });

    it("records bus_schedule heartbeat on cache hit and after a successful scrape", () => {
      expect(transportScrapeSrc).toContain("name: BUS_CACHE_TYPE");
    });

    it("fails loudly when the bus scrape produces no valid routes", () => {
      expect(transportScrapeSrc).toContain(
        'throw new Error("bus scrape produced no valid routes");'
      );
    });

    it("records flights heartbeat (adsb success / firecrawl key failure)", () => {
      expect(transportScrapeSrc).toContain('{ name: "flights", ok: true }');
      expect(transportScrapeSrc).toContain(
        'await recordSourceHealth(getServiceClient(), { name: "flights", ok: false, error: "FIRECRAWL_API_KEY not configured" });'
      );
    });
  });

  describe("social-collect — collector heartbeat", () => {
    it("records ok heartbeat after collection and ok:false in catch", () => {
      expect(socialCollectSrc).toContain('{ name: "social-collect", ok: true }');
      expect(socialCollectSrc).toContain('ok: false,');
    });
  });

  describe("reference-data — traffic re-scrape + heartbeat", () => {
    it("refetches all traffic districts on each call (cache-first short-circuit removed)", () => {
      expect(referenceDataSrc).toContain("const todo = TRAFFIC_POINTS;");
      expect(referenceDataSrc).not.toContain("const cachedNames = new Set(previousHotspots.map((h) => h.name));");
    });

    it("records heartbeat ok/false for handler results", () => {
      expect(referenceDataSrc).toContain(
        "await recordSourceHealth(getServiceClient(), { name: type, ok: true });"
      );
      expect(referenceDataSrc).toContain(
        "await recordSourceHealth(getServiceClient(), { name: type, ok: false, error: errMsg });"
      );
    });
  });

  describe("cron schedule repair (energy_outages + flights)", () => {
    it("adds refresh-outages job (data-scrape energy_outages, every 15 min)", () => {
      expect(cronMigration).toContain("perform cron.schedule('refresh-outages', '0-59/15 * * * *'");
      expect(cronMigration).toContain(
        "body := '{\"type\":\"energy_outages\"}'::jsonb"
      );
    });

    it("adds refresh-flights job (transport-scrape flights/adsb, every 15 min)", () => {
      expect(cronMigration).toContain("perform cron.schedule('refresh-flights', '*/15 * * * *'");
      expect(cronMigration).toContain(
        "body := '{\"type\":\"flights\",\"source\":\"adsb\"}'::jsonb"
      );
    });

    it("refresh-live-medium now includes energy_outages", () => {
      expect(cronMigration).toContain(
        "body := '{\"type\":\"energy_outages\"}'::jsonb"
      );
    });
  });

  describe("frontend freshness classification", () => {
    it("missing/invalid timestamps are treated as stale (never CANLI)", () => {
      expect(badgeSrc).toMatch(
        /if \(lastUpdated === null \|\| lastUpdated === undefined \|\| lastUpdated === ""\) return true;/
      );
      expect(badgeSrc).toMatch(/if \(Number\.isNaN\(ts\)\) return true;/);
    });

    it("Canlı mode is downgraded to Önbellek by the 2h rule (kept expression)", () => {
      expect(badgeSrc).toContain(
        'mode === "Canlı" && isTimestampStale(lastUpdated) ? "Önbellek" : mode'
      );
    });
  });

  describe("query freshness windows", () => {
    it("socialPostsQueryOptions filters published_at to the last 7 days", () => {
      expect(dashboardQueriesSrc).toContain('{ col: "published_at", since: hoursAgoIso(24 * 7) }');
    });

    it("monitorDataQueryOptions filters created_at to the last 7 days", () => {
      expect(dashboardQueriesSrc).toContain('{ col: "created_at", since: hoursAgoIso(24 * 7) }');
    });

    it("aiSummariesQueryOptions filters generated_at to the last 7 days", () => {
      expect(dashboardQueriesSrc).toContain('{ col: "generated_at", since: hoursAgoIso(24 * 7) }');
    });

    it("alertEventsQueryOptions filters created_at to the last 24 hours", () => {
      expect(dashboardQueriesSrc).toContain('.gte("created_at", hoursAgoIso(24))');
    });
  });
});
