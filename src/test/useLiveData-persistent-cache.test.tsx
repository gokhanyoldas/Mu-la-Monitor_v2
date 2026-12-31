import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const mockState = vi.hoisted(() => ({
  cacheRow: null as Record<string, unknown> | null,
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
      chain.select = vi.fn(() => chain);
      chain.eq = vi.fn(() => chain);
      chain.neq = vi.fn(() => chain);
      chain.gte = vi.fn(() => chain);
      chain.order = vi.fn(() => chain);
      chain.limit = vi.fn(async () => ({
        data: table === "live_data_cache" && mockState.cacheRow ? [mockState.cacheRow] : [],
        error: null,
      }));
      chain.maybeSingle = vi.fn(async () => ({
        data: table === "live_data_cache" ? mockState.cacheRow : null,
        error: null,
      }));
      return chain;
    }),
    functions: {
      invoke: vi.fn(async () => ({ data: null, error: null })),
    },
    removeAllChannels: vi.fn(async () => []),
    channel: vi.fn((name: string) => {
      const ch: Record<string, unknown> = { name, state: "closed" };
      ch.on = vi.fn(() => ch);
      ch.subscribe = vi.fn((statusCb?: (status: string) => void) => {
        statusCb?.("SUBSCRIBED");
        return ch;
      });
      return ch;
    }),
    removeChannel: vi.fn(async () => "ok"),
  },
}));

import { useLiveData } from "@/hooks/useLiveData";
import { resetRealtimeSingleton } from "@/lib/supabase-realtime-singleton";

function Consumer({ label }: { label: string }) {
  const { data, isLoading } = useLiveData<any>("traffic_density");
  return (
    <>
      <span data-testid={`${label}-status`}>
        {isLoading ? "loading" : data ? (data.stale === true ? "stale" : "fresh") : "empty"}
      </span>
      <span data-testid={`${label}-realtime`}>
        {data?.is_real_time === true ? "realtime" : "not-realtime"}
      </span>
      <span data-testid={`${label}-marker`}>{String(data?.marker ?? "")}</span>
      <span data-testid={`${label}-expires`}>{String(data?.expires_at ?? "")}</span>
    </>
  );
}

const threeDaysAgo = new Date(Date.now() - 3 * 24 * 3600 * 1000).toISOString();
const oneMinuteAgo = new Date(Date.now() - 60_000).toISOString();

function renderConsumer() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  render(
    <QueryClientProvider client={qc}>
      <Consumer label="a" />
    </QueryClientProvider>
  );
}

beforeEach(() => {
  resetRealtimeSingleton();
  mockState.cacheRow = null;
});

afterEach(() => {
  resetRealtimeSingleton();
  vi.restoreAllMocks();
});

describe("useLiveData — persistent cache freshness", () => {
  it("fetched_at ve expires_at 3 gün eski, last_checked_at 1 dakika önce -> stale=false", async () => {
    mockState.cacheRow = {
      data_type: "traffic_density",
      data: {
        hotspots: [{ name: "Bodrum", density: 40 }],
        source: "TomTom",
        fetched_at: threeDaysAgo,
        marker: "cache-row",
      },
      fetched_at: threeDaysAgo,
      expires_at: threeDaysAgo,
      last_checked_at: oneMinuteAgo,
    };

    renderConsumer();

    await waitFor(() => expect(screen.getByTestId("a-status").textContent).toBe("fresh"));
    expect(screen.getByTestId("a-realtime").textContent).toBe("realtime");
    expect(screen.getByTestId("a-marker").textContent).toBe("cache-row");

    // Son kullanma zamanı last_checked_at + TTL; eski expires_at değil.
    const expiresAt = new Date(screen.getByTestId("a-expires").textContent ?? "");
    expect(Number.isFinite(expiresAt.getTime())).toBe(true);
    expect(expiresAt.getTime()).toBeGreaterThan(Date.now());
    expect(expiresAt.toISOString()).not.toBe(threeDaysAgo);
  });

  it("aynı satırda error varsa last_checked_at taze olsa bile stale=true", async () => {
    mockState.cacheRow = {
      data_type: "traffic_density",
      data: {
        hotspots: [{ name: "Bodrum", density: 40 }],
        source: "TomTom",
        fetched_at: threeDaysAgo,
        marker: "cache-row",
      },
      fetched_at: threeDaysAgo,
      expires_at: threeDaysAgo,
      last_checked_at: oneMinuteAgo,
      error: "TomTom API hatası",
    };

    renderConsumer();

    await waitFor(() => expect(screen.getByTestId("a-status").textContent).toBe("stale"));
    expect(screen.getByTestId("a-realtime").textContent).toBe("not-realtime");
  });

  it("payload içinde stale bayrağı varsa last_checked_at taze olsa bile stale=true", async () => {
    mockState.cacheRow = {
      data_type: "traffic_density",
      data: {
        hotspots: [{ name: "Bodrum", density: 40 }],
        source: "TomTom",
        fetched_at: threeDaysAgo,
        marker: "cache-row",
        stale: true,
      },
      fetched_at: threeDaysAgo,
      expires_at: threeDaysAgo,
      last_checked_at: oneMinuteAgo,
      error: null,
    };

    renderConsumer();

    await waitFor(() => expect(screen.getByTestId("a-status").textContent).toBe("stale"));
    expect(screen.getByTestId("a-realtime").textContent).toBe("not-realtime");
  });
});