// src/test/verification-hub-evidence-cards.test.tsx
// Kanıt Kartları görünümünün: tam başlık, tarih/ilçe rozeti, kaynak sayısı,
// yalnızca http/https linkleri (rel="noopener noreferrer"), açık kişi/makam
// eşleşmesi ya da "Doğrudan kişi/makam eşleşmesi yok", dürüst boş durum ve
// 390px mobilde yatay taşma yokluklarını doğrular.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import React from "react";
import { render, screen, within, cleanup } from "@testing-library/react";

vi.mock("@/hooks/useTranslation", () => ({
  useTranslation: () => ({
    lang: "tr",
    t: (key: string) => key,
    translate: (text: unknown) => String(text ?? ""),
  }),
  I18nProvider: ({ children }: { children: React.ReactNode }) => children,
}));

import { InvestigationEvidenceCards } from "@/components/investigation/InvestigationEvidenceCards";
import { formatRelativeTime } from "@/lib/time-utils";
import type {
  LiveAlertRecord,
  LiveDiagramEvent,
} from "@/services/liveDiagramBuilder";
import type {
  MonitorProtocolMemberRecord,
  MonitorSocialItem,
} from "@/store/useMonitorStore";

const NOW = "2026-12-20T10:00:00Z";

const member = (overrides: Partial<MonitorProtocolMemberRecord> = {}): MonitorProtocolMemberRecord => ({
  id: "pm-1",
  isim: "Seddar Yavuz",
  unvan: "Muğla Valisi",
  kategori: "Mülki İdare",
  telefon: "",
  faks: "",
  district: "Menteşe",
  updatedAt: NOW,
  ...overrides,
});

const post = (overrides: Partial<MonitorSocialItem>): MonitorSocialItem => ({
  id: "p",
  platform: "news",
  content: "",
  sentiment: "neutral",
  publishedAt: NOW,
  ...overrides,
});

const alert = (overrides: Partial<LiveAlertRecord>): LiveAlertRecord => ({
  id: "a",
  type: "bildirim",
  severity: "info",
  title: "",
  body: "",
  source: "Muğla Monitör",
  created_at: NOW,
  ...overrides,
});

const renderCards = (params: {
  posts?: MonitorSocialItem[];
  alerts?: LiveAlertRecord[];
  protocolMembers?: MonitorProtocolMemberRecord[];
  diagramEvents?: LiveDiagramEvent[];
}) =>
  render(
    <InvestigationEvidenceCards
      posts={params.posts ?? []}
      alerts={params.alerts ?? []}
      protocolMembers={params.protocolMembers ?? []}
      diagramEvents={params.diagramEvents ?? []}
    />
  );

describe("InvestigationEvidenceCards — içerik ve güvenli linkler", () => {
  beforeEach(() => {
    cleanup();
  });

  afterEach(() => {
    cleanup();
  });

  it("tam başlık, tarih/ilçe rozeti ve kaynak sayısını gösterir", () => {
    const content = "Bodrum'da su kesintisi yaşandı ve müdahale edildi";
    renderCards({
      posts: [
        post({
          id: "p1",
          content,
          districtName: "Bodrum",
          author: "Bodrum Gazetesi",
          url: "https://example.com/bodrum-su",
          publishedAt: "2026-12-20T09:00:00Z",
        }),
      ],
    });

    const card = screen.getByTestId("evidence-card-post-p1");
    expect(within(card).getByTestId("evidence-title-post-p1").textContent).toBe(content);

    // İlçe rozeti ve tarih rozeti.
    expect(within(card).getByText("Bodrum")).toBeTruthy();
    const expectedDate = formatRelativeTime(new Date("2026-12-20T09:00:00Z"), "tr");
    expect(within(card).getByText(expectedDate)).toBeTruthy();

    // Kaynak sayısı: 1 kaynak + 1 doğrulanmış link = 2 kaynak.
    expect(within(card).getByText("2 kaynak")).toBeTruthy();
  });

  it("yalnızca http/https linkleri tıklanabilir ve rel/target güvenliğe sahiptir", () => {
    renderCards({
      posts: [
        post({
          id: "safe",
          content: "Menteşe'de yol tamamlandı",
          url: "https://example.com/yol",
          publishedAt: NOW,
        }),
        post({
          id: "unsafe",
          content: "Tehlikeli link kaydı",
          url: "javascript:alert(1)",
          publishedAt: NOW,
        }),
      ],
    });

    const safeLink = screen.getByTestId("evidence-link-post-safe");
    expect(safeLink).toHaveAttribute("href", "https://example.com/yol");
    expect(safeLink).toHaveAttribute("target", "_blank");
    expect(safeLink).toHaveAttribute("rel", "noopener noreferrer");

    // javascript: URL link olarak render edilmez.
    expect(screen.queryByTestId("evidence-link-post-unsafe")).toBeNull();
    expect(document.querySelector('a[href^="javascript:"]')).toBeNull();

    // Güvenli olmayan kayıtta kaynak sayısı yalnızca 1'dir.
    expect(screen.getByTestId("evidence-card-post-unsafe")).toBeTruthy();
    expect(within(screen.getByTestId("evidence-card-post-unsafe")).getByText("1 kaynak")).toBeTruthy();
  });

  it("açık kişi/makam eşleşmesini gösterir; yoksa dürüst no-match mesajı verir", () => {
    renderCards({
      posts: [post({ id: "p2", content: "Trafik yoğunluğu", districtName: "Menteşe", publishedAt: NOW })],
      alerts: [
        alert({
          id: "a1",
          title: "Muğla Valisi açıklama",
          body: "Seddar Yavuz, Muğla Valisi olarak konuştu.",
          source: "Yerel Basın",
        }),
      ],
      protocolMembers: [member()],
    });

    // Eşleşmeyen kayıt: açık doğrulama yok.
    const noMatchCard = screen.getByTestId("evidence-card-post-p2");
    expect(within(noMatchCard).getByTestId("evidence-no-match-post-p2")).toBeTruthy();
    expect(within(noMatchCard).getByText("Doğrudan kişi/makam eşleşmesi yok")).toBeTruthy();

    // Açık eşleşme: makam adı/unvanı görünür.
    const matchCard = screen.getByTestId("evidence-card-alert-a1");
    const matchContainer = within(matchCard).getByTestId("evidence-match-alert-a1");
    expect(matchContainer).toBeTruthy();
    expect(matchContainer.textContent).toContain("Seddar Yavuz");
    expect(matchContainer.textContent).toContain("Muğla Valisi");
  });

  it("veri yoksa uydurma kart yerine dürüst boş durum gösterir", () => {
    renderCards({ posts: [], alerts: [], protocolMembers: [], diagramEvents: [] });

    expect(screen.getByTestId("evidence-empty")).toBeTruthy();
    expect(screen.queryByText(/Kanıt Kartları/i)).toBeNull();
    expect(screen.queryByText(/Seddar Yavuz/)).toBeNull();
  });
});

describe("InvestigationEvidenceCards — 390px mobilde yatay taşma yok", () => {
  beforeEach(() => {
    window.innerWidth = 390;
  });

  afterEach(() => {
    window.innerWidth = 1024;
    cleanup();
  });

  it("çok sayıda kart tek sütunda sıralanır ve sayfa genişliği 390px'i aşmaz", () => {
    const posts: MonitorSocialItem[] = Array.from({ length: 12 }, (_, i) =>
      post({
        id: `p${i}`,
        content: `İlçe kaydı ${i}: Muğla ile ilişkili bir doğrulanmış paylaşım metni`,
        districtName: i % 2 === 0 ? "Bodrum" : "Marmaris",
        publishedAt: NOW,
      })
    );

    renderCards({ posts, protocolMembers: [member()] });

    expect(screen.getAllByTestId(/^evidence-card-post-/).length).toBe(12);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
  });
});