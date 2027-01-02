import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { readFileSync } from "node:fs";
import path from "node:path";
import { I18nProvider } from "@/hooks/useTranslation";
import { mapStructuredBusScheduleRows } from "@/queries/dashboardQueries";

const mockUseBusScheduleQuery = vi.fn();

vi.mock("@/queries/dashboardQueries", async () => {
  const actual = await vi.importActual<typeof import("@/queries/dashboardQueries")>(
    "@/queries/dashboardQueries"
  );
  return {
    ...actual,
    useBusScheduleQuery: () => mockUseBusScheduleQuery(),
  };
});

import { BusScheduleSection } from "@/components/dashboard/sections/BusScheduleSection";

describe("PR 1 — MUTTAŞ ESM cron & BusScheduleSection source attribution", () => {
  beforeEach(() => {
    mockUseBusScheduleQuery.mockReset();
  });

  it("scripts/muttas-transit-scrape.ts uses ESM import, normalized SUPABASE_URL, space-free PostgREST onConflict, and limit(1)", () => {
    const src = readFileSync(
      path.resolve(process.cwd(), "scripts/muttas-transit-scrape.ts"),
      "utf8"
    );
    expect(src).toMatch(/import\s+\{\s*createClient\s*\}\s+from\s+["']@supabase\/supabase-js["']/);
    expect(src).toContain("normalizeSupabaseUrl(");
    expect(src).not.toMatch(/\brequire\s*\(/);
    expect(src).toContain('onConflict: "line_code,direction,day_type"');
    expect(src).toMatch(/\.limit\(1\)\s*\.maybeSingle\(\)/);
    const queriesSrc = readFileSync(
      path.resolve(process.cwd(), "src/queries/dashboardQueries.ts"),
      "utf8"
    );
    expect(queriesSrc).toContain(".limit(1200)");
  });

  it("mapStructuredBusScheduleRows maps public.bus_schedule rows into outbound/return district routes", () => {
    const { routes, latestFetchedAt } = mapStructuredBusScheduleRows(
      [
        {
          line_code: "48-2",
          route_name: "Menteşe - Bodrum",
          operator: "MUTTAŞ",
          direction: 0,
          day_type: "weekday",
          departures: ["07:00", "08:30"],
          source_url: "https://ulasim.muttas.com.tr/hat/48-2",
          fetched_at: "2027-01-01T04:15:00Z",
        },
        {
          line_code: "48-2",
          route_name: "Menteşe - Bodrum",
          operator: "MUTTAŞ",
          direction: 1,
          day_type: "weekday",
          departures: ["09:00", "10:30"],
          source_url: "https://ulasim.muttas.com.tr/hat/48-2",
          fetched_at: "2027-01-01T04:16:00Z",
        },
      ],
      "cached"
    );

    expect(routes).toHaveLength(1);
    expect(routes[0]).toMatchObject({
      carrier: "MUTTAŞ",
      from: "Menteşe",
      to: "Bodrum",
      type: "ilçe",
      line: "48-2",
      outbound_weekday: ["07:00", "08:30"],
      return_weekday: ["09:00", "10:30"],
      source: "https://ulasim.muttas.com.tr/hat/48-2",
    });
    expect(latestFetchedAt).toBe("2027-01-01T04:16:00Z");
  });

  it("labels Obilet URLs as Obilet (never MUTTAŞ) and switches to MUTTAŞ on district filter", () => {
    mockUseBusScheduleQuery.mockReturnValue({
      isFetching: false,
      refetch: vi.fn(),
      data: {
        dataMode: "cached",
        lastFetchedAt: "2027-01-01T18:30:00Z",
        routes: [
          {
            carrier: "Pamukkale",
            from: "Muğla",
            to: "İstanbul",
            departures: ["09:30", "16:30"],
            duration: "11s",
            price: "₺1599",
            type: "şehirlerarası",
            source: "https://www.obilet.com/otobus-bileti/mugla-istanbul",
            dataMode: "cached",
          },
          {
            carrier: "MUTTAŞ",
            from: "Menteşe",
            to: "Bodrum",
            departures: ["07:00", "09:00"],
            duration: "2s 30dk",
            price: "₺180",
            type: "ilçe",
            source: "https://ulasim.muttas.com.tr/hat/48-2",
            dataMode: "cached",
          },
        ],
      },
    });

    render(
      <I18nProvider>
        <BusScheduleSection />
      </I18nProvider>
    );

    const obiletLink = screen.getByRole("link", { name: "Obilet" });
    expect(obiletLink).toHaveAttribute(
      "href",
      "https://www.obilet.com/otobus-bileti/mugla-istanbul"
    );
    expect(screen.queryByRole("link", { name: "MUTTAŞ" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "İlçe" }));
    const muttasLink = screen.getByRole("link", { name: "MUTTAŞ" });
    expect(muttasLink).toHaveAttribute("href", "https://ulasim.muttas.com.tr/hat/48-2");
  });
});
