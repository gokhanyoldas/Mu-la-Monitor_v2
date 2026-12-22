// src/test/live-civic-graph-integration.test.tsx
// Layer 3 — InvestigationHub içinde üçlü mod seçicisi (Haber Doğrulama /
// 13 İlçe Haritası / Canlı İlişki Ağı) ve URL `view=civic` eşlemesi.

import { describe, it, expect, vi } from "vitest";
import React from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { InvestigationHub } from "@/components/investigation/InvestigationHub";
import { parseTabFromParams } from "@/hooks/useMonitorUrlState";

vi.mock("@/hooks/useTranslation", () => ({
  useTranslation: () => ({
    lang: "tr",
    t: (key: string) => key,
    translate: (text: unknown) => String(text ?? ""),
  }),
  I18nProvider: ({ children }: { children: React.ReactNode }) => children,
}));

vi.mock("@/contexts/UnifiedIntelligenceContext", () => ({
  useUnifiedIntelligence: () => ({
    dynamicDossiers: [],
    activeDynamicDossierId: null,
    setActiveDynamicDossierId: vi.fn(),
  }),
}));

vi.mock("@/store/useMonitorStore", () => {
  const state = {
    diagramEvents: [],
    socialFeed: { items: [] },
    protocolMembers: [],
  };
  return {
    useMonitorStore: (selector: (value: typeof state) => unknown) => selector(state),
    selectDiagramEvents: () => state.diagramEvents,
    selectSocialFeed: () => state.socialFeed,
    selectProtocolMembers: () => state.protocolMembers,
  };
});

vi.mock("@/services/liveDiagramBuilder", () => ({
  fetchLiveDiagramSources: async () => ({ posts: [], alerts: [], protocolMembers: [] }),
  buildLiveDiagramGraph: () => ({
    nodes: [],
    links: [],
    dossiers: [],
    posts: [],
    alerts: [],
    protocolMembers: [],
    fetchedAt: new Date().toISOString(),
  }),
}));

vi.mock("@/components/investigation/InvestigationEvidenceCards", () => ({
  InvestigationEvidenceCards: () =>
    React.createElement("div", { "data-testid": "mock-evidence-cards" }),
}));

vi.mock("@/components/investigation/InterrogationRoomConsole", () => ({
  InterrogationRoomConsole: () =>
    React.createElement("div", { "data-testid": "mock-console" }),
}));

vi.mock("@/components/investigation/LiveCivicGraph", () => ({
  LiveCivicGraph: () => React.createElement("div", { "data-testid": "mock-live-civic" }),
}));

vi.mock("@/components/dashboard/PanelHelpTooltip", () => ({
  PanelHelpTooltip: () => null,
}));

describe("InvestigationHub — mod seçicisi", () => {
  it("yalnızca haber doğrulama ve canlı ilişki ağı modu sunar; topology modu yoktur", async () => {
    render(<InvestigationHub />);

    expect(screen.getByTestId("hub-toggle-verification")).toBeInTheDocument();
    expect(screen.queryByTestId("hub-toggle-network")).toBeNull();
    expect(screen.getByTestId("hub-toggle-civic")).toBeInTheDocument();

    // Varsayılan: Haber Doğrulama (kanıt kartları)
    expect(screen.getByTestId("mock-evidence-cards")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("hub-toggle-civic"));
    expect(await screen.findByTestId("mock-live-civic")).toBeInTheDocument();
    expect(screen.queryByTestId("mock-evidence-cards")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("hub-toggle-verification"));
    expect(await screen.findByTestId("mock-evidence-cards")).toBeInTheDocument();
  });
});

describe("parseTabFromParams — eski topology URL'leri verification'a düşer", () => {
  it("view=civic diyagram modunu Canlı İlişki Ağı'ya eşler", () => {
    expect(parseTabFromParams(new URLSearchParams("tab=diyagram&view=civic")).hubView).toBe(
      "civic_live"
    );
    expect(parseTabFromParams(new URLSearchParams("tab=diyagram")).hubView).toBe("verification");
  });

  it("eski view=network / view=topology / tab=ag_grafigi varsayılan doğrulama görünümüne düşer", () => {
    expect(parseTabFromParams(new URLSearchParams("tab=diyagram&view=network")).hubView).toBe(
      "verification"
    );
    expect(parseTabFromParams(new URLSearchParams("tab=diyagram&view=topology")).hubView).toBe(
      "verification"
    );
    expect(parseTabFromParams(new URLSearchParams("tab=ag_grafigi")).hubView).toBe("verification");
    expect(parseTabFromParams(new URLSearchParams("tab=ag_grafigi")).tab).toBe("diyagram");
  });
});