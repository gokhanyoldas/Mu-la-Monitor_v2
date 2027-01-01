import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import handler, {
  isTileInMuglaBounds,
  resetTomTomProxyRateLimitForTest,
} from "../../api/tomtom-proxy";

function createMockRes() {
  const headers: Record<string, string> = {};
  let statusCode = 200;
  let body: unknown = null;

  const res: any = {
    setHeader: (k: string, v: string) => {
      headers[k.toLowerCase()] = v;
    },
    status: (code: number) => {
      statusCode = code;
      return res;
    },
    json: (payload: unknown) => {
      body = payload;
    },
    end: (chunk?: unknown) => {
      if (chunk !== undefined) body = chunk;
    },
    get statusCode() {
      return statusCode;
    },
    set statusCode(code: number) {
      statusCode = code;
    },
  };

  return {
    res,
    getStatus: () => statusCode,
    getHeaders: () => headers,
    getBody: () => body,
  };
}

describe("PR 6 — api/tomtom-proxy hardening (relative URL, CORS allowlist, Muğla bbox)", () => {
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.TOMTOM_API_KEY;

  beforeEach(() => {
    resetTomTomProxyRateLimitForTest();
    process.env.TOMTOM_API_KEY = "test-tomtom-key";
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.TOMTOM_API_KEY;
    else process.env.TOMTOM_API_KEY = originalKey;
    resetTomTomProxyRateLimitForTest();
  });

  it("isTileInMuglaBounds accepts Muğla tiles and rejects out-of-region tiles at z=10", () => {
    // Menteşe (37.215, 28.364) at z=10 -> x=592, y=397
    expect(isTileInMuglaBounds(10, 592, 397)).toBe(true);
    // Out-of-region (North Pole / Tokyo / New York)
    expect(isTileInMuglaBounds(10, 0, 0)).toBe(false);
    expect(isTileInMuglaBounds(10, 909, 403)).toBe(false);
    expect(isTileInMuglaBounds(10, 301, 384)).toBe(false);
    // Overview zoom allowed
    expect(isTileInMuglaBounds(0, 0, 0)).toBe(true);
  });

  it("handles Vercel relative req.url without throwing Invalid URL and returns 200 for Muğla tile", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers({ "content-type": "image/png" }),
      arrayBuffer: async () => new Uint8Array([137, 80, 78, 71]).buffer,
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const req: any = {
      method: "GET",
      url: "/api/tomtom-proxy?layer=traffic-flow&z=10&x=592&y=397",
      headers: {
        origin: "https://muglamonitor.vercel.app",
        "x-forwarded-for": "198.51.100.10",
      },
    };
    const mock = createMockRes();

    await handler(req, mock.res);

    expect(mock.getStatus()).toBe(200);
    expect(mock.getHeaders()["access-control-allow-origin"]).toBe(
      "https://muglamonitor.vercel.app"
    );
    expect(mock.getHeaders()["access-control-allow-origin"]).not.toBe("*");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("rejects unauthorized cross-origin requests with 403 and no wildcard CORS header", async () => {
    const req: any = {
      method: "GET",
      url: "/api/tomtom-proxy?layer=traffic-flow&z=10&x=592&y=397",
      headers: {
        origin: "https://evil.example.com",
        "x-forwarded-for": "198.51.100.11",
      },
    };
    const mock = createMockRes();

    await handler(req, mock.res);

    expect(mock.getStatus()).toBe(403);
    expect(mock.getHeaders()["access-control-allow-origin"]).toBeUndefined();
  });

  it("rejects out-of-region tiles with 400 before calling TomTom API", async () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const req: any = {
      method: "GET",
      url: "/api/tomtom-proxy?layer=basic-night&z=10&x=301&y=384",
      headers: {
        origin: "https://muglamonitor.vercel.app",
        "x-forwarded-for": "198.51.100.12",
      },
    };
    const mock = createMockRes();

    await handler(req, mock.res);

    expect(mock.getStatus()).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
