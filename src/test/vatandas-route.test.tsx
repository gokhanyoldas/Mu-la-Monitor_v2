import { describe, it, expect, vi } from "vitest";
import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

// Mock Supabase client (imported transitively via App providers)
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getSession: vi.fn().mockResolvedValue({ data: { session: null } }),
      onAuthStateChange: vi.fn(() => ({
        data: { subscription: { unsubscribe: vi.fn() } },
      })),
      signOut: vi.fn().mockResolvedValue({ error: null }),
    },
    from: vi.fn(() => ({
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
    })),
    functions: {
      invoke: vi.fn().mockResolvedValue({ data: null, error: null }),
    },
  },
  isSupabaseClientConfigured: false,
}));

// Stub the lazy Index page (heavy rendering needs jsdom polyfills like ResizeObserver)
vi.mock("@/pages/Index", () => ({
  default: () => <div data-testid="public-index-stub">Public Citizen Dashboard</div>,
}));

import { PublicRoutes } from "@/App";

describe("/vatandas route (real PublicRoutes)", () => {
  it("renders the public dashboard at /vatandas, not the 404 page", async () => {
    render(
      <MemoryRouter initialEntries={["/vatandas"]}>
        <PublicRoutes />
      </MemoryRouter>
    );

    // The /vatandas route maps to the Index (public citizen dashboard)
    await waitFor(() => {
      expect(screen.getByTestId("public-index-stub")).toBeInTheDocument();
    });

    // The catch-all NotFound must NOT render
    expect(screen.queryByText(/Oops! Page not found/i)).not.toBeInTheDocument();
  });
});
