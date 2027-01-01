import { afterEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { InvestigationHub } from "@/components/investigation/InvestigationHub";
import { parseTabFromParams } from "@/hooks/useMonitorUrlState";

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ isAdmin: false }),
}));

vi.mock("@/components/investigation/LiveCivicGraph", () => ({
  LiveCivicGraph: () => (
    <section data-testid="live-civic-graph">
      <h2>Canlı İlişki Ağı</h2>
    </section>
  ),
}));

describe("Diyagram — Canlı İlişki Ağı", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("only renders the live relationship graph without removed verification or topology views", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    render(
      <MemoryRouter>
        <InvestigationHub />
      </MemoryRouter>
    );

    expect(screen.getByTestId("live-civic-graph")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Canlı İlişki Ağı" })).toBeInTheDocument();
    expect(screen.queryByText(/Haber Doğrulama/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/13 İlçe Bağlantı Haritası/i)).not.toBeInTheDocument();
    expect(consoleError).not.toHaveBeenCalled();
  });

  it("routes legacy and stale diagram URLs to Diyagram's default live graph", () => {
    expect(parseTabFromParams(new URLSearchParams("tab=ag_grafigi&view=network"))).toEqual({
      tab: "diyagram",
    });
    expect(parseTabFromParams(new URLSearchParams("tab=diyagram&view=verification"))).toEqual({
      tab: "diyagram",
    });
  });
});
