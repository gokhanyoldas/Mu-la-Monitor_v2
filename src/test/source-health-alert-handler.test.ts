import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  handleSourceHealthAlertRequest,
  type SourceHealthAlertDeps,
  type SourceHealthAlertSupabase,
} from "../../supabase/functions/source-health-alert/handler";
import type { SourceHealthRow } from "../../supabase/functions/source-health-alert/logic";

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

function stubEnv(values: Record<string, string>): void {
  const env = new Map(Object.entries(values));
  vi.stubGlobal("Deno", {
    env: {
      get: (key: string) => env.get(key) ?? null,
    },
  });
}

function createSupabase(rows: SourceHealthRow[]): SourceHealthAlertSupabase {
  return {
    from: (table) => ({
      select: async (columns: string) => ({ data: rows, error: null }),
    }),
  };
}

function createDeps(
  rows: SourceHealthRow[],
  fetchImpl: typeof fetch,
): SourceHealthAlertDeps {
  return { supabase: createSupabase(rows), fetch: fetchImpl };
}

const request = () => new Request("http://localhost/functions/v1/source-health-alert");

describe("source-health-alert handler", () => {
  beforeEach(() => {
    stubEnv({
      TELEGRAM_BOT_TOKEN: "TEST_BOT_TOKEN",
      TELEGRAM_ADMIN_CHAT_ID: "ADMIN_CHAT_ID",
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("returns 200 and sends nothing when all sources are healthy", async () => {
    const recent = new Date(Date.now() - 60_000).toISOString();
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );
    const deps = createDeps(
      [
        row({ source_name: "weather", last_success_at: recent, consecutive_failures: 0 }),
        row({ source_name: "air_quality", last_success_at: recent, consecutive_failures: 2 }),
      ],
      fetchMock as unknown as typeof fetch,
    );

    const res = await handleSourceHealthAlertRequest(request(), deps);

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      ok: true,
      healthy: true,
      alerts: 0,
      sent: false,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns 200 and sends one message to the admin chat when a source is unhealthy", async () => {
    const recent = new Date(Date.now() - 60_000).toISOString();
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );
    const deps = createDeps(
      [
        row({
          source_name: "news-scrape",
          consecutive_failures: 4,
          last_success_at: recent,
          last_failure_at: new Date(Date.now() - 120_000).toISOString(),
          last_error: "HTTP 503 upstream",
        }),
      ],
      fetchMock as unknown as typeof fetch,
    );

    const res = await handleSourceHealthAlertRequest(request(), deps);

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({
      ok: true,
      healthy: false,
      alerts: 1,
      sent: true,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.telegram.org/botTEST_BOT_TOKEN/sendMessage");
    expect(init?.method).toBe("POST");

    const payload = JSON.parse(String(init?.body));
    expect(payload.chat_id).toBe("ADMIN_CHAT_ID");
    expect(payload.text).toContain("1 kaynak sorunlu");
    expect(payload.text).toContain("news-scrape");
    expect(payload.text).toContain("4 ardışık hata");
  });

  it("returns 500 without sending when TELEGRAM_ADMIN_CHAT_ID is missing", async () => {
    vi.stubGlobal("Deno", {
      env: {
        get: (key: string) => (key === "TELEGRAM_BOT_TOKEN" ? "TEST_BOT_TOKEN" : null),
      },
    });
    const fetchMock = vi.fn();
    const deps = createDeps([row({ source_name: "news-scrape", consecutive_failures: 3 })], fetchMock as unknown as typeof fetch);

    const res = await handleSourceHealthAlertRequest(request(), deps);

    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toMatchObject({
      ok: false,
      error: expect.stringContaining("TELEGRAM_ADMIN_CHAT_ID"),
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});