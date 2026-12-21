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

vi.mock("@/components/investigation/InvestigationGraph", () => ({
  InvestigationGraph: () => React.createElement("div", { "data-testid": "mock-investigation" }),
}));

vi.mock("@/components/investigation/InterrogationRoomConsole", () => ({
  InterrogationRoomConsole: () =>
    React.createElement("div", { "data-testid": "mock-console" }),
}));

vi.mock("@/components/dashboard/MuglaNetworkDiagram", () => ({
  MuglaNetworkDiagram: () => React.createElement("div", { "data-testid": "mock-network" }),
}));

vi.mock("@/components/investigation/LiveCivicGraph", () => ({
  LiveCivicGraph: () => React.createElement("div", { "data-testid": "mock-live-civic" }),
}));

vi.mock("@/components/dashboard/PanelHelpTooltip", () => ({
  PanelHelpTooltip: () => null,
}));

describe("InvestigationHub — Canlı İlişki Ağı modu", () => {
  it("üç mod sunar ve mevcut modlar korunur", async () => {
    render(<InvestigationHub />);

    expect(screen.getByTestId("hub-toggle-verification")).toBeInTheDocument();
    expect(screen.getByTestId("hub-toggle-network")).toBeInTheDocument();
    expect(screen.getByTestId("hub-toggle-civic")).toBeInTheDocument();

    // Varsayılan: Haber Doğrulama
    expect(screen.getByTestId("mock-investigation")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("hub-toggle-civic"));
    expect(await screen.findByTestId("mock-live-civic")).toBeInTheDocument();
    expect(screen.queryByTestId("mock-investigation")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("hub-toggle-network"));
    expect(await screen.findByTestId("mock-network")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("hub-toggle-verification"));
    expect(await screen.findByTestId("mock-investigation")).toBeInTheDocument();
  });
});

describe("parseTabFromParams — canlı mod URL eşlemesi", () => {
  it("view=civic diyagram modunu Canlı İlişki Ağı'ya eşler", () => {
    expect(parseTabFromParams(new URLSearchParams("tab=diyagram&view=civic")).hubView).toBe(
      "civic_live"
    );
    expect(parseTabFromParams(new URLSearchParams("tab=diyagram&view=network")).hubView).toBe(
      "protocol_network"
    );
    expect(parseTabFromParams(new URLSearchParams("tab=diyagram")).hubView).toBe("verification");
  });
});