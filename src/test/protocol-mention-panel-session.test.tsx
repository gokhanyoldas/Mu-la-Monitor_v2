import { describe, it, expect, beforeEach, vi } from "vitest";
import React from "react";
import { render, waitFor } from "@testing-library/react";
import { ProtocolMentionPanel, mentionsMember } from "@/components/social/ProtocolMentionPanel";

// vi.mock factories are hoisted to the top of the file, so mutable mock state must
// be declared with vi.hoisted() (evaluated before vi.mock) rather than let/const.
const hoisted = vi.hoisted(() => ({
  sessionOverride: null as { access_token: string | null } | null,
  isAuthenticated: false,
  upsertCalls: [] as Array<{ table: string; rows: any }>,
  invokeCalls: [] as string[],
  protocolRows: [
    { isim: "Seddar YAVUZ", unvan: "VALİ", kategori: "" },
    { isim: "Acar ÜNLÜ", unvan: "Marmaris Belediye Başkanı", kategori: "VALİ YARDIMCILARI" },
  ] as Array<{ isim: string; unvan: string; kategori: string }>,
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ isAuthenticated: hoisted.isAuthenticated }),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getSession: vi.fn(async () => ({ data: { session: hoisted.sessionOverride }, error: null })),
    },
    functions: {
      invoke: vi.fn(async (name: string) => {
        hoisted.invokeCalls.push(name);
        return { data: null, error: null };
      }),
    },
    from: vi.fn((table: string) => ({
      select: vi.fn(() => ({
        order: vi.fn(async () => ({
          data: table === "protocol_members" ? hoisted.protocolRows : [],
          error: null,
        })),
      })),
      upsert: vi.fn(async (rows: any) => {
        hoisted.upsertCalls.push({ table, rows });
        return { error: null };
      }),
    })),
  },
}));

const analyses = [
  {
    platform: "NEWS",
    content: "Muğla Valisi Seddar Yavuz Menteşe'de incelemelerde bulundu.",
    sentiment: "neutral",
    sentiment_score: 0,
    source_author: "gazeteci",
    engagement_count: 10,
  },
];

describe("ProtocolMentionPanel", () => {
  beforeEach(() => {
    hoisted.upsertCalls.length = 0;
    hoisted.invokeCalls.length = 0;
    hoisted.sessionOverride = null;
    hoisted.isAuthenticated = false;
  });

  it("reads public protocol_members directly without invoking protocol-scrape and hides ?tab=protokol for guests", async () => {
    const { findByText, queryByRole } = render(<ProtocolMentionPanel analyses={analyses} />);
    expect(await findByText("Seddar YAVUZ")).toBeTruthy();
    expect(hoisted.invokeCalls).toHaveLength(0);
    expect(queryByRole("link", { name: /Üyenin Tamamı/i })).toBeNull();
  });

  it("shows ?tab=protokol link when authenticated", async () => {
    hoisted.isAuthenticated = true;
    const { findByRole } = render(<ProtocolMentionPanel analyses={analyses} />);
    const link = await findByRole("link", { name: /Üyenin Tamamı/i });
    expect(link.getAttribute("href")).toBe("/?tab=protokol");
  });

  it("sosyal anahtar kelime upsert'i oturum yoksa çağrılmaz", async () => {
    hoisted.sessionOverride = null;
    render(<ProtocolMentionPanel analyses={analyses} />);
    await waitFor(() => expect(hoisted.upsertCalls).toHaveLength(0));
    expect(hoisted.upsertCalls).toHaveLength(0);
  });

  it("sosyal anahtar kelime upsert'i oturum varsa çağrılır", async () => {
    hoisted.sessionOverride = { access_token: "test-access-token" };
    render(<ProtocolMentionPanel analyses={analyses} />);
    await waitFor(() => expect(hoisted.upsertCalls.length).toBeGreaterThan(0));
    const socialKeywordUpserts = hoisted.upsertCalls.filter((c) => c.table === "social_keywords");
    expect(socialKeywordUpserts.length).toBeGreaterThan(0);
    expect(Array.isArray(socialKeywordUpserts[0].rows)).toBe(true);
    expect(socialKeywordUpserts[0].rows.length).toBeGreaterThan(0);
  });

  it("mentionsMember rejects standalone district/adjective/given-name surnames while keeping full-name and title+surname matches", () => {
    // False positives previously observed on live /social-intel:
    expect(mentionsMember("Dalaman Havalimanı'nda yolcu yoğunluğu arttı.", "Zehra Berna DALAMAN")).toBe(false);
    expect(mentionsMember("Muğla'da büyük yatırım hamlesi başladı.", "Ahmet Bülent BÜYÜK")).toBe(false);
    expect(mentionsMember("Marmaris Belediye Başkanı Acar Ünlü açıklama yaptı.", "Murat ACAR")).toBe(false);
    expect(mentionsMember("Özkan Bozkurt basın toplantısı düzenledi.", "Çağlar ÖZKAN")).toBe(false);

    // Genuine mentions MUST still match:
    expect(mentionsMember("Marmaris Belediye Başkanı Acar Ünlü açıklama yaptı.", "Acar ÜNLÜ")).toBe(true);
    expect(mentionsMember("Muğla Valisi Seddar Yavuz Menteşe'de incelemelerde bulundu.", "Seddar YAVUZ")).toBe(true);
    expect(mentionsMember("Vali Yavuz yeni projeyi değerlendirdi.", "Seddar YAVUZ")).toBe(true);
    expect(mentionsMember("Başkan Ünlü yeni parkı açtı.", "Acar ÜNLÜ")).toBe(true);
  });
});
