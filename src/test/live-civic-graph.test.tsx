// src/test/live-civic-graph.test.tsx
// Layer 3 — Canlı İlişki Ağı bileşeni testleri.
// Gerçek şekildeki civic_entities / civic_entity_relations kayıtlarıyla;
// sahte veri üretmez, Supabase client'ı enjekte edilir.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import React from "react";
import { render, screen, fireEvent, waitFor, cleanup, within } from "@testing-library/react";
import { supabase } from "@/integrations/supabase/client";
import { AuthProvider } from "@/hooks/useAuth";
import { LiveCivicGraph } from "@/components/investigation/LiveCivicGraph";
import {
  isSafeHttpUrl,
  formatCivicDate,
} from "@/lib/civicGraphApi";
import type { CivicGraphQueryClient } from "@/lib/civicGraphApi";

// Mock Supabase auth (yöntem/kanıt testleri enjekte edilen client'ı kullanır).
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getSession: vi.fn().mockResolvedValue({ data: { session: null } }),
      onAuthStateChange: vi.fn(() => ({
        data: { subscription: { unsubscribe: vi.fn() } },
      })),
      signOut: vi.fn().mockResolvedValue({ error: null }),
    },
    from: vi.fn(),
    functions: { invoke: vi.fn() },
  },
  isSupabaseClientConfigured: false,
}));

type Row = Record<string, unknown>;

interface FakeClientOptions {
  entities: Row[];
  relations: Row[];
  failFirstFetch?: boolean;
}

function createFakeClient({ entities, relations, failFirstFetch = false }: FakeClientOptions) {
  let fail = failFirstFetch;
  const updates: Array<{ id: string; status: string }> = [];

  const client = {
    from(table: string) {
      if (table === "civic_entities") {
        return {
          select: () => ({
            order: () => ({
              limit: async () =>
                fail
                  ? { data: null, error: new Error("boom") }
                  : { data: entities, error: null },
            }),
          }),
          update: (values: { status: string }) => ({
            eq: async (_column: string, id: string) => {
              updates.push({ id, status: values.status });
              return { error: null };
            },
          }),
        };
      }
      return {
        select: () => ({
          order: () => ({
            limit: async () =>
              fail ? { data: null, error: new Error("boom") } : { data: relations, error: null },
          }),
        }),
      };
    },
  } as unknown as CivicGraphQueryClient;

  return {
    client,
    updates,
    setFail: (value: boolean) => {
      fail = value;
    },
  };
}

const entities: Row[] = [
  {
    id: "e1",
    canonical_name: "Ahmet ARAS",
    slug: "ahmet-aras",
    entity_type: "person",
    title_role: "Belediye Başkanlığı Üyesi",
    source_origin: "protocol_sync",
    status: "core",
    distinct_source_count: 3,
    first_seen_at: "2026-01-01T00:00:00Z",
    last_seen_at: "2026-12-01T00:00:00Z",
    metadata: {},
  },
  {
    id: "e2",
    canonical_name: "Muğla Valiliği",
    slug: "mugla-valiligi",
    entity_type: "institution",
    title_role: "İl yönetimi",
    source_origin: "protocol_sync",
    status: "tracked",
    distinct_source_count: 4,
    first_seen_at: "2026-01-01T00:00:00Z",
    last_seen_at: "2026-12-01T00:00:00Z",
    metadata: {},
  },
  {
    id: "e3",
    canonical_name: "Emek Personel Ltd. Şti",
    slug: "emek-personel",
    entity_type: "company",
    title_role: "Yüklenici",
    source_origin: "discovered",
    status: "pending_review",
    distinct_source_count: 2,
    first_seen_at: "2026-11-20T00:00:00Z",
    last_seen_at: "2026-12-03T00:00:00Z",
    metadata: {},
  },
];

const relations: Row[] = [
  {
    id: "r1",
    source_entity_id: "e1",
    target_entity_id: "e2",
    relation_type: "appointment",
    tone: "Bilgi",
    topic: "Kurul üyeliği",
    evidence_title: "Atama kararı",
    evidence_url: "https://example.com/atama",
    evidence_source: "Resmî Protokol",
    observed_at: "2026-12-01T10:00:00Z",
  },
  {
    id: "r2",
    source_entity_id: "e2",
    target_entity_id: "e3",
    relation_type: "lawsuit",
    tone: "Eleştiri / Şikâyet",
    topic: "İhale itirazı",
    evidence_title: "İhale fosh bildirimi",
    evidence_url: "https://example.com/ihale",
    evidence_source: "Gazete",
    observed_at: "2026-12-02T09:00:00Z",
  },
  {
    id: "r3",
    source_entity_id: "e1",
    target_entity_id: "e3",
    relation_type: "collaboration",
    tone: "Olumlu",
    topic: "Proje iş birliği",
    evidence_title: "İş birliği anlaşması",
    evidence_url: "https://example.com/is-birligi",
    evidence_source: "Haber",
    observed_at: "2026-12-03T09:00:00Z",
  },
];

interface RenderOptions {
  role?: "admin" | "analyst" | null;
  canMutate?: boolean;
  initialMode?: "network" | "queue";
  entities?: Row[];
  relations?: Row[];
  failFirstFetch?: boolean;
}

function renderGraph(options: RenderOptions = {}) {
  const {
    role = null,
    canMutate,
    initialMode,
    entities: entityRows = entities,
    relations: relationRows = relations,
    failFirstFetch = false,
  } = options;

  const { client, updates, setFail } = createFakeClient({
    entities: entityRows,
    relations: relationRows,
    failFirstFetch,
  });

  if (role) {
    (supabase.auth.getSession as any).mockResolvedValue({
      data: {
        session: {
          user: { id: "test-user", app_metadata: { role } },
          access_token: "mock-token",
        },
      },
    });
  } else {
    (supabase.auth.getSession as any).mockResolvedValue({ data: { session: null } });
  }

  const tree = (
    <LiveCivicGraph
      client={client}
      canMutate={canMutate}
      initialMode={initialMode}
    />
  );

  const utils = role
    ? render(
        <AuthProvider>
          {tree}
        </AuthProvider>
      )
    : render(tree);

  return { ...utils, updates, setFail };
}

describe("LiveCivicGraph — canlı ilişki ağı", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (supabase.auth.getSession as any).mockResolvedValue({ data: { session: null } });
  });

  afterEach(() => {
    cleanup();
  });

  it("admin: pending_review grafikte gizlidir, düğüm/ilişki detayı kanıtla görünür ve kuyruktan onaylanan aktör ağa geçer", async () => {
    const { updates } = renderGraph({ role: "admin" });

    await waitFor(() => expect(screen.getByTestId("civic-node-e1")).toBeInTheDocument());
    expect(screen.getByTestId("civic-node-e2")).toBeInTheDocument();
    // Onay bekleyen (pending_review) aktör ana grafikte yayınlanmaz.
    expect(screen.queryByTestId("civic-node-e3")).not.toBeInTheDocument();
    expect(screen.getByText(/kesikli çizgi Olumlu/i)).toBeInTheDocument();
    expect(screen.queryByText(/bokalı/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/civic_entities/i)).not.toBeInTheDocument();

    // Düğüm detayı: unvan, bağlı aktörler, kanıt sayıları ve medya istatistik bağlantısı.
    fireEvent.click(screen.getByTestId("civic-node-e1"));
    const nodeDetail = await screen.findByTestId("civic-node-detail");
    expect(nodeDetail).toHaveTextContent("Belediye Başkanlığı Üyesi");
    expect(nodeDetail).toHaveTextContent("Bağlı aktörler (1)");
    expect(nodeDetail).toHaveTextContent("Muğla Valiliği");
    expect(nodeDetail).not.toHaveTextContent("Emek Personel Ltd. Şti");
    expect(within(nodeDetail).getByRole("link", { name: /Medya İstatistiklerinde Gör/i })).toHaveAttribute(
      "href",
      "/social-intel#protokol-istatistik"
    );

    // İlişki detayı: kanıt başlığı/kaynağı/tarih/ton + güvenli link.
    fireEvent.click(screen.getByTestId("civic-edge-r1"));
    const edgeDetail = await screen.findByTestId("civic-edge-detail");
    expect(edgeDetail).toHaveTextContent("Atama kararı");
    expect(edgeDetail).toHaveTextContent("Resmî Protokol");
    expect(edgeDetail).toHaveTextContent("Bilgi");
    expect(edgeDetail).toHaveTextContent("Atama");
    expect(edgeDetail).toHaveTextContent(formatCivicDate(relations[0].observed_at));
    const evidenceLink = screen.getByRole("link", { name: /https:\/\/example\.com\/atama/ });
    expect(evidenceLink).toHaveAttribute("href", "https://example.com/atama");
    expect(evidenceLink).toHaveAttribute("target", "_blank");

    // Admin kuyruğu: onay bekleyen aktör, kaynak sayısı ve takip önerisi.
    fireEvent.click(screen.getByTestId("civic-mode-queue"));
    const queueItem = await screen.findByTestId("civic-queue-e3");
    expect(queueItem).toHaveTextContent("2 kaynak");
    expect(queueItem).toHaveTextContent("≥ 2 kaynak — takip önerisi");

    fireEvent.click(screen.getByRole("button", { name: "Takip Et" }));
    await waitFor(() =>
      expect(updates).toEqual([{ id: "e3", status: "tracked" }])
    );
    await waitFor(() =>
      expect(screen.queryByTestId("civic-queue-e3")).not.toBeInTheDocument()
    );
    expect(screen.getByTestId("civic-action-message")).toHaveTextContent("artık izleniyor");

    // Onaylanan aktör artık İlişki Ağı görünümünde yer alır.
    fireEvent.click(screen.getByTestId("civic-mode-network"));
    await waitFor(() => expect(screen.getByTestId("civic-node-e3")).toBeInTheDocument());
  });

  it("izole (0 ilişkili) aktörler varsayılan olarak gizlidir, butonla açılıp kapanır", async () => {
    const isolatedEntity: Row = {
      ...entities[1],
      id: "e-isolated",
      canonical_name: "Datça Kaymakamlığı",
      slug: "datca-kaymakamligi",
      status: "tracked",
    };

    renderGraph({
      canMutate: false,
      entities: [entities[0], entities[1], isolatedEntity],
      relations: [relations[0]],
    });

    await waitFor(() => expect(screen.getByTestId("civic-node-e1")).toBeInTheDocument());
    expect(screen.queryByTestId("civic-node-e-isolated")).not.toBeInTheDocument();

    const toggle = screen.getByTestId("civic-toggle-isolated");
    expect(toggle).toHaveTextContent("İzole aktörleri göster (1)");
    fireEvent.click(toggle);
    expect(screen.getByTestId("civic-node-e-isolated")).toBeInTheDocument();
  });

  it("admin: Yoksay ignored durumunu yazar ve kuyruktan kaldırır", async () => {
    const reviewedEntity: Row = {
      ...entities[2],
      id: "e4",
      canonical_name: "Datça Yat Limanı",
      slug: "datica-yat-limani",
      distinct_source_count: 1,
    };
    const reviewedRelation: Row = {
      ...relations[2],
      id: "r4",
      source_entity_id: "e1",
      target_entity_id: "e4",
      relation_type: "mention",
      tone: "Bilgi",
      evidence_title: "Anma kaydı",
      evidence_url: "https://example.com/anma",
    };

    const { updates } = renderGraph({
      role: "admin",
      entities: [...entities, reviewedEntity],
      relations: [...relations, reviewedRelation],
    });

    await waitFor(() => expect(screen.getByTestId("civic-node-e1")).toBeInTheDocument());
    fireEvent.click(screen.getByTestId("civic-mode-queue"));
    const queueItem = await screen.findByTestId("civic-queue-e4");
    expect(queueItem).toHaveTextContent("1 kaynak");
    expect(queueItem).not.toHaveTextContent("takip önerisi");

    fireEvent.click(within(queueItem).getByRole("button", { name: "Yoksay" }));
    await waitFor(() =>
      expect(updates).toContainEqual({ id: "e4", status: "ignored" })
    );
    await waitFor(() =>
      expect(screen.queryByTestId("civic-queue-e4")).not.toBeInTheDocument()
    );
    expect(screen.getByTestId("civic-action-message")).toHaveTextContent("yoksayıldı");
  });

  it("analyst: salt-okunur — kuyruk sekmesi ve mutasyon butonları yok", async () => {
    renderGraph({ role: "analyst" });

    await waitFor(() => expect(screen.getByTestId("civic-node-e1")).toBeInTheDocument());
    expect(screen.queryByTestId("civic-mode-queue")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Takip Et" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Yoksay" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("civic-edge-r1"));
    expect(await screen.findByTestId("civic-edge-detail")).toHaveTextContent("Atama kararı");
  });

  it("filtreler: ilişki türü, ton ve arama uygulanır; temizle geri yükler", async () => {
    const trackedEntities: Row[] = entities.map((e) =>
      e.id === "e3" ? { ...e, status: "tracked" } : e
    );
    renderGraph({ canMutate: false, entities: trackedEntities });

    await waitFor(() => expect(screen.getByTestId("civic-node-e1")).toBeInTheDocument());

    fireEvent.change(screen.getByLabelText("İlişki türü"), { target: { value: "lawsuit" } });
    expect(screen.getByTestId("civic-edge-r2")).toBeInTheDocument();
    expect(screen.queryByTestId("civic-edge-r1")).not.toBeInTheDocument();
    expect(screen.queryByTestId("civic-edge-r3")).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Ton"), {
      target: { value: "Eleştiri / Şikâyet" },
    });
    expect(screen.getByTestId("civic-edge-r2")).toBeInTheDocument();
    expect(screen.queryByTestId("civic-edge-r1")).not.toBeInTheDocument();
    expect(screen.queryByTestId("civic-edge-r3")).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Ara"), { target: { value: "Ahmet" } });
    expect(screen.getByTestId("civic-node-e1")).toBeInTheDocument();
    expect(screen.queryByTestId("civic-node-e2")).not.toBeInTheDocument();
    expect(screen.queryByTestId("civic-node-e3")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Filtreleri temizle" }));
    expect(screen.getByTestId("civic-edge-r1")).toBeInTheDocument();
    expect(screen.getByTestId("civic-edge-r2")).toBeInTheDocument();
    expect(screen.getByTestId("civic-edge-r3")).toBeInTheDocument();
    expect(screen.getByTestId("civic-node-e2")).toBeInTheDocument();
  });

  it("javascript: kanıt URL'i tıklanabilir anchor olarak render edilmez", async () => {
    const unsafeRelations: Row[] = [
      {
        ...relations[0],
        evidence_url: "javascript:alert(1)",
      },
    ];

    renderGraph({ canMutate: false, relations: unsafeRelations });

    await waitFor(() => expect(screen.getByTestId("civic-edge-r1")).toBeInTheDocument());
    fireEvent.click(screen.getByTestId("civic-edge-r1"));

    const detail = await screen.findByTestId("civic-edge-detail");
    expect(detail).toHaveTextContent("Güvenli bağlantı yok: javascript:alert(1)");
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("veri yoksa dürüst boş durum mesajını gösterir (sahte veri yok)", async () => {
    renderGraph({ canMutate: false, entities: [], relations: [] });

    await waitFor(() => expect(screen.getByTestId("civic-empty")).toBeInTheDocument());
    expect(screen.getByTestId("civic-empty")).toHaveTextContent(
      "Henüz kanıtlı ilişki verisi oluşmadı — otonom ajan çalıştığında bu ağ otomatik dolacaktır."
    );
    expect(screen.queryByTestId("civic-node-e1")).not.toBeInTheDocument();
  });

  it("hata durumunda tekrar dene ile yenilenir", async () => {
    const { setFail } = renderGraph({
      canMutate: false,
      failFirstFetch: true,
    });

    const error = await screen.findByTestId("civic-error");
    expect(error).toHaveTextContent("boom");

    setFail(false);
    fireEvent.click(screen.getByRole("button", { name: "Tekrar dene" }));

    await waitFor(() => expect(screen.getByTestId("civic-node-e1")).toBeInTheDocument());
    expect(screen.queryByTestId("civic-error")).not.toBeInTheDocument();
  });

  it("isSafeHttpUrl yalnızca http/https kabul eder", () => {
    expect(isSafeHttpUrl("https://example.com/a")).toBe(true);
    expect(isSafeHttpUrl("http://example.com/a")).toBe(true);
    expect(isSafeHttpUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeHttpUrl("data:text/html,<script>alert(1)</script>")).toBe(false);
    expect(isSafeHttpUrl("mailto:a@example.com")).toBe(false);
    expect(isSafeHttpUrl("")).toBe(false);
    expect(isSafeHttpUrl(null)).toBe(false);
    expect(isSafeHttpUrl("  https://example.com/a  ")).toBe(true);
  });
});