import { spawnSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";
import * as agentCollect from "../../scripts/agent-collect.mjs";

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
});
