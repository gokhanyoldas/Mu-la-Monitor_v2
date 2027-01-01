import React from "react";
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TooltipProvider } from "@/components/ui/tooltip";
import { I18nProvider } from "@/hooks/useTranslation";
import { AccessibilityProvider } from "@/contexts/AccessibilityContext";
import { UnifiedIntelligenceProvider } from "@/contexts/UnifiedIntelligenceContext";
import { AuthProvider } from "@/hooks/useAuth";
import { DashboardHeader } from "@/components/dashboard/DashboardHeader";
import { NewsletterSignupWidget } from "@/components/dashboard/NewsletterSignupWidget";
import { readFileSync } from "node:fs";
import path from "node:path";

function renderWrapped(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <TooltipProvider>
          <AccessibilityProvider>
            <I18nProvider>
              <UnifiedIntelligenceProvider>
                <AuthProvider>{ui}</AuthProvider>
              </UnifiedIntelligenceProvider>
            </I18nProvider>
          </AccessibilityProvider>
        </TooltipProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe("PR 5 — Mobile layout, MapLibre compact attribution & WCAG viewport polish", () => {
  afterEach(() => {
    cleanup();
  });

  it("DashboardHeader renders the mobile right-edge scroll cue and single-row utility bar", () => {
    renderWrapped(<DashboardHeader activeTab="sosyal" />);

    expect(screen.getByTestId("tab-bar-scroll-cue")).toBeInTheDocument();
    const headerSrc = readFileSync(
      path.resolve(process.cwd(), "src/components/dashboard/DashboardHeader.tsx"),
      "utf8"
    );
    expect(headerSrc).toContain("flex-nowrap shrink-0");
  });

  it("NewsletterSignupWidget keeps the KVKK checkbox fixed square (shrink-0 h-4 w-4)", () => {
    renderWrapped(<NewsletterSignupWidget />);

    const checkbox = screen.getByRole("checkbox", { name: /KVKK\/İYS onayı/i });
    expect(checkbox.className).toContain("shrink-0");
    expect(checkbox.className).toContain("h-4");
    expect(checkbox.className).toContain("w-4");
  });

  it("MapLibreMap initializes attributionControl in compact mode and collapses default open state", () => {
    const mapSrc = readFileSync(
      path.resolve(process.cwd(), "src/components/map/MapLibreMap.tsx"),
      "utf8"
    );
    expect(mapSrc).toContain("compact: true");
    expect(mapSrc).toContain('classList.remove("maplibregl-compact-show")');
  });

  it("index.html allows mobile pinch-to-zoom (no user-scalable=no / maximum-scale=1.0)", () => {
    const html = readFileSync(path.resolve(process.cwd(), "index.html"), "utf8");
    expect(html).toContain('content="width=device-width, initial-scale=1.0"');
    expect(html).not.toContain("user-scalable=no");
  });
});
