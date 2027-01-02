import { describe, it, expect, vi } from "vitest";
import React from "react";
import { render, screen } from "@testing-library/react";
import fs from "node:fs";
import path from "node:path";

// ─────────────────────────────────────────────────────────────────────────────
// Source-invariant tests (repo pattern: read source files and assert content)
// ─────────────────────────────────────────────────────────────────────────────

const ROOT = path.resolve(__dirname, "../..");

function read(rel: string): string {
  return fs.readFileSync(path.join(ROOT, rel), "utf8");
}

describe("Release v1 hardening — source invariants", () => {
  it("vercel.json rewrites /vatandas to /index.html", () => {
    const v = JSON.parse(read("vercel.json"));
    const rw = v.rewrites.find((r: any) => r.source === "/vatandas");
    expect(rw).toBeDefined();
    expect(rw.destination).toBe("/index.html");
  });

  it("vercel.json CSP allows Google Fonts style/font sources", () => {
    const v = JSON.parse(read("vercel.json"));
    const csp = v.headers[0].headers.find((h: any) => h.key === "Content-Security-Policy").value;
    expect(csp).toContain("https://fonts.googleapis.com");
    expect(csp).toContain("https://fonts.gstatic.com");
  });

  it("App.tsx registers the /vatandas public route", () => {
    const s = read("src/App.tsx");
    expect(s).toContain('<Route path="/vatandas" element={<Index />} />');
  });

  it("SocialSection reference badges use info variant", () => {
    const s = read("src/components/dashboard/sections/SocialSection.tsx");
    expect(s).toContain('badge={`TÜİK ${demoYear}`} badgeVariant="info"');
    expect(s).toContain('badge={`MEB / MSKÜ ${eduYear}`} badgeVariant="info"');
    expect(s).toContain('badge={`İl Sağlık ${healthYear}`} badgeVariant="info"');
    expect(s).toContain('badgeVariant="info"');
  });

  it("EnergySection RenewableEnergyPanel uses REFERANS VERİ when not live", () => {
    const s = read("src/components/dashboard/sections/EnergySection.tsx");
    expect(s).toContain('badge={isLive ? "AKTİF" : "REFERANS VERİ"}');
    // The GES (280 MW) / RES (180 MW) figures are static reference values,
    // so the sub-badge must show "REFERANS VERİ" (origin="reference"), never "CANLI VERİ".
    expect(s).toContain('<DataOriginBadge origin="reference" className="mb-2" />');
  });

  it("EnvironmentSection AirQualityPanel falls back to REFERANS VERİ / info", () => {
    const s = read("src/components/dashboard/sections/EnvironmentSection.tsx");
    expect(s).toContain('badge={isLiveAqi ? resolvedLabel : "REFERANS VERİ"}');
    expect(s).toContain(': "info"}');
  });

  it("DataFreshnessBadge downgrades stale Canlı to Önbellek", () => {
    const s = read("src/components/common/DataFreshnessBadge.tsx");
    expect(s).toContain('mode === "Canlı" && isTimestampStale(lastUpdated) ? "Önbellek" : mode');
  });

  it("CityMap uses a correct canvas 2d feature check and shows unavailable state", () => {
    const s = read("src/components/map/CityMap.tsx");
    expect(s).toContain("const canvasContext =");
    expect(s).toContain('data-testid="city-map-unavailable"');
  });

  it("venue-occupancy Overpass fetch has a 10s timeout", () => {
    const s = read("supabase/functions/venue-occupancy/index.ts");
    expect(s).toContain("signal: AbortSignal.timeout(10000)");
  });

  it("dispatch-digest email/telegram fetches have 10s timeouts", () => {
    const s = read("supabase/functions/dispatch-digest/index.ts");
    expect((s.match(/AbortSignal\.timeout\(10000\)/g) || []).length).toBe(3);
  });

  it("agent-dispatch.mjs Telegram fetch has a 10s timeout", () => {
    const s = read("scripts/agent-dispatch.mjs");
    expect(s).toContain("signal: AbortSignal.timeout(10000)");
  });

  it("newsletterMailer.mjs Resend fetch has a 10s timeout", () => {
    const s = read("api/_lib/newsletterMailer.mjs");
    expect(s).toContain("signal: AbortSignal.timeout(10000)");
  });

  it("agent-collect.mjs Gemini SDK call is wrapped in a timeout guard", () => {
    const s = read("scripts/agent-collect.mjs");
    expect(s).toContain("function withTimeout(");
    expect(s).toContain("GEMINI_SDK_TIMEOUT_MS");
    expect(s).toMatch(/await withTimeout\(/);
  });

  it("data-scrape registers the energy_outages handler with ADM Elektrik endpoints", () => {
    const s = read("supabase/functions/data-scrape/index.ts");
    expect(s).toContain("energy_outages: fetchAdmOutages,");
    expect(s).toContain("async function fetchAdmOutages()");
    expect(s).toContain("https://www.admelektrik.com.tr/api/test-outages?city=mugla&action=outages");
    expect(s).toContain("https://www.admelektrik.com.tr/api/outages-v2-unplanned?city=mugla&action=outages");
    expect(s).toContain("signal: AbortSignal.timeout(10000)");
  });

  it("topojson file contains 13 district geometries", () => {
    const t = JSON.parse(read("public/data/mugla-districts.topo.json"));
    expect(t.type).toBe("Topology");
    expect(t.objects.districts.geometries).toHaveLength(13);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Behavioral tests
// ─────────────────────────────────────────────────────────────────────────────

vi.mock("@/hooks/useTranslation", () => ({
  useTranslation: () => ({
    lang: "tr" as const,
    t: (key: string) => key,
    translate: (text: any) => (typeof text === "string" ? text : String(text ?? "")),
  }),
}));

vi.mock("@/lib/time-utils", () => ({
  formatRelativeTime: () => "—",
}));

import { DataFreshnessBadge } from "@/components/common/DataFreshnessBadge";

describe("DataFreshnessBadge stale downgrade (behavioral)", () => {
  it("renders ÖNBELLEK instead of CANLI when lastUpdated is older than 2 hours", () => {
    render(
      React.createElement(DataFreshnessBadge, {
        source: "AFAD",
        lastUpdated: Date.now() - 3 * 24 * 60 * 60 * 1000,
        mode: "Canlı",
      })
    );
    expect(screen.getByText("ÖNBELLEK")).toBeInTheDocument();
    expect(screen.queryByText("CANLI")).not.toBeInTheDocument();
  });

  it("keeps CANLI for fresh timestamps (less than 2 hours old)", () => {
    render(
      React.createElement(DataFreshnessBadge, {
        source: "AFAD",
        lastUpdated: Date.now() - 60 * 60 * 1000,
        mode: "Canlı",
      })
    );
    expect(screen.getByText("CANLI")).toBeInTheDocument();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// CityMap behavioral test (jsdom has no canvas 2d support → clear
// "map unavailable" empty state instead of the loading placeholder).
// ─────────────────────────────────────────────────────────────────────────────

import { CityMap } from "@/components/map/CityMap";

describe("CityMap map-unavailable state (behavioral)", () => {
  it("shows the unavailable state instead of the loading placeholder when canvas is unsupported", () => {
    const spy = vi
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockReturnValue(null as any);
    try {
      render(React.createElement(CityMap, { variant: "public", height: "300px" }));
      expect(screen.getByTestId("city-map-unavailable")).toBeInTheDocument();
      expect(screen.queryByTestId("city-map-placeholder")).not.toBeInTheDocument();
    } finally {
      spy.mockRestore();
    }
  });
});
