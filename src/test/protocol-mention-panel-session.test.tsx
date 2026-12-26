import { describe, it, expect, beforeEach, vi } from "vitest";
import React from "react";
import { render, waitFor } from "@testing-library/react";
import { ProtocolMentionPanel } from "@/components/social/ProtocolMentionPanel";

// vi.mock factories are hoisted, so mutable state must live in `var`-declared
// variables (not let/const) to avoid temporal-dead-zone errors.
var sessionOverride: { access_token: string | null } | null = null;
const upsertCalls: Array<{ table: string; rows: any }> = [];

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getSession: vi.fn(async () => ({ data: { session: sessionOverride }, error: null })),
    },
    functions: {
      invoke: vi.fn(async () => ({ data: null, error: null })),
    },
    from: vi.fn((table: string) => ({
      upsert: vi.fn(async (rows: any) => {
        upsertCalls.push({ table, rows });
        return { error: null };
      }),
    })),
  },
}));

const analyses = [
  {
    platform: "NEWS",
    content: "Vali Ahmet Yılmaz Muğla'yı ziyaret etti.",
    sentiment: "neutral",
    sentiment_score: 0,
    source_author: "gazeteci",
    engagement_count: 10,
  },
];

describe("ProtocolMentionPanel social_keywords upsert session guard", () => {
  beforeEach(() => {
    upsertCalls.length = 0;
    sessionOverride = null;
  });

  it("sosyal anahtar kelime upsert'i oturum yoksa çağrılmaz", async () => {
    sessionOverride = null;
    render(<ProtocolMentionPanel analyses={analyses} />);
    await waitFor(() => expect(upsertCalls).toHaveLength(0));
    expect(upsertCalls).toHaveLength(0);
  });

  it("sosyal anahtar kelime upsert'i oturum varsa çağrılır", async () => {
    sessionOverride = { access_token: "test-access-token" };
    render(<ProtocolMentionPanel analyses={analyses} />);
    await waitFor(() => expect(upsertCalls.length).toBeGreaterThan(0));
    const socialKeywordUpserts = upsertCalls.filter((c) => c.table === "social_keywords");
    expect(socialKeywordUpserts.length).toBeGreaterThan(0);
    expect(Array.isArray(socialKeywordUpserts[0].rows)).toBe(true);
    expect(socialKeywordUpserts[0].rows.length).toBeGreaterThan(0);
  });
});
