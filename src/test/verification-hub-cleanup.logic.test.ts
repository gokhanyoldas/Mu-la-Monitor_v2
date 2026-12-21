// src/test/verification-hub-cleanup.logic.test.ts
// Saf birim testleri: topology URL fallback, Muğla allowlist + iç gürültü/
// yabancı deprem filtresi, açık kişi/makam eşleştirmesi ve yalnızca açık
// eşleşmeyle bağlantı kurma. React/DOM gerektirmez.

import { describe, it, expect } from "vitest";
import { parseTabFromParams } from "@/hooks/useMonitorUrlState";
import { filterVerificationRecords } from "@/lib/verificationFilters";
import {
  hasExplicitPersonOrRoleMatch,
  findExplicitPersonOrRoleMatch,
} from "@/lib/verificationMatching";
import { buildLiveDiagramGraph, runLiveCrossCheck } from "@/services/liveDiagramBuilder";
import type { LiveAlertRecord } from "@/services/liveDiagramBuilder";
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

describe("parseTabFromParams — topology/legacy URL fallback", () => {
  it("eski view=network ve view=topology varsayılan Haber Doğrulama'ya düşer", () => {
    expect(parseTabFromParams(new URLSearchParams("tab=diyagram&view=network")).hubView).toBe(
      "verification"
    );
    expect(parseTabFromParams(new URLSearchParams("tab=diyagram&view=topology")).hubView).toBe(
      "verification"
    );
  });

  it("eski tab=ag_grafigi Diyagram + verification'a eşlenir", () => {
    const parsed = parseTabFromParams(new URLSearchParams("tab=ag_grafigi"));
    expect(parsed.tab).toBe("diyagram");
    expect(parsed.hubView).toBe("verification");
  });

  it("geçerli modlar (civic/studio) korunur", () => {
    expect(parseTabFromParams(new URLSearchParams("tab=diyagram&view=civic")).hubView).toBe(
      "civic_live"
    );
    expect(parseTabFromParams(new URLSearchParams("tab=diyagram&view=studio")).hubView).toBe(
      "studio"
    );
    expect(parseTabFromParams(new URLSearchParams("tab=diyagram")).hubView).toBe("verification");
  });
});

describe("filterVerificationRecords — sıkı Muğla allowlist + iç gürültü/yabancı deprem", () => {
  it("Spike Scanner telemetrisi, ham JSON snapshot ve yabancı depremi eleyir; Muğla kayıtlarını korur", () => {
    const result = filterVerificationRecords({
      posts: [
        post({ id: "keep-post", content: "Bodrum'da su kesintisi yaşandı" }), // Muğla ilçesi
        post({ id: "foreign-quake", content: "Alaska'da 4.2 büyüklüğünde deprem" }), // yabancı deprem
        post({
          id: "json-snapshot",
          content: '{"tabKey":"ulasim","metrics":{"baseline":1},"generatedAt":"2026-12-20T00:00:00Z"}',
        }), // ham JSON anlık görüntü
        post({ id: "istanbul", content: "İstanbul'da trafik yoğunluğu" }), // Muğla dışı
      ],
      alerts: [
        alert({ id: "keep-alert", title: "Marmaris'te yol kapanması", body: "Karayolları temizliği yapılıyor." }),
        alert({
          id: "spike",
          title: "Ani yoğunluk sıçraması",
          body: "Son 1 saatte 88 gönderi (baseline ~0.3/sa, ×4.0 artış)",
          source: "Spike Scanner",
        }),
      ],
      protocolMembers: [member()],
    });

    expect(result.posts.map((p) => p.id)).toEqual(["keep-post"]);
    expect(result.alerts.map((a) => a.id)).toEqual(["keep-alert"]);
    expect(result.protocolMembers).toHaveLength(1);
    expect(result.dropped.posts).toBe(3);
    expect(result.dropped.alerts).toBe(1);
    expect(result.dropped.protocolMembers).toBe(0);
  });

  it("ham JSON biçiminde ayrıştırılmayan snapshot anahtarlarını da eleyebilir", () => {
    const result = filterVerificationRecords({
      posts: [
        post({
          id: "raw-json",
          content: 'tabKey: "ulasim", metrics: {"baseline": 3}, generatedAt: "2026-12-20"',
        }),
        post({ id: "mugla", content: "Menteşe'de altyapı tamamlandı" }),
      ],
    });

    expect(result.posts.map((p) => p.id)).toEqual(["mugla"]);
    expect(result.dropped.posts).toBe(1);
  });

  it("boş/girdisiz girdileri güvenle ele alır", () => {
    const result = filterVerificationRecords({});
    expect(result.posts).toEqual([]);
    expect(result.alerts).toEqual([]);
    expect(result.protocolMembers).toEqual([]);
    expect(result.diagramEvents).toEqual([]);
    expect(result.dropped).toEqual({
      posts: 0,
      alerts: 0,
      protocolMembers: 0,
      diagramEvents: 0,
    });
  });
});

describe("hasExplicitPersonOrRoleMatch — ilçe etiketi tek başına yeterli DEĞİL", () => {
  const vali = member();

  it("kişi adı açıkça geçiyorsa eşleşir (iyelik eki dahil)", () => {
    expect(hasExplicitPersonOrRoleMatch("Seddar Yavuz açıklama yaptı", vali)).toBe(true);
    expect(hasExplicitPersonOrRoleMatch("Seddar Yavuz'un açıklaması", vali)).toBe(true);
  });

  it("tam unvan açıkça geçiyorsa eşleşir (iyelik/hâl ekleri dahil)", () => {
    expect(hasExplicitPersonOrRoleMatch("Muğla Valisi açıkladı", vali)).toBe(true);
    expect(hasExplicitPersonOrRoleMatch("Muğla Valisi'nin açıklaması", vali)).toBe(true);
  });

  it("yalnızca ilçe adı geçiyorsa eşleşmez", () => {
    expect(hasExplicitPersonOrRoleMatch("Bodrum'da trafik yoğunluğu", vali)).toBe(false);
    expect(hasExplicitPersonOrRoleMatch("Marmaris'te fırtına", vali)).toBe(false);
  });

  it("unvan'ı içeren metin ama farklı bir kişi adı yeterli midir? — unvan eşleşmesi yeterlidir", () => {
    // Unvan açıkça geçiyorsa eşleşir (ad zaten metinde olmasa da).
    expect(
      hasExplicitPersonOrRoleMatch("Muğla Valisi güvenlik toplantısı yaptı", vali)
    ).toBe(true);
  });

  it("findExplicitPersonOrRoleMatch eşleşen ifadeyi döner", () => {
    expect(findExplicitPersonOrRoleMatch("Seddar Yavuz konuştu", vali)).toBe("Seddar Yavuz");
    expect(findExplicitPersonOrRoleMatch("Bodrum'un kaymakamı açıkladı", {
      isim: "Nurullah Kaya",
      unvan: "Bodrum Kaymakamı",
    })).toBe("Bodrum Kaymakamı");
    expect(findExplicitPersonOrRoleMatch("Bodrum'da trafik", vali)).toBeNull();
  });
});

describe("buildLiveDiagramGraph — yalnızca açık eşleşmeyle bağlantı kurar", () => {
  const vali = member();

  it("ilçe eşleşmesi tek başına bağlantı üretmez; ad/unvan eşleşmesi üretir", () => {
    const dataset = buildLiveDiagramGraph({
      posts: [
        post({
          id: "post-a",
          content: "Bodrum'da trafik yoğunluğu",
          districtName: "Bodrum",
        }), // yalnızca ilçe
        post({
          id: "post-b",
          content: "Seddar Yavuz, Muğla Valisi olarak açıklama yaptı",
          districtName: "Menteşe",
        }), // açık ad + unvan
      ],
      alerts: [
        alert({
          id: "alert-c",
          title: "Muğla Valisi Seddar Yavuz konuştu",
          body: "Açıklama yapıldı.",
        }), // açık unvan + ad
      ],
      protocolMembers: [vali],
    });

    // post-a yalnızca ilçe içerdiği için bağlı DEĞİL.
    expect(dataset.links.some((l) => l.source === "post-post-a")).toBe(false);
    // post-b ve alert-c açık eşleşmeyle proto-pm-1'e bağlanır.
    expect(
      dataset.links.some((l) => l.source === "post-post-b" && l.target === "proto-pm-1")
    ).toBe(true);
    expect(
      dataset.links.some((l) => l.source === "alert-alert-c" && l.target === "proto-pm-1")
    ).toBe(true);
    expect(dataset.links).toHaveLength(2);
    expect(dataset.dropped).toEqual({
      posts: 0,
      alerts: 0,
      protocolMembers: 0,
      diagramEvents: 0,
    });
  });

  it("yabancı/dahili kayıtlar düğüm ve bağlantı üretmez", () => {
    const dataset = buildLiveDiagramGraph({
      posts: [
        post({ id: "ok", content: "Bodrum'da yol kesintisi" }),
        post({ id: "bad", content: "Alaska'da 4.2 deprem" }),
        post({
          id: "spike",
          content: "Ani yoğunluk sıçraması: baseline ~0.3/sa, ×4.0 artış",
        }),
      ],
      alerts: [],
      protocolMembers: [vali],
      diagramEvents: [
        { id: "ev-ok", tab: "ulasim", district: "Bodrum", title: "Bodrum'da bakım çalışması", sourceName: "KGM", publishedAt: NOW },
        { id: "ev-bad", tab: "ulasim", district: "Alaska", title: "Alaska depremi", sourceName: "USGS", publishedAt: NOW },
      ],
    });

    const ids = dataset.nodes.map((n) => n.id);
    expect(ids).toContain("post-ok");
    expect(ids).toContain("post-ev-ev-ok");
    expect(ids).not.toContain("post-bad");
    expect(ids).not.toContain("post-spike");
    expect(ids).not.toContain("ev-ev-bad");
    expect(dataset.diagramEvents.map((e) => e.id)).toEqual(["ev-ok"]);
  });
});

describe("runLiveCrossCheck — resmî makam yalnızca açık eşleşmede", () => {
  const vali = member();

  it("ilçe sorgusunda yalnızca ilçe içeren kayıtlar eşleşir; makam listesi boş kalır", () => {
    const dataset = buildLiveDiagramGraph({
      posts: [
        post({ id: "post-a", content: "Bodrum'da trafik yoğunluğu", districtName: "Bodrum" }),
        post({
          id: "post-b",
          content: "Seddar Yavuz, Muğla Valisi olarak açıklama yaptı",
          districtName: "Menteşe",
        }),
      ],
      alerts: [],
      protocolMembers: [vali],
    });

    const result = runLiveCrossCheck("Bodrum", dataset);
    expect(result.matchedPosts.some((p) => p.id === "post-a")).toBe(true);
    // "Bodrum" tek başına ad/unvan içermediği için makam eşleşmez.
    expect(result.matchedProtocol).toHaveLength(0);
  });

  it("kişi adı sorgusunda açık makam eşleşmesi döner", () => {
    const dataset = buildLiveDiagramGraph({
      posts: [
        post({
          id: "post-b",
          content: "Seddar Yavuz, Muğla Valisi olarak açıklama yaptı",
          districtName: "Menteşe",
        }),
      ],
      alerts: [],
      protocolMembers: [vali],
    });

    const result = runLiveCrossCheck("Seddar Yavuz", dataset);
    expect(result.matchedPosts.some((p) => p.id === "post-b")).toBe(true);
    expect(result.matchedProtocol.some((m) => m.id === "pm-1")).toBe(true);
  });
});

describe("LiveDiagramDataset — filtrelenmiş veri ve dropped raporu", () => {
  it("filtre sonucu dropped sayaçlarını ve temiz array'leri döner", () => {
    const dataset = buildLiveDiagramGraph({
      posts: [post({ id: "ok", content: "Datça'da deprem" }), post({ id: "bad", content: "Ankara'da kalın" })],
      alerts: [],
      protocolMembers: [],
      diagramEvents: [],
    });

    expect(dataset.posts.map((p) => p.id)).toEqual(["ok"]);
    expect(dataset.alerts).toEqual([]);
    expect(dataset.protocolMembers).toEqual([]);
    expect(dataset.diagramEvents).toEqual([]);
    expect(dataset.dropped.posts).toBe(1);
    expect(typeof dataset.fetchedAt).toBe("string");
  });
});