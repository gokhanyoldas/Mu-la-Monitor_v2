import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import React from "react";
import { render, screen, cleanup, waitFor } from "@testing-library/react";

// ─────────────────────────────────────────────────────────────
// Mocks (top-level, hoisted)
// ─────────────────────────────────────────────────────────────

// Supabase client: publicly readable tables return a recent row so the
// freshness checks resolve to "healthy"; job-worker's table is absent.
const tableRows: Record<string, any> = {
  social_posts: { collected_at: new Date().toISOString() },
  alert_events: { created_at: new Date().toISOString() },
  ai_summaries: { generated_at: new Date().toISOString() },
  protocol_scrape_status: { scraped_at: new Date().toISOString() },
};

function makeChain(row: any | null) {
  const chain: any = {
    maybeSingle: vi.fn().mockResolvedValue({ data: row, error: null }),
  };
  chain.select = vi.fn().mockReturnValue(chain);
  chain.eq = vi.fn().mockReturnValue(chain);
  chain.order = vi.fn().mockReturnValue(chain);
  chain.limit = vi.fn().mockReturnValue(chain);
  return chain;
}

const fromMock = vi.fn((table: string) => makeChain(tableRows[table] ?? null));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getSession: vi.fn().mockResolvedValue({ data: { session: null } }),
      onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
    },
    from: fromMock,
    channel: vi.fn(() => ({
      subscribe: vi.fn((cb: any) => { cb("SUBSCRIBED"); }),
      unsubscribe: vi.fn(),
    })),
  },
  isSupabaseClientConfigured: false,
}));

vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

vi.mock("@/hooks/useTranslation", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/hooks/useTranslation")>();
  return {
    ...actual,
    useTranslation: () => ({
      lang: "tr" as const,
      t: (key: string) => key,
      translate: (text: any) => (typeof text === "string" ? text : String(text ?? "")),
    }),
    I18nProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  };
});

// ─────────────────────────────────────────────────────────────
// fetch spy — TomTom goes to the app proxy, not api.tomtom.com
// ─────────────────────────────────────────────────────────────
let fetchSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.clearAllMocks();
  fromMock.mockClear();
  fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input: any) => {
    const url = String(input);
    if (url.includes("/api/tomtom-proxy")) {
      return new Response(null, { status: 200 });
    }
    if (url.includes("api.open-meteo.com")) {
      return new Response(JSON.stringify({ current_weather: { temperature: 20 } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    return new Response(null, { status: 404 });
  });
});

afterEach(() => {
  cleanup();
  fetchSpy.mockRestore();
});

// ─────────────────────────────────────────────────────────────
describe("SystemHealthPanel — TomTom proxy (no direct api.tomtom.com call)", () => {
  it("calls /api/tomtom-proxy and never api.tomtom.com directly", async () => {
    const { SystemHealthPanel } = await import("@/components/admin/SystemHealthPanel");
    render(React.createElement(SystemHealthPanel));

    await waitFor(() => expect(screen.getByTestId("system-health-panel")).toBeInTheDocument());

    const tomtomCalls = fetchSpy.mock.calls.filter(([url]) => String(url).includes("tomtom"));
    expect(tomtomCalls.length).toBeGreaterThan(0);
    // Every tomtom-related fetch targets the app proxy, never the upstream host directly.
    tomtomCalls.forEach(([url]) => {
      expect(String(url)).not.toContain("api.tomtom.com");
      expect(String(url)).toContain("/api/tomtom-proxy");
    });
    // The tomtom row should report healthy via the proxy.
    expect(await screen.findByText("HTTP 200 · Sağlıklı")).toBeInTheDocument();
  });

  it("reports Yapılandırılmamış when the proxy returns 500 (key missing)", async () => {
    fetchSpy.mockImplementation(async (input: any) => {
      const url = String(input);
      if (url.includes("/api/tomtom-proxy")) return new Response(null, { status: 500 });
      return new Response(null, { status: 404 });
    });
    const { SystemHealthPanel } = await import("@/components/admin/SystemHealthPanel");
    render(React.createElement(SystemHealthPanel));
    expect(await screen.findByText("HTTP 500 · Yapılandırılmamış")).toBeInTheDocument();
  });
});

// ─────────────────────────────────────────────────────────────
describe("SystemHealthPanel — Edge Functions (no browser HEAD + apikey)", () => {
  it("queries Supabase tables instead of calling functions/v1 with apikey", async () => {
    const { SystemHealthPanel } = await import("@/components/admin/SystemHealthPanel");
    render(React.createElement(SystemHealthPanel));

    await waitFor(() =>
      expect(screen.getAllByTestId(/^health-fn-/).length).toBe(6),
    );

    // No fetch to Supabase Edge Functions with an apikey header.
    const edgeCalls = fetchSpy.mock.calls.filter(([url]) => String(url).includes("functions/v1"));
    expect(edgeCalls.length).toBe(0);
    fetchSpy.mock.calls.forEach(([_url, init]) => {
      const headers = (init as any)?.headers ?? {};
      expect(headers).not.toHaveProperty("apikey");
      expect(headers).not.toHaveProperty("Apikey");
    });

    // Freshness checks hit real, publicly readable tables.
    expect(fromMock).toHaveBeenCalledWith("social_posts");
    expect(fromMock).toHaveBeenCalledWith("alert_events");
    expect(fromMock).toHaveBeenCalledWith("ai_summaries");
    expect(fromMock).toHaveBeenCalledWith("protocol_scrape_status");
    // job-worker's table (job_queue) is service-role only → never queried from browser.
    expect(fromMock).not.toHaveBeenCalledWith("job_queue");
  });

  it("labels job-worker as server-internal since its table is not browser-readable", async () => {
    const { SystemHealthPanel } = await import("@/components/admin/SystemHealthPanel");
    render(React.createElement(SystemHealthPanel));
    expect(await screen.findByText("Sunucu içi (doğrudan erişim kapalı)")).toBeInTheDocument();
  });

  it("reports Kayıt yok when a table has no rows", async () => {
    fromMock.mockImplementation(() => makeChain(null));
    const { SystemHealthPanel } = await import("@/components/admin/SystemHealthPanel");
    render(React.createElement(SystemHealthPanel));
    const rows = await screen.findAllByText("Kayıt yok");
    expect(rows.length).toBe(5);
  });
});

// ─────────────────────────────────────────────────────────────
describe("SystemHealthPanel — autoRefresh", () => {
  it("defaults to false (manual 'Şimdi Kontrol Et' only)", async () => {
    const { SystemHealthPanel } = await import("@/components/admin/SystemHealthPanel");
    render(React.createElement(SystemHealthPanel));
    await waitFor(() => expect(screen.getByTestId("health-autorefresh")).toBeInTheDocument());
    const checkbox = screen.getByTestId("health-autorefresh") as HTMLInputElement;
    expect(checkbox.checked).toBe(false);
  });

  it("shows the 5-minute interval label (not 60 seconds)", async () => {
    const { SystemHealthPanel } = await import("@/components/admin/SystemHealthPanel");
    render(React.createElement(SystemHealthPanel));
    await waitFor(() => expect(screen.getByTestId("health-autorefresh")).toBeInTheDocument());
    expect(await screen.findByText("Oto Yenile (5dk)")).toBeInTheDocument();
  });
});
