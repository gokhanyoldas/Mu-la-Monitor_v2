import { describe, it, expect, beforeEach, afterEach } from "vitest";
import React from "react";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { ResponsiveSheet } from "@/components/common/ResponsiveSheet";

const MOBILE_BREAKPOINT = 768;

function setInnerWidth(width: number) {
  Object.defineProperty(window, "innerWidth", {
    writable: true,
    configurable: true,
    value: width,
  });
}

function renderSheet(ui: React.ReactNode, options?: { innerWidth?: number }) {
  if (options?.innerWidth !== undefined) {
    setInnerWidth(options.innerWidth);
  }
  return render(ui);
}

describe("ResponsiveSheet — mobile sheet / desktop dialog", () => {
  beforeEach(() => {
    setInnerWidth(1024); // default: desktop
  });

  afterEach(() => {
    cleanup();
  });

  it("renders a bottom sheet on mobile (< 768px)", () => {
    setInnerWidth(375);
    renderSheet(
      <ResponsiveSheet defaultOpen title="Mobil Başlık" description="Mobil açıklama">
        <p data-testid="sheet-content">Mobil içerik</p>
      </ResponsiveSheet>
    );

    expect(screen.getByText("Mobil Başlık")).toBeInTheDocument();
    expect(screen.getByText("Mobil açıklama")).toBeInTheDocument();
    expect(screen.getByTestId("sheet-content")).toBeInTheDocument();

    // Bottom-sheet positioning (inset-x-0 bottom-0) on mobile
    expect(document.body.querySelector(".bottom-0")).not.toBeNull();
  });

  it("renders a centered dialog on desktop (>= 768px)", () => {
    setInnerWidth(1024);
    renderSheet(
      <ResponsiveSheet defaultOpen title="Masaüstü Başlık" description="Masaüstü açıklama">
        <p data-testid="sheet-content">Masaüstü içerik</p>
      </ResponsiveSheet>
    );

    expect(screen.getByText("Masaüstü Başlık")).toBeInTheDocument();
    expect(screen.getByText("Masaüstü açıklama")).toBeInTheDocument();
    expect(screen.getByTestId("sheet-content")).toBeInTheDocument();

    // Centered dialog (max-w-md, translate-x-[-50%]) on desktop
    expect(document.body.querySelector(".max-w-md")).not.toBeNull();
  });

  it("renders accessible title, description, and close button", () => {
    setInnerWidth(1024);
    renderSheet(
      <ResponsiveSheet defaultOpen title="Erişilebilir Başlık" description="Erişilebilir açıklama">
        <p>İçerik</p>
      </ResponsiveSheet>
    );

    expect(screen.getByText("Erişilebilir Başlık")).toBeInTheDocument();
    expect(screen.getByText("Erişilebilir açıklama")).toBeInTheDocument();
    // Built-in X close button with accessible "Close" label
    expect(screen.getByRole("button", { name: /Close/i })).toBeInTheDocument();
  });

  it("opens and closes via trigger and close button (aria-expanded)", () => {
    setInnerWidth(1024);

    function Harness() {
      const [open, setOpen] = React.useState(false);
      return (
        <ResponsiveSheet
          open={open}
          onOpenChange={setOpen}
          title="Kontrollü"
          description="Açıklama"
          trigger={<button data-testid="open-trigger">Aç/Kapa</button>}
        >
          <p data-testid="sheet-content">İçerik</p>
        </ResponsiveSheet>
      );
    }

    renderSheet(<Harness />);

    const trigger = screen.getByTestId("open-trigger");
    // Starts closed
    expect(trigger).toHaveAttribute("aria-expanded", "false");

    // Open via trigger
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Kontrollü")).toBeInTheDocument();

    // Close via X button
    fireEvent.click(screen.getByRole("button", { name: /Close/i }));
    expect(trigger).toHaveAttribute("aria-expanded", "false");
  });
});
