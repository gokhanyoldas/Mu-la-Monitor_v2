import { describe, it, expect } from "vitest";
import {
  buildAlertMessage,
  selectAlertSources,
  type SourceHealthRow,
} from "../../supabase/functions/source-health-alert/logic";

const NOW = new Date("2026-12-27T06:00:00.000Z");

function row(
  overrides: Partial<SourceHealthRow> & Pick<SourceHealthRow, "source_name">,
): SourceHealthRow {
  return {
    last_success_at: null,
    last_failure_at: null,
    consecutive_failures: 0,
    last_error: null,
    last_http_status: null,
    last_status: null,
    ...overrides,
  };
}

describe("source-health-alert selection", () => {
  it("selects sources with 3+ consecutive failures", () => {
    const rows = [
      row({
        source_name: "news-scrape",
        consecutive_failures: 3,
        last_success_at: "2026-12-27T05:00:00Z",
      }),
    ];
    expect(selectAlertSources(rows, NOW).map((r) => r.source_name)).toEqual([
      "news-scrape",
    ]);
  });

  it("selects sources whose last success is older than 36 hours", () => {
    const rows = [
      row({
        source_name: "bus",
        last_success_at: "2026-12-25T12:00:00Z", // 42 saat
      }),
    ];
    expect(selectAlertSources(rows, NOW).map((r) => r.source_name)).toEqual(["bus"]);
  });

  it("does not alert for healthy sources", () => {
    const rows = [
      row({
        source_name: "weather",
        last_success_at: "2026-12-27T05:00:00Z",
        consecutive_failures: 0,
      }),
      row({
        source_name: "air_quality",
        last_success_at: "2026-12-27T05:59:00Z",
        consecutive_failures: 2,
      }),
    ];
    expect(selectAlertSources(rows, NOW)).toEqual([]);
  });

  it("uses a strict 36h boundary (exactly 36h is still fresh)", () => {
    const rows = [
      row({
        source_name: "boundary",
        last_success_at: "2026-12-25T18:00:00Z", // tam 36 saat
      }),
    ];
    expect(selectAlertSources(rows, NOW)).toEqual([]);
  });

  it("selects sources that never succeeded", () => {
    const rows = [row({ source_name: "never-succeeded" })];
    expect(selectAlertSources(rows, NOW)).toEqual(rows);
  });

  it("selects a source that both failed repeatedly and went stale", () => {
    const rows = [
      row({
        source_name: "protocol-scrape",
        consecutive_failures: 5,
        last_success_at: "2026-12-20T08:00:00Z",
      }),
    ];
    expect(selectAlertSources(rows, NOW)).toEqual(rows);
  });
});

describe("source-health-alert message", () => {
  it("builds a short Turkish message with failure count and source", () => {
    const message = buildAlertMessage(
      [
        row({
          source_name: "news-scrape",
          consecutive_failures: 4,
          last_success_at: "2026-12-26T10:00:00Z",
          last_failure_at: "2026-12-27T05:12:00Z",
          last_error: "HTTP 503 upstream",
        }),
      ],
      NOW,
    );

    expect(message).toContain("1 kaynak sorunlu");
    expect(message).toContain("news-scrape");
    expect(message).toContain("4 ardışık hata");
    expect(message).toContain("son hata 2026-12-27 05:12 UTC");
    expect(message).toContain("hata: HTTP 503 upstream");
    expect(message.length).toBeLessThan(500);
  });

  it("explains staleness with the required Turkish reason", () => {
    const message = buildAlertMessage(
      [row({ source_name: "bus", last_success_at: "2026-12-25T12:00:00Z" })],
      NOW,
    );

    expect(message).toContain("1 kaynak sorunlu");
    expect(message).toContain("bus");
    expect(message).toContain("42 saattir başarılı veri yok");
  });

  it("sorts newly broken sources with a recent success first, never-succeeded last", () => {
    const message = buildAlertMessage(
      [
        row({ source_name: "never-old", last_success_at: null }),
        row({ source_name: "old", last_success_at: "2026-12-20T00:00:00Z" }),
        row({ source_name: "recent", last_success_at: "2026-12-27T05:00:00Z" }),
      ],
      NOW,
    );

    const listed = message
      .split("\n")
      .filter((line) => line.startsWith("• "))
      .map((line) => line.replace(/^• /, "").split(" — ")[0]);

    expect(listed).toEqual(["recent", "old", "never-old"]);
  });

  it("sorts before truncating to 8, keeping never-succeeded last", () => {
    const sources: SourceHealthRow[] = [
      ...["never-1", "never-2", "never-3", "never-4", "never-5", "never-6"].map((name) =>
        row({ source_name: name }),
      ),
      row({ source_name: "old", last_success_at: "2026-12-20T00:00:00Z" }),
      row({ source_name: "mid", last_success_at: "2026-12-26T00:00:00Z" }),
      row({ source_name: "recent", last_success_at: "2026-12-27T05:00:00Z" }),
    ];

    const message = buildAlertMessage(sources, NOW);
    const listed = message
      .split("\n")
      .filter((line) => line.startsWith("• ") && line.includes(" — "))
      .map((line) => line.replace(/^• /, "").split(" — ")[0]);

    expect(listed.slice(0, 3)).toEqual(["recent", "mid", "old"]);
    expect(listed.slice(3)).toEqual([
      "never-1",
      "never-2",
      "never-3",
      "never-4",
      "never-5",
    ]);
    expect(listed).toHaveLength(8);
    expect(message).toContain("ve 1 kaynak daha");
  });

  it("mentions missing success history without inventing a timestamp", () => {
    const message = buildAlertMessage([row({ source_name: "never-succeeded" })], NOW);
    expect(message).toContain("hiç başarı kaydı yok");
    expect(message).not.toContain("son hata bilinmiyor");
  });

  it("lists multiple sources and the total count", () => {
    const message = buildAlertMessage(
      [
        row({
          source_name: "news-scrape",
          consecutive_failures: 3,
          last_success_at: "2026-12-27T05:00:00Z",
        }),
        row({ source_name: "bus", last_success_at: "2026-12-24T12:00:00Z" }),
      ],
      NOW,
    );

    expect(message).toContain("2 kaynak sorunlu");
    expect(message).toContain("news-scrape");
    expect(message).toContain("bus");
  });

  it("truncates very long error text to stay short", () => {
    const message = buildAlertMessage(
      [
        row({
          source_name: "data-scrape",
          consecutive_failures: 3,
          last_error: "x".repeat(500),
        }),
      ],
      NOW,
    );

    expect(message).toContain("…");
    expect(message.length).toBeLessThan(400);
  });

  it("produces no message (and thus no send) when all sources are healthy", () => {
    const healthy = [
      row({ source_name: "weather", last_success_at: "2026-12-27T05:00:00Z" }),
      row({ source_name: "air_quality", last_success_at: "2026-12-27T05:59:00Z", consecutive_failures: 2 }),
    ];
    expect(buildAlertMessage(selectAlertSources(healthy, NOW), NOW)).toBe("");
  });
});