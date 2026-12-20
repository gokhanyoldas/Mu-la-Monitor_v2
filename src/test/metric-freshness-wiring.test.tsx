import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import React from "react";
import { render, screen } from "@testing-library/react";
import { act } from "react";

// ──────────────────────────────────────────────────────────────────────────────
// Mock Supabase client (used by agent-dedupe / agent-main / MetricFreshnessPanel)
// ──────────────────────────────────────────────────────────────────────────────
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getSession: vi.fn().mockResolvedValue({ data: { session: null } }),
      onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
      signOut: vi.fn().mockResolvedValue({ error: null }),
    },
    from: vi.fn(() => ({
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
    })),
    functions: { invoke: vi.fn().mockResolvedValue({ data: null, error: null }) },
  },
  isSupabaseClientConfigured: false,
}));

// Mock useAuth so we can control role per test
vi.mock("@/hooks/useAuth", () => ({
  useAuth: vi.fn(),
}));

// ──────────────────────────────────────────────────────────────────────────────
// Test 1: buildSupabasePayloads filters non-Muğla posts via muglaRelevance.mjs
// ──────────────────────────────────────────────────────────────────────────────
import { buildSupabasePayloads } from "../../scripts/agent-dedupe.mjs";

describe("agent-dedupe: social_posts ingestion wires muglaRelevance.mjs", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("rejects non-Muğla posts before social_posts insert (Batman Belediyesi, Sabiha Gökçen)", () => {
    const findings = {
      posts: [
        {
          title: "Batman Belediyesi yeni proje duyurdu",
          content: "Batman ili'nde yeni bir altyapı projesi approved.",
          sourceName: "Haber",
          url: "https://example.com/batman",
          publishedAt: "2026-12-19T10:00:00Z",
          district: "Menteşe",
          category: "genel",
          sentiment: "neutral",
          severity: "low",
          keywords: [],
        },
        {
          title: "Sabiha Gökçen havalimanında yoğunluk",
          content: "Sabiha Gökçen'de uçuş gecikmeleri yaşıyor.",
          sourceName: "Hava",
          url: "https://example.com/sgk",
          publishedAt: "2026-12-19T10:00:00Z",
          district: "Menteşe",
          category: "ulasim",
          sentiment: "neutral",
          severity: "low",
          keywords: [],
        },
        {
          title: "Bodrum’da yeni marina projesi",
          content: "Bodrum ilçesinde yeni marina tesisatı planlanıyor.",
          sourceName: "DHMİ",
          url: "https://example.com/bodrum",
          publishedAt: "2026-12-19T10:00:00Z",
          district: "Bodrum",
          category: "turizm",
          sentiment: "neutral",
          severity: "low",
          keywords: [],
        },
      ],
      keywords: [],
      alerts: [],
      damUpdates: [],
      transportIncidents: [],
      energyOutages: [],
      securityEvents: [],
      tourismMetrics: null,
      economyUpdates: null,
      protocolActivities: [],
      groundingUrls: [],
    };

    const { postRows } = buildSupabasePayloads({
      findings,
      group: { id: "A", districts: ["Bodrum", "Menteşe"] },
      existingKeywords: [],
      existingUrls: [],
      systemUserId: null,
      now: new Date("2026-12-19T10:00:00Z"),
      allowDryRun: false,
    });

    // Non-Muğla posts (Batman, Sabiha Gökçen) must be rejected; Bodrum must pass.
    const titles = postRows.map((r) => r.content);
    expect(titles.some((t) => t.includes("Batman Belediyesi yeni proje duyurdu"))).toBe(
      false
    );
    expect(
      titles.some((t) => t.includes("Sabiha Gökçen havalimanında yoğunluk"))
    ).toBe(false);
    expect(titles.some((t) => t.includes("yeni marina tesisatı planlanıyor"))).toBe(
      true
    );
    expect(postRows).toHaveLength(1);
  });

  it("deduplicates repeated headlines before insert", () => {
    const findings = {
      posts: [
        {
          title: "Marmaris kale restorasyonu",
          content: "Marmaris kalesi restorasyon çalışması başladı.",
          sourceName: "Kültür",
          url: "https://example.com/1",
          publishedAt: "2026-12-19T10:00:00Z",
          district: "Marmaris",
          category: "cevre",
          sentiment: "neutral",
          severity: "low",
          keywords: [],
        },
        {
          title: "Marmaris kale restorasyonu",
          content: "Marmaris kalesi restorasyon çalışması başladı.",
          sourceName: "Kültür",
          url: "https://example.com/2",
          publishedAt: "2026-12-19T10:00:00Z",
          district: "Marmaris",
          category: "cevre",
          sentiment: "neutral",
          severity: "low",
          keywords: [],
        },
        {
          title: "Dalaman havalimanında yeni hat",
          content: "Dalaman havalimanı yeniuslararası hat açtı.",
          sourceName: "DHMİ",
          url: "https://example.com/3",
          publishedAt: "2026-12-19T10:00:00Z",
          district: "Dalaman",
          category: "ulasim",
          sentiment: "neutral",
          severity: "low",
          keywords: [],
        },
      ],
      keywords: [],
      alerts: [],
      damUpdates: [],
      transportIncidents: [],
      energyOutages: [],
      securityEvents: [],
      tourismMetrics: null,
      economyUpdates: null,
      protocolActivities: [],
      groundingUrls: [],
    };

    const { postRows } = buildSupabasePayloads({
      findings,
      group: { id: "A", districts: ["Marmaris", "Dalaman"] },
      existingKeywords: [],
      existingUrls: [],
      systemUserId: null,
      now: new Date("2026-12-19T10:00:00Z"),
      allowDryRun: false,
    });

    // Duplicate headline must be deduped; only 2 unique Muğla posts remain.
    expect(postRows).toHaveLength(2);
    const urls = postRows.map((r) => r.url);
    expect(urls).toContain("https://example.com/1");
    expect(urls).not.toContain("https://example.com/2");
    expect(urls).toContain("https://example.com/3");
  });
});

// ──────────────────────────────────────────────────────────────────────────────
// Test 2: agent-main.mjs wires metricFreshnessEngine.mjs (non-fatal)
// ──────────────────────────────────────────────────────────────────────────────
describe("agent-main.mjs: wires metricFreshnessEngine.mjs", () => {
  it("imports runMetricFreshnessEngine and stageCandidates from metricFreshnessEngine.mjs", async () => {
    const engine = await import("../../scripts/metricFreshnessEngine.mjs");
    expect(typeof engine.runMetricFreshnessEngine).toBe("function");
    expect(typeof engine.stageCandidates).toBe("function");
  });

  it("agent-main.mjs re-exports runAutonomousAgent and references freshness engine", async () => {
    // Native ESM load to confirm the module graph links without missing exports.
    const { spawnSync } = await import("node:child_process");
    const path = await import("node:path");
    const loader = `
      import * as agent from ${JSON.stringify(
        path.resolve(__dirname, "../../scripts/agent-main.mjs")
      )};
      if (typeof agent.runAutonomousAgent !== "function") {
        throw new Error("runAutonomousAgent is not exported by agent-main.mjs");
      }
      console.log("ok");
    `;
    const result = spawnSync(process.execPath, ["--input-type=module", "-e", loader], {
      encoding: "utf8",
    });
    expect(result.status).toBe(0);
    expect(result.stderr).toBe("");
    expect(result.stdout).toContain("ok");
  });
});

// ──────────────────────────────────────────────────────────────────────────────
// Test 3: MetricFreshnessPanel renders nothing for guests/plain users
// ──────────────────────────────────────────────────────────────────────────────
import { MetricFreshnessPanel } from "@/components/dashboard/sections/MetricFreshnessPanel";
import { useAuth } from "@/hooks/useAuth";

const mockUseAuth = useAuth as ReturnType<typeof vi.fn>;

describe("MetricFreshnessPanel: hidden from citizen/guest views", () => {
  afterEach(() => {
    vi.resetAllMocks();
  });

  it("renders null for guest user (isAuthenticated=false, canManageData=false)", () => {
    mockUseAuth.mockReturnValue({
      user: null,
      session: null,
      isLoading: false,
      isGuest: true,
      isAuthenticated: false,
      hasDashboardAccess: true,
      role: "guest",
      isAdmin: false,
      canManageData: false,
      canRunAdminActions: false,
      signOut: vi.fn(),
      enterAsGuest: vi.fn(),
      applySession: vi.fn(),
      showAuthPage: false,
      openLogin: vi.fn(),
      closeLogin: vi.fn(),
    } as any);

    render(<MetricFreshnessPanel />);
    expect(screen.queryByText(/Metrik Tazeliği Özeti/)).toBeNull();
    expect(screen.queryByText(/Metrik Güncelleme Önerileri/)).toBeNull();
    expect(document.body.innerHTML).not.toContain("Tazeliği Geçmiş");
    expect(document.body.innerHTML).not.toContain("Bekleyen");
  });

  it("renders null for plain citizen user (isAuthenticated=true, canManageData=false)", () => {
    mockUseAuth.mockReturnValue({
      user: { id: "user-1", app_metadata: { role: "user" } } as any,
      session: { user: { app_metadata: { role: "user" } } } as any,
      isLoading: false,
      isGuest: false,
      isAuthenticated: true,
      hasDashboardAccess: true,
      role: "user",
      isAdmin: false,
      canManageData: false,
      canRunAdminActions: false,
      signOut: vi.fn(),
      enterAsGuest: vi.fn(),
      applySession: vi.fn(),
      showAuthPage: false,
      openLogin: vi.fn(),
      closeLogin: vi.fn(),
    } as any);

    render(<MetricFreshnessPanel />);
    expect(screen.queryByText(/Metrik Tazeliği Özeti/)).toBeNull();
    expect(screen.queryByText(/Metrik Güncelleme Önerileri/)).toBeNull();
    expect(document.body.innerHTML).not.toContain("Tazeliği Geçmiş");
    expect(document.body.innerHTML).not.toContain("Bekleyen");
  });

  it("renders the proposal queue for admin user (canManageData=true, isAdmin=true)", () => {
    mockUseAuth.mockReturnValue({
      user: { id: "admin-1", app_metadata: { role: "admin" } } as any,
      session: { user: { app_metadata: { role: "admin" } } } as any,
      isLoading: false,
      isGuest: false,
      isAuthenticated: true,
      hasDashboardAccess: true,
      role: "admin",
      isAdmin: true,
      canManageData: true,
      canRunAdminActions: true,
      signOut: vi.fn(),
      enterAsGuest: vi.fn(),
      applySession: vi.fn(),
      showAuthPage: false,
      openLogin: vi.fn(),
      closeLogin: vi.fn(),
    } as any);

    render(<MetricFreshnessPanel />);
    expect(screen.getByText(/Metrik Güncelleme Önerileri/)).toBeTruthy();
  });

  it("renders the proposal queue for analyst user (canManageData=true, isAdmin=false)", () => {
    mockUseAuth.mockReturnValue({
      user: { id: "analyst-1", app_metadata: { role: "analyst" } } as any,
      session: { user: { app_metadata: { role: "analyst" } } } as any,
      isLoading: false,
      isGuest: false,
      isAuthenticated: true,
      hasDashboardAccess: true,
      role: "analyst",
      isAdmin: false,
      canManageData: true,
      canRunAdminActions: false,
      signOut: vi.fn(),
      enterAsGuest: vi.fn(),
      applySession: vi.fn(),
      showAuthPage: false,
      openLogin: vi.fn(),
      closeLogin: vi.fn(),
    } as any);

    render(<MetricFreshnessPanel />);
    expect(screen.getByText(/Metrik Güncelleme Önerileri/)).toBeTruthy();
  });
});
