import { spawnSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";
import * as agentCollect from "../../scripts/agent-collect.mjs";
import * as agentBarrel from "../../scripts/run-autonomous-agent.mjs";
import * as mediaEngine from "../../scripts/mediaDigestEngine.mjs";
import * as mediaWatchlist from "../../scripts/mediaWatchlist.mjs";

const RUN_SCRIPT_PATH = path.resolve(__dirname, "../../scripts/run-autonomous-agent.mjs");

describe("autonomous intelligence agent import integrity", () => {
  it("exports isRetryableHttpStatus from agent-collect", () => {
    expect(typeof agentCollect.isRetryableHttpStatus).toBe("function");
  });

  it("treats transient HTTP statuses as retryable and permanent ones as non-retryable", () => {
    const retryable = [408, 425, 429, 500, 502, 503, 504];
    const nonRetryable = [200, 204, 400, 401, 403, 404, 409, 422, 501];

    for (const status of retryable) {
      expect(
        agentCollect.isRetryableHttpStatus(status),
        `HTTP ${status} should be retryable`,
      ).toBe(true);
    }

    for (const status of nonRetryable) {
      expect(
        agentCollect.isRetryableHttpStatus(status),
        `HTTP ${status} should not be retryable`,
      ).toBe(false);
    }
  });

  it("loads run-autonomous-agent.mjs under native Node ESM without a missing-export SyntaxError", () => {
    // Vite can resolve/bundle named imports differently from native Node, so load
    // the entry point in a child process to reproduce the CI ESM link error exactly.
    const loader = `
      import * as agent from ${JSON.stringify(RUN_SCRIPT_PATH)};
      if (typeof agent.runAutonomousAgent !== "function") {
        throw new Error("runAutonomousAgent is not exported by run-autonomous-agent.mjs");
      }
      if (typeof agent.isRetryableHttpStatus !== "function") {
        throw new Error("isRetryableHttpStatus is not re-exported by run-autonomous-agent.mjs");
      }
      console.log("ok");
    `;

    const result = spawnSync(process.execPath, ["--input-type=module", "-e", loader], {
      encoding: "utf8",
    });

    expect(result.status).toBe(0);
    expect(result.stderr, result.stderr).toBe("");
    expect(result.stdout).toContain("ok");
  });

  it("exports the media monitoring engine and watchlist from the agent barrel", () => {
    expect(typeof agentBarrel.buildMediaDigest).toBe("function");
    expect(typeof agentBarrel.buildMediaMonitoringTelegramHtml).toBe("function");
    expect(typeof agentBarrel.classifyMediaItem).toBe("function");
    expect(typeof agentCollect.readExtraRssFeeds).toBe("function");
    expect(mediaEngine.buildMediaDigest).toBeTypeOf("function");
    expect(mediaWatchlist.MEDIA_WATCHLIST.districts).toHaveLength(13);
  });

  it("loads the media engine/watchlist under native Node ESM and clusters duplicate quakes", () => {
    const loader = `
      import * as agent from ${JSON.stringify(RUN_SCRIPT_PATH)};
      import * as engine from ${JSON.stringify(path.resolve(__dirname, "../../scripts/mediaDigestEngine.mjs"))};
      import * as watchlist from ${JSON.stringify(path.resolve(__dirname, "../../scripts/mediaWatchlist.mjs"))};

      if (typeof agent.buildMediaDigest !== "function") throw new Error("buildMediaDigest missing from barrel");
      if (typeof agent.classifyMediaItem !== "function") throw new Error("classifyMediaItem missing from barrel");
      if (typeof engine.buildMediaMonitoringTelegramHtml !== "function") throw new Error("Telegram renderer missing");
      if (!Array.isArray(watchlist.MEDIA_WATCHLIST.districts) || watchlist.MEDIA_WATCHLIST.districts.length !== 13) {
        throw new Error("watchlist districts incomplete");
      }

      const digest = engine.buildMediaDigest({
        items: [
          { title: "Datça açıklarında 4,2 büyüklüğünde deprem", url: "https://example.com/1", source: "AFAD", published_at: "2026-12-19T09:00:00Z" },
          { title: "M 4.3 - 10 km NE of Datça, Turkey", url: "https://example.com/2", source: "USGS", published_at: "2026-12-19T09:10:00Z" },
        ],
        now: new Date("2026-12-19T10:00:00Z"),
      });

      if (digest.items.length !== 1) throw new Error("duplicate quakes were not clustered");
      if (digest.items[0].sourceCount !== 2) throw new Error("source count incorrect");
      console.log("ok");
    `;

    const result = spawnSync(process.execPath, ["--input-type=module", "-e", loader], {
      encoding: "utf8",
    });

    expect(result.status).toBe(0);
    expect(result.stderr, result.stderr).toBe("");
    expect(result.stdout).toContain("ok");
  });
});
