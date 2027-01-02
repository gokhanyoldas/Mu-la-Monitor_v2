import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { I18nProvider } from "@/hooks/useTranslation";
import { CivicSquarePanel } from "@/components/social/CivicSquarePanel";

const hoisted = vi.hoisted(() => ({
  isAuthenticated: false,
  user: null as { id: string } | null,
  posts: [
    {
      id: "post-1",
      parent_id: null,
      display_handle: "DatçalıKomşu",
      district: "Datça",
      category: "pazar_uretici",
      content: "Datça Cumartesi pazarında yeni hasat badem ve zeytinyağı tezgâhları açıldı.",
      confirmations_count: 4,
      replies_count: 1,
      created_at: "2027-01-02T09:00:00Z",
    },
  ],
  insertCalls: [] as Array<{ table: string; payload: Record<string, unknown> }>,
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ isAuthenticated: hoisted.isAuthenticated, user: hoisted.user }),
}));

vi.mock("@/store/useMonitorStore", () => ({
  useMonitorStore: (selector: (s: unknown) => unknown) =>
    selector({ activeDistrict: null }),
  selectActiveDistrict: (s: { activeDistrict: string | null }) => s.activeDistrict,
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: vi.fn((table: string) => {
      const chain: Record<string, unknown> = {
        select: vi.fn(() => chain),
        is: vi.fn(() => chain),
        eq: vi.fn(() => chain),
        order: vi.fn(() => chain),
        limit: vi.fn(() =>
          Promise.resolve({
            data: table === "civic_square_posts" ? hoisted.posts : [],
            error: null,
          })
        ),
        insert: vi.fn(async (payload: Record<string, unknown>) => {
          hoisted.insertCalls.push({ table, payload });
          return { error: null };
        }),
        delete: vi.fn(() => chain),
        then: (resolve: (v: { data: unknown[]; error: null }) => void) =>
          resolve({ data: table === "civic_square_posts" ? hoisted.posts : [], error: null }),
      };
      return chain;
    }),
  },
}));

describe("CivicSquarePanel — Şehir Meydanı UI", () => {
  beforeEach(() => {
    hoisted.isAuthenticated = false;
    hoisted.user = null;
    hoisted.insertCalls.length = 0;
  });

  it("shows read-only feed and guest banner for unauthenticated visitors", async () => {
    render(
      <I18nProvider>
        <CivicSquarePanel />
      </I18nProvider>
    );

    expect(await screen.findByText(/@DatçalıKomşu/i)).toBeTruthy();
    expect(screen.getByText(/Datça Cumartesi pazarında yeni hasat/i)).toBeTruthy();
    expect(screen.getByTestId("civic-square-guest-banner")).toBeTruthy();
    expect(screen.getByText(/Ben de gördüm \(4\)/i)).toBeTruthy();
  });

  it("blocks profanity in composer before calling Supabase for authenticated users", async () => {
    hoisted.isAuthenticated = true;
    hoisted.user = { id: "user-123" };

    render(
      <I18nProvider>
        <CivicSquarePanel />
      </I18nProvider>
    );

    await screen.findByText(/@DatçalıKomşu/i);
    fireEvent.change(screen.getByLabelText("Takma ad"), { target: { value: "Menteşeli" } });
    fireEvent.change(screen.getByLabelText("Şehir Meydanı paylaşımı"), {
      target: { value: "Bu kadar gerizekalı bir uygulama olamaz!" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Paylaş$/i }));

    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(hoisted.insertCalls).toHaveLength(0);
  });
});
