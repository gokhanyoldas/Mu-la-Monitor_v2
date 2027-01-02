import { describe, expect, it } from "vitest";
import {
  buildCarouselCaption,
  buildCarouselCards,
  buildContentStudioSources,
  buildDigest,
  buildXFlood,
  buildMuglaHashtags,
  buildStudioSummary,
  TWEET_LIMIT,
} from "@/lib/contentStudio";
import { isMuğlaRelevant } from "@/lib/muglaRelevance";

const FOREIGN_ALERT = {
  id: "alert-foreign-1",
  type: "earthquake",
  severity: "high",
  title: "Japan and Indonesia earthquake M6.2 offshore",
  body: "Tsunami advisory updated for the Philippines and Japan coast.",
  source: "USGS",
  created_at: "2026-12-20T08:00:00Z",
};

const FOREIGN_SOCIAL = {
  id: "social-foreign-1",
  platform: "twitter",
  content: "Indonesia tsunami warning updated for Jakarta.",
  author: "foreign-news",
  published_at: "2026-12-20T07:00:00Z",
  verification_status: "corroborated",
  verification_score: 0.95,
};

const MUGLA_ALERT = {
  id: "alert-mugla-1",
  type: "earthquake",
  severity: "medium",
  title: "Bodrum'da 4.2 büyüklüğünde deprem görüldü",
  body: "AFAD bilgi verdi; hasar bildirimi alınmadı.",
  source: "AFAD",
  created_at: "2026-12-20T09:00:00Z",
};

const MUGLA_SOCIAL_VERIFIED = {
  id: "social-mugla-1",
  platform: "twitter",
  content: "Fethiye sahilinde yoğunluk yüksek. Deniz sıcaklığı 21 derece.",
  author: "mugla-local",
  published_at: "2026-12-20T06:00:00Z",
  verification_status: "corroborated",
  verification_score: 0.9,
};

const MUGLA_SOCIAL_UNVERIFIED = {
  id: "social-mugla-2",
  platform: "twitter",
  content: "Muğla'da yeni bir kafe açıldı.",
  author: "anon",
  published_at: "2026-12-20T05:00:00Z",
  verification_status: "unverified",
  verification_score: 0,
};

const METRIC_PENDING = {
  id: "metric-pending-1",
  metric_id: "genel-nufus",
  proposed_value: "1.100.000",
  unit: "kişi",
  period: "TÜİK ADNKS 2025",
  source_name: "TÜİK",
  status: "pending",
  detected_at: "2026-12-20T04:00:00Z",
};

const METRIC_AUTO_APPROVED = {
  id: "metric-auto-1",
  metric_id: "genel-nufus",
  proposed_value: "1.066.736",
  unit: "kişi",
  period: "TÜİK ADNKS 2024",
  source_name: "TÜİK ADNKS",
  evidence_excerpt: "Muğla nüfus sayımı verisi",
  status: "auto_approved",
  detected_at: "2026-12-20T03:00:00Z",
};

const METRIC_APPROVED = {
  id: "metric-approved-1",
  metric_id: "genel-turist-yil",
  proposed_value: "4.200.000",
  unit: "kişi",
  period: "Kültür-Turizm 2025/Ç2",
  source_name: "Kültür ve Turizm Bakanlığı",
  status: "approved",
  detected_at: "2026-12-20T02:00:00Z",
};

describe("contentStudio: Muğla allowlist ve kaynak süzme", () => {
  it("Yabancı deprem/haber metinleri kaynak havuzuna girmez", () => {
    const sources = buildContentStudioSources({
      alerts: [FOREIGN_ALERT],
      socialPosts: [FOREIGN_SOCIAL],
    });

    expect(sources).toHaveLength(0);
    expect(sources.some((source) => /Japan|Indonesia|Philippines/.test(`${source.title} ${source.summary}`))).toBe(false);
  });

  it("Doğrulanmış Muğla alert/social ve aktif metrikleri içerir; unverified/pending/elenir", () => {
    const sources = buildContentStudioSources({
      alerts: [MUGLA_ALERT],
      socialPosts: [MUGLA_SOCIAL_VERIFIED, MUGLA_SOCIAL_UNVERIFIED],
      metricProposals: [METRIC_AUTO_APPROVED, METRIC_PENDING, METRIC_APPROVED],
    });

    expect(sources.map((source) => source.kind)).toEqual(["alert", "social", "metric", "metric"]);
    expect(sources.some((source) => source.id === "social-social-mugla-2")).toBe(false);
    expect(sources.some((source) => source.id === "metric-metric-pending-1")).toBe(false);
    expect(sources.every((source) => isMuğlaRelevant(`${source.title} ${source.summary} ${source.source}`))).toBe(true);
    expect(sources.some((source) => /Japan|Indonesia/.test(`${source.title} ${source.summary}`))).toBe(false);

    const auto = sources.find((source) => source.id === "metric-metric-auto-1");
    expect(auto?.verification).toBe("auto_approved");
    const approved = sources.find((source) => source.id === "metric-metric-approved-1");
    expect(approved?.verification).toBe("approved");
  });

  it("Hiç kaynak yoksa üretim boş düzeltmelerini verir (uydurma yok)", () => {
    const sources = buildContentStudioSources({ alerts: [FOREIGN_ALERT] });
    expect(sources).toHaveLength(0);
    expect(buildStudioSummary(sources, "calm")).toBe("");
    expect(buildXFlood(sources, "Başlık", "calm")).toEqual([]);
    expect(buildCarouselCards(sources, "Başlık", "calm")).toEqual([]);
    expect(buildDigest(sources, "Başlık", "calm")).toBe("");
    expect(buildCarouselCaption(sources, "Başlık", "calm")).toBe("");
  });

  it("Kaynak URL'li güvenilir Muğla yerel basın haberlerini kabul eder; URL'siz veya M<3.0 mikro-depremleri eler", () => {
    const sources = buildContentStudioSources({
      socialPosts: [
        {
          id: "press-1",
          platform: "news",
          content: "Menteşe'de yeni kültür merkezi açıldı - Muğla Gazetesi Menteşe'de yeni kültür merkezi açıldı Muğla Gazetesi",
          author: "Muğla Gazetesi",
          url: "https://muglagazetesi.com.tr/haber/1",
          published_at: "2027-01-02T10:00:00Z",
          verification_status: "unverified",
        },
        {
          id: "press-no-url",
          platform: "news",
          content: "Datça'da güneşli hava bekleniyor.",
          author: "Muğla Gazetesi",
          url: null,
          published_at: "2027-01-02T09:50:00Z",
          verification_status: "unverified",
        },
        {
          id: "press-micro-quake",
          platform: "news",
          content: "Ortaca açıklarında M1.2 büyüklüğünde deprem kaydedildi.",
          author: "EMSC",
          url: "https://emsc.eu/123",
          published_at: "2027-01-02T09:40:00Z",
          verification_status: "unverified",
        },
      ],
    });

    expect(sources).toHaveLength(1);
    expect(sources[0].id).toBe("social-press-1");
    expect(sources[0].kind).toBe("social");
    expect(sources[0].url).toBe("https://muglagazetesi.com.tr/haber/1");
  });
});

describe("contentStudio: X flood 280 karakter limiti", () => {
  it("3-4 tweet üretir ve her biri kesin <= 280 karakterdedir", () => {
    const sources = buildContentStudioSources({
      alerts: [MUGLA_ALERT],
      socialPosts: [MUGLA_SOCIAL_VERIFIED],
      metricProposals: [METRIC_AUTO_APPROVED],
    });
    expect(sources.length).toBeGreaterThanOrEqual(3);

    const cards = buildXFlood(
      sources,
      "Bodrum'da deprem sonrası sabah özeti",
      "urgent"
    );

    expect(cards.length).toBeGreaterThanOrEqual(3);
    expect(cards.length).toBeLessThanOrEqual(4);
    for (const card of cards) {
      expect(card.chars).toBe(card.text.length);
      expect(card.chars).toBeLessThanOrEqual(TWEET_LIMIT);
      expect(card.text.length).toBeLessThanOrEqual(280);
      expect(card.text).not.toMatch(/Japan|Indonesia/);
    }
    expect(cards[0].text).toContain("ACİL UYARI");
  });

  it("Çok uzun kaynak metinleri bile 280 sınırında kalır", () => {
    const longBody = `${MUGLA_ALERT.body} ${"kaynak detay ".repeat(800)}`;
    const sources = buildContentStudioSources({
      alerts: [{ ...MUGLA_ALERT, body: longBody }],
    });
    const cards = buildXFlood(sources, "X".repeat(500), "calm");
    expect(cards.length).toBeGreaterThanOrEqual(3);
    for (const card of cards) {
      expect(card.text.length).toBeLessThanOrEqual(280);
      expect(card.chars).toBe(card.text.length);
    }
  });
});

describe("contentStudio: karusel ve bülten üretimi", () => {
  it("1 kaynakta 3, 3 kaynakta 5 kart üretir; 0 kaynakta boş dizi", () => {
    const one = buildContentStudioSources({ alerts: [MUGLA_ALERT] });
    expect(buildCarouselCards(one, "Başlık", "calm")).toHaveLength(3);

    const three = buildContentStudioSources({
      alerts: [MUGLA_ALERT],
      socialPosts: [MUGLA_SOCIAL_VERIFIED],
      metricProposals: [METRIC_AUTO_APPROVED],
    });
    const cards = buildCarouselCards(three, "Başlık", "calm");
    expect(cards).toHaveLength(5);
    expect(cards[0].id).toBe("carousel-cover");
    expect(cards[cards.length - 1]?.id).toBe("carousel-sources");
    expect(cards.every((card) => card.title.length > 0 && card.body.length > 0)).toBe(true);
  });

  it("Açıklama yerel Muğla hashtag'leri içerir", () => {
    const sources = buildContentStudioSources({
      alerts: [MUGLA_ALERT],
      socialPosts: [MUGLA_SOCIAL_VERIFIED],
      metricProposals: [METRIC_AUTO_APPROVED],
    });
    const caption = buildCarouselCaption(sources, "Başlık", "calm");
    expect(caption).toContain("#Muğla");
    expect(caption).toContain("#MuğlaMonitör");
    expect(caption).not.toMatch(/Japan|Indonesia/);

    const tags = buildMuglaHashtags(20);
    expect(tags).toHaveLength(14);
    expect(tags.every((tag) => tag.startsWith("#"))).toBe(true);
  });

  it("Bülten ve özet yalnızca seçili kaynaklardan üretilir", () => {
    const sources = buildContentStudioSources({
      alerts: [MUGLA_ALERT],
      socialPosts: [MUGLA_SOCIAL_VERIFIED],
      metricProposals: [METRIC_AUTO_APPROVED],
    });
    const summary = buildStudioSummary(sources, "urgent");
    expect(summary.length).toBeGreaterThan(0);
    expect(summary.length).toBeLessThanOrEqual(280);
    expect(summary).toContain("ACİL");

    const digest = buildDigest(sources, "Sabah özeti", "calm");
    expect(digest).toContain("MUĞLA MONİTÖR");
    expect(digest).toContain(MUGLA_ALERT.title);
    expect(digest).not.toMatch(/Japan|Indonesia/);
  });
});