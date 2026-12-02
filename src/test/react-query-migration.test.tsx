import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import React from "react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render, act, waitFor, screen } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";

const mockState = vi.hoisted(() => ({
  selectCounts: {} as Record<string, number>,
  channelCalls: [] as string[],
  subscribeCalls: 0,
  tableHandlers: new Map<string, (payload: unknown) => void>(),
  tableRows: {
    monitor_data: [
      {
        source: "otonom-ajan",
        district_name: "Bodrum",
        category: "ulasim",
        sentiment: "neutral",
        content: JSON.stringify({
          tabKey: "ulasim",
          summary: "Bodrum kavşak akışı dengeli.",
          metrics: { trafficDensity: 42 },
        }),
        created_at: "2026-12-01T09:00:00.000Z",
      },
    ],
    districts: [
      { id: 1, name: "Menteşe", lat: 37.2153, lng: 28.3636 },
      { id: 2, name: "Bodrum", lat: 37.0344, lng: 27.4305 },
    ],
    alert_events: [
      {
        id: "a1",
        type: "fire",
        severity: "high",
        title: "Milas kırsalında duman ihbarı",
        body: "Ekipler yönlendirildi.",
        source: "OGM",
        created_at: "2026-12-01T09:05:00.000Z",
      },
    ],
    live_data_cache: [
      {
        data_type: "traffic_density",
        data: {
          hotspots: [{ name: "Bodrum", lat: 37.0344, lon: 27.4305, density: 48 }],
          source: "TomTom Traffic Flow",
          fetched_at: "2026-12-01T09:00:00.000Z",
        },
        fetched_at: "2026-12-01T09:00:00.000Z",
      },
    ],
    protocol_members: [],
    protocol_changes: [],
    ai_summaries: [],
    social_posts: [],
  } as Record<string, Array<Record<string, unknown>>>,
}));

vi.mock("@/integrations/supabase/client", () => ({
  isSupabaseClientConfigured: true,
  supabase: {
    auth: {
      getSession: vi.fn(async () => ({ data: { session: null }, error: null })),
      onAuthStateChange: vi.fn(() => ({
        data: { subscription: { unsubscribe: vi.fn() } },
      })),
    },
    from: vi.fn((table: string) => {
      const chain: Record<string, unknown> = {};
      chain.select = vi.fn(() => {
        mockState.selectCounts[table] = (mockState.selectCounts[table] ?? 0) + 1;
        return chain;
      });
      chain.eq = vi.fn(() => chain);
      chain.neq = vi.fn(() => chain);
      chain.gte = vi.fn(() => chain);
      chain.order = vi.fn(() => chain);
      chain.limit = vi.fn(async () => ({
        data: mockState.tableRows[table] ?? [],
        error: null,
      }));
      chain.maybeSingle = vi.fn(async () => {
        const rows = mockState.tableRows[table] ?? [];
        return { data: rows[0] ?? null, error: null };
      });
      return chain;
    }),
    functions: {
      invoke: vi.fn(async () => ({ data: null, error: null })),
    },
    removeAllChannels: vi.fn(async () => []),
    channel: vi.fn((name: string) => {
      mockState.channelCalls.push(name);
      const ch: Record<string, unknown> = { name, state: "closed" };
      ch.on = vi.fn(
        (
          type: string,
          filter: { table?: string },
          cb: (payload: unknown) => void
        ) => {
          if (type === "postgres_changes" && filter?.table) {
            mockState.tableHandlers.set(filter.table, cb);
          }
          return ch;
        }
      );
      ch.subscribe = vi.fn((statusCb?: (status: string) => void) => {
        mockState.subscribeCalls += 1;
        ch.state = "joined";
        statusCb?.("SUBSCRIBED");
        return ch;
      });
      return ch;
    }),
    removeChannel: vi.fn(async () => "ok"),
  },
}));

import {
  QUERY_CLIENT_DEFAULT_OPTIONS,
  createAppQueryClient,
} from "@/lib/query-client";
import {
  dashboardQueryKeys,
  useAlertEventsQuery,
  useDistrictsQuery,
  useFlightsQuery,
  useMonitorDataQuery,
  useOpenMeteoFireRiskQuery,
  useTomtomTrafficQuery,
} from "@/queries/dashboardQueries";
import { useSupabaseRealtimeSync } from "@/hooks/useSupabaseRealtimeSync";
import { useRealtimeAlerts } from "@/hooks/useRealtimeAlerts";
import {
  SINGLETON_REALTIME_CHANNEL_NAME,
  resetRealtimeSingleton,
} from "@/lib/supabase-realtime-singleton";
import { useMonitorStore } from "@/store/useMonitorStore";

function ConcurrentMonitorConsumer({ label }: { label: string }) {
  const monitor = useMonitorDataQuery();
  const districts = useDistrictsQuery();
  const alerts = useAlertEventsQuery();
  const traffic = useTomtomTrafficQuery();
  const fireRisk = useOpenMeteoFireRiskQuery();
  const flights = useFlightsQuery();

  return (
    <div data-testid={`consumer-${label}`}>
      <span data-testid={`monitor-${label}`}>{monitor.data?.length ?? 0}</span>
      <span data-testid={`districts-${label}`}>{districts.data?.length ?? 0}</span>
      <span data-testid={`alerts-${label}`}>{alerts.data?.length ?? 0}</span>
      <span data-testid={`traffic-${label}`}>
        {traffic.data?.hotspots?.[0]?.density ?? 0}
      </span>
      <span data-testid={`fire-${label}`}>{fireRisk.data?.temperature ?? 0}</span>
      <span data-testid={`flights-${label}`}>{flights.data?.summary.dlm ?? 0}</span>
    </div>
  );
}

function RealtimeSyncHarness() {
  useSupabaseRealtimeSync(true);
  const { alerts } = useRealtimeAlerts({ minSeverity: "high" });
  const monitor = useMonitorDataQuery();
  const districts = useDistrictsQuery();
  const traffic = useTomtomTrafficQuery();

  return (
    <div>
      <span data-testid="rt-alerts-count">{alerts.length}</span>
      <span data-testid="rt-monitor-count">{monitor.data?.length ?? 0}</span>
      <span data-testid="rt-districts-count">{districts.data?.length ?? 0}</span>
      <span data-testid="rt-traffic-density">
        {traffic.data?.hotspots?.[0]?.density ?? 0}
      </span>
    </div>
  );
}

describe("@tanstack/react-query v5 root setup, deduplicated queryOptions & realtime cache sync", () => {
  beforeEach(() => {
    resetRealtimeSingleton();
    useMonitorStore.getState().resetStore();
    localStorage.clear();
    mockState.selectCounts = {};
    mockState.channelCalls = [];
    mockState.subscribeCalls = 0;
    mockState.tableHandlers.clear();
  });

  afterEach(() => {
    resetRealtimeSingleton();
    vi.restoreAllMocks();
  });

  it("configures QueryClientProvider in src/main.tsx with exact conservative free-tier defaults", () => {
    expect(QUERY_CLIENT_DEFAULT_OPTIONS.queries).toEqual({
      staleTime: 60_000,
      gcTime: 300_000,
      refetchOnWindowFocus: false,
      retry: 1,
    });

    const qc = createAppQueryClient();
    expect(qc.getDefaultOptions().queries?.staleTime).toBe(60_000);
    expect(qc.getDefaultOptions().queries?.gcTime).toBe(300_000);
    expect(qc.getDefaultOptions().queries?.refetchOnWindowFocus).toBe(false);
    expect(qc.getDefaultOptions().queries?.retry).toBe(1);

    const mainSource = readFileSync(resolve(process.cwd(), "src/main.tsx"), "utf-8");
    expect(mainSource).toContain("QueryClientProvider");
    expect(mainSource).toContain("appQueryClient");

    const appSource = readFileSync(resolve(process.cwd(), "src/App.tsx"), "utf-8");
    expect(appSource).not.toContain("new QueryClient");
  });

  it("deduplicates concurrent monitor_data, districts, alert_events, TomTom, Open-Meteo, and flights queries into one request each", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("api.open-meteo.com")) {
        return {
          ok: true,
          json: async () => ({
            current: {
              temperature_2m: 29,
              relative_humidity_2m: 38,
              wind_speed_10m: 14,
              precipitation: 0,
            },
          }),
        } as unknown as Response;
      }
      if (url.includes("/api/flights")) {
        return {
          ok: true,
          json: async () => ({
            source: "adsb",
            airports: {
              DLM: { name: "Dalaman Havalimanı", active_count: 7, flights: [] },
              BJV: { name: "Milas-Bodrum Havalimanı", active_count: 5, flights: [] },
            },
          }),
        } as unknown as Response;
      }
      return { ok: false, json: async () => ({}) } as unknown as Response;
    });

    const qc = createAppQueryClient();

    render(
      <QueryClientProvider client={qc}>
        <ConcurrentMonitorConsumer label="A" />
        <ConcurrentMonitorConsumer label="B" />
        <ConcurrentMonitorConsumer label="C" />
      </QueryClientProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId("monitor-A").textContent).toBe("1");
      expect(screen.getByTestId("monitor-C").textContent).toBe("1");
      expect(screen.getByTestId("districts-B").textContent).toBe("2");
      expect(screen.getByTestId("alerts-C").textContent).toBe("1");
      expect(screen.getByTestId("traffic-B").textContent).toBe("48");
      expect(screen.getByTestId("fire-A").textContent).toBe("29");
      expect(screen.getByTestId("flights-C").textContent).toBe("7");
    });

    // Three concurrent consumers must share a single deduplicated request per resource
    expect(mockState.selectCounts.monitor_data).toBe(1);
    expect(mockState.selectCounts.districts).toBe(1);
    expect(mockState.selectCounts.alert_events).toBe(1);
    expect(mockState.selectCounts.live_data_cache).toBe(1);

    const openMeteoCalls = fetchSpy.mock.calls.filter(([u]) =>
      String(u).includes("api.open-meteo.com")
    );
    const flightsCalls = fetchSpy.mock.calls.filter(([u]) =>
      String(u).includes("/api/flights")
    );
    expect(openMeteoCalls).toHaveLength(1);
    expect(flightsCalls).toHaveLength(1);
  });

  it("updates React Query caches smoothly on Supabase Realtime events without duplicate subscriptions", async () => {
    const qc = createAppQueryClient();
    const invalidateSpy = vi.spyOn(qc, "invalidateQueries");

    render(
      <QueryClientProvider client={qc}>
        <RealtimeSyncHarness />
      </QueryClientProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId("rt-monitor-count").textContent).toBe("1");
      expect(screen.getByTestId("rt-districts-count").textContent).toBe("2");
      expect(screen.getByTestId("rt-alerts-count").textContent).toBe("1");
      expect(screen.getByTestId("rt-traffic-density").textContent).toBe("48");
    });

    // Strictly one singleton channel subscription
    expect(mockState.channelCalls).toEqual([SINGLETON_REALTIME_CHANNEL_NAME]);
    expect(mockState.subscribeCalls).toBe(1);

    // 1. Live traffic update pushed through live_data_cache -> setQueriesData updates UI directly
    act(() => {
      mockState.tableHandlers.get("live_data_cache")?.({
        eventType: "UPDATE",
        new: {
          data_type: "traffic_density",
          data: {
            hotspots: [{ name: "Bodrum", lat: 37.0344, lon: 27.4305, density: 79 }],
            source: "TomTom Traffic Flow",
            fetched_at: "2026-12-01T09:10:00.000Z",
          },
          fetched_at: "2026-12-01T09:10:00.000Z",
        },
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId("rt-traffic-density").textContent).toBe("79");
    });

    // 2. Realtime alert_events INSERT -> updates cache and active alerts without extra channels
    act(() => {
      mockState.tableHandlers.get("alert_events")?.({
        eventType: "INSERT",
        new: {
          id: "a2",
          type: "earthquake",
          severity: "critical",
          title: "M4.5 Bodrum Depremi",
          body: "Derinlik 8 km",
          source: "AFAD",
          created_at: "2026-12-01T09:12:00.000Z",
        },
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId("rt-alerts-count").textContent).toBe("2");
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: dashboardQueryKeys.alertEventsAll,
    });

    // 3. Realtime districts update -> invalidates districts query
    act(() => {
      mockState.tableHandlers.get("districts")?.({
        eventType: "UPDATE",
        new: { id: 3, name: "Marmaris", lat: 36.855, lng: 28.2742 },
      });
    });

    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: dashboardQueryKeys.districts(),
    });
    // Still strictly 1 Realtime subscription total
    expect(mockState.subscribeCalls).toBe(1);
  });
});
