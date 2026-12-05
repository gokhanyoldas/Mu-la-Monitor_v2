import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  buildDailyDigestHtml,
  extractStructuredAlerts,
  isMicroEarthquake,
  isUnverifiedTrafficNoise,
  softenBureaucraticTone,
  resolveActiveMuglaProtocol,
  VERIFIED_ACTIVE_MUGLA_GOVERNOR,
  DIGEST_COMMUNITY_FOOTER,
} from "../../api/_lib/telegramDigestFormatter.mjs";
import { buildNewsletterEmailContent } from "../../api/_lib/newsletterMailer.mjs";
import { buildSocialSharePack } from "../../scripts/run-autonomous-agent.mjs";

const NOW = new Date("2026-12-01T06:00:00Z"); // tazelik eşiği: 2026-11-29T06:00:00Z
const RECENT = "2026-12-01T05:00:00Z";

function readPublic(name: string): string {
  return readFileSync(path.resolve(process.cwd(), "public", name), "utf8");
}

describe("Yüksek güven bülteni — mikro-deprem (M < 3.0) elenir", () => {
  it("isMicroEarthquake M 2.4'ü yakalar, M 4.1'i yakalamaz", () => {
    expect(isMicroEarthquake({ title: "Muğla'da 2.4 büyüklüğünde deprem kaydedildi" })).toBe(true);
    expect(isMicroEarthquake({ title: "M 2.9 sarsıntı", type: "deprem" })).toBe(true);
    expect(isMicroEarthquake({ title: "Bodrum açıklarında 4.1 büyüklüğünde deprem" })).toBe(false);
    expect(isMicroEarthquake({ title: "Marmaris'te yol kapanması" })).toBe(false);
  });

  it("M < 3.0 deprem Telegram bültenine girmez, M 4.1 girer", () => {
    const html = buildDailyDigestHtml({
      dateHeader: "1 Aralık 2026 Salı",
      now: NOW,
      aiSummaries: [],
      monitorData: [],
      protocolMembers: [],
      alerts: [
        {
          title: "Fethiye'de 2.4 büyüklüğünde deprem kaydedildi",
          source: "AFAD",
          severity: "low",
          district: "Fethiye",
          created_at: RECENT,
        },
        {
          title: "Bodrum açıklarında 4.1 büyüklüğünde deprem kaydedildi",
          source: "AFAD",
          severity: "high",
          district: "Bodrum",
          created_at: RECENT,
        },
      ],
    });

    expect(html).not.toMatch(/2\.4 büyüklüğünde deprem/i);
    expect(html).toContain("4.1 büyüklüğünde deprem");
  });
});

describe("Yüksek güven bülteni — statik bütçe satırı elenir", () => {
  it("yalnızca statik bütçe metriği varsa ekonomi satırı bültene girmez", () => {
    const html = buildDailyDigestHtml({
      dateHeader: "1 Aralık 2026 Salı",
      now: NOW,
      aiSummaries: [],
      alerts: [],
      protocolMembers: [],
      monitorData: [
        {
          category: "ekonomi",
          district_name: "Menteşe",
          created_at: RECENT,
          content: JSON.stringify({
            tabKey: "ekonomi",
            summary: "Toplam yerel yönetim bütçesi 44.8 Milyar ₺ (2026).",
            metrics: { combinedTotalBillionTry: 44.8, budgetYear: 2026 },
          }),
        },
      ],
    });

    expect(html).not.toContain("Yerel yönetim bütçesi 44.8 Milyar ₺ (2026)");
    expect(html).not.toContain("44.8 Milyar ₺ (2026)");
  });

  it("bu turda doğrulanan yeni bir ekonomi gelişmesi varsa onu gösterir", () => {
    const html = buildDailyDigestHtml({
      dateHeader: "1 Aralık 2026 Salı",
      now: NOW,
      aiSummaries: [],
      alerts: [],
      protocolMembers: [],
      monitorData: [
        {
          category: "ekonomi",
          district_name: "Menteşe",
          created_at: RECENT,
          content: JSON.stringify({
            tabKey: "ekonomi",
            metrics: {
              combinedTotalBillionTry: 44.8,
              budgetYear: 2026,
              economyUpdates: {
                items: [{ title: "MUSKİ yeni isale hattı ihalesi sonuçlandı", amountLabel: "2.1 Milyar ₺" }],
              },
            },
          }),
        },
      ],
    });

    expect(html).toContain("MUSKİ yeni isale hattı ihalesi sonuçlandı");
    expect(html).not.toContain("Yerel yönetim bütçesi 44.8 Milyar ₺ (2026)");
  });
});

describe("Yüksek güven bülteni — güncel Vali Seddar Yavuz", () => {
  it("VERIFIED_ACTIVE_MUGLA_GOVERNOR Seddar Yavuz'dur", () => {
    expect(VERIFIED_ACTIVE_MUGLA_GOVERNOR.isim).toBe("Seddar Yavuz");
  });

  it("resolveActiveMuglaProtocol güncel valiyi doğrular, eski Akbıyık'ı eler", () => {
    const resolved = resolveActiveMuglaProtocol([
      { isim: "Seddar YAVUZ", unvan: "Muğla Valisi", is_active: true, updated_at: "2026-11-30T08:00:00Z" },
      { isim: "Dr. İdris Akbıyık", unvan: "Muğla Valisi", is_active: true, updated_at: "2026-11-29T06:00:00Z" },
    ]);
    expect(resolved.governor?.isim).toBe("Seddar YAVUZ");
    expect(resolved.activeMembers.some((m) => /akb[iı]y[iı]k/i.test(String(m.isim)))).toBe(false);
  });

  it("Türkçe yazılmış eski vali adı protokol bildiriminde sızmaz", () => {
    const html = buildDailyDigestHtml({
      dateHeader: "1 Aralık 2026 Salı",
      now: NOW,
      alerts: [],
      monitorData: [],
      protocolMembers: [],
      aiSummaries: [],
    });

    // Eski/yanlış vali kaydı sızmaz
    expect(html).not.toMatch(/İdris/i);
    expect(html).not.toMatch(/Akbıyık/i);
  });

  it("Senior protokol değişikliği Bugün Sokağa Çıkmadan'da vatanca-dostu olarak görünür", () => {
    const protocolChanges = [
      { unvan: "Muğla Valisi", isim: "Seddar Yavuz", change_type: "atama", updated_at: "2026-12-01T05:00:00Z" },
    ];
    const html = buildDailyDigestHtml({
      dateHeader: "1 Aralık 2026 Salı",
      now: NOW,
      alerts: [],
      monitorData: [],
      protocolMembers: [
        { isim: "Seddar Yavuz", unvan: "Muğla Valisi", status: "active", updated_at: "2026-12-01T05:00:00Z" },
      ],
      protocolChanges,
      aiSummaries: [],
    });

    expect(html).toContain("Bugün Sokağa Çıkmadan");
    expect(html).toContain("Seddar Yavuz");
    expect(html).toContain("Muğla Valisi");
    expect(html).not.toMatch(/İdris/i);
    expect(html).not.toMatch(/Akbıyık/i);
    // "Protocol change:" kalıbı kullanılmamalı
    expect(html).not.toMatch(/Protocol change:/i);
    expect(html).not.toMatch(/protokol değişikliği/i);
  });
});

describe("Yüksek güven bülteni — tek kaynak trafik tutarlılığı", () => {
  it("aynı ilçe için çelişkili yoğunluklar tekilleştirilir (tek Marmaris satırı)", () => {
    const alerts = [
      { type: "traffic", title: "Marmaris trafik yoğunluğu %92", district: "Marmaris", severity: "high", created_at: RECENT },
      { type: "traffic", title: "Marmaris trafik yoğunluğu %44", district: "Marmaris", severity: "low", created_at: RECENT },
    ];
    const items = extractStructuredAlerts(alerts, 4);
    const marmarisTraffic = items.filter((i) => /marmaris/i.test(i.district) && i.headline.includes("%92"));
    expect(marmarisTraffic).toHaveLength(1);
    expect(marmarisTraffic[0].headline).toContain("%92");
    expect(marmarisTraffic[0].headline).not.toContain("%44");

    const html = buildDailyDigestHtml({ dateHeader: "1 Aralık 2026 Salı", now: NOW, aiSummaries: [], alerts, monitorData: [], protocolMembers: [] });
    expect(html).toContain("%92");
    expect(html).not.toContain("%44");
  });

  it("kış %100 yoğunluk yalan alarmı elenir; gerçek kaza varsa gösterilir", () => {
    expect(
      isUnverifiedTrafficNoise("Marmaris'te trafik yoğunluğu %100", "")
    ).toBe(true);
    expect(
      isUnverifiedTrafficNoise("Marmaris'te trafik kazası nedeniyle yol kapandı, yoğunluk %100", "")
    ).toBe(false);

    const html = buildDailyDigestHtml({
      dateHeader: "1 Aralık 2026 Salı",
      now: NOW,
      aiSummaries: [],
      monitorData: [],
      protocolMembers: [],
      alerts: [
        { type: "traffic", title: "Menteşe'de trafik yoğunluğu %100", district: "Menteşe", severity: "high", created_at: RECENT },
      ],
    });
    expect(html).not.toMatch(/yoğunluk %100/i);
  });

  it("teyitli (corroborated) %100 trafik uyarısı korunur; teyitsiz %100 elenir", () => {
    const corroborated = [
      {
        type: "traffic",
        title: "Marmaris'te trafik yoğunluğu %100",
        district: "Marmaris",
        severity: "high",
        created_at: RECENT,
        metadata: {
          verified: true,
          verified_sources: [
            { source: "Yerel Basın", text: "Marmaris'te yoğunluk arttı", url: "https://example.com/1" },
          ],
        },
      },
    ];
    const kept = extractStructuredAlerts(corroborated, 4);
    expect(kept).toHaveLength(1);
    expect(kept[0].headline).toContain("%100");

    const unverified = [
      { type: "traffic", title: "Marmaris'te trafik yoğunluğu %100", district: "Marmaris", severity: "high", created_at: RECENT },
    ];
    expect(extractStructuredAlerts(unverified, 4)).toHaveLength(0);
  });

  it("trafik-dışı %100 anomalisi (ekonomi/enerji) bastırılmaz", () => {
    expect(isUnverifiedTrafficNoise("Ekonomi %100 değişiklik", "")).toBe(false);
    expect(isUnverifiedTrafficNoise("Enerji üretimi %100 arttı", "")).toBe(false);

    const items = extractStructuredAlerts(
      [
        {
          type: "economy",
          title: "Ekonomi %100 değişiklik: Muğla ihracatı iki katına çıktı",
          district: "Menteşe",
          severity: "medium",
          created_at: RECENT,
        },
      ],
      4
    );
    expect(items).toHaveLength(1);
    expect(items[0].headline).toContain("%100");
  });
});

describe("Yüksek güven bülteni — sıcak topluluk satırı ve sade Türkçe", () => {
  it("Telegram ve e-posta bülteninde topluluk/paylaşım daveti bulunur", () => {
    const html = buildDailyDigestHtml({ dateHeader: "1 Aralık 2026 Salı", now: NOW, aiSummaries: [], alerts: [], monitorData: [], protocolMembers: [] });
    const { text } = buildNewsletterEmailContent({ dateHeader: "1 Aralık 2026 Salı", now: NOW, alerts: [], aiSummaries: [], monitorData: [], protocolMembers: [] });
    const plain = DIGEST_COMMUNITY_FOOTER.replace(/<[^>]+>/g, "");
    expect(html).toContain(plain);
    expect(text).toContain(plain);
  });

  it("e-posta bülteninde ortak topluluk alt bilgisi HTML (kaçışlanmış) ve düz metinde bulunur", () => {
    const { html, text } = buildNewsletterEmailContent({
      dateHeader: "1 Aralık 2026 Salı",
      now: NOW,
      alerts: [],
      aiSummaries: [],
      monitorData: [],
      protocolMembers: [],
    });
    const plain = DIGEST_COMMUNITY_FOOTER.replace(/<[^>]+>/g, "");
    // HTML ve düz metin, aynı ortak alt bilgiyi içerir (metin zaten düz olduğundan
    // HTML'deki kaçışlanmış hâli de aynı dizgiyi taşır).
    expect(html).toContain(plain);
    expect(text).toContain(plain);
  });

  it("softenBureaucraticTone kuru -mıştır/-miştir eklerini aktif Türkçeye çevirir", () => {
    expect(softenBureaucraticTone("yol kapatılmıştır ve vatandaşa bildirilmiştir")).toBe(
      "yol kapatıldı ve vatandaşa bildirildi"
    );
    expect(softenBureaucraticTone("çalışma uygulanmaktadır")).toBe("çalışma uygulanıyor");
  });
});

describe("Sosyal paylaşım paketi — X <= 280 karakter", () => {
  it("buildSocialSharePack X gönderisini 280 karakterde tutar ve hashtag içerir", () => {
    const longBrief =
      "Muğla ve ilçelerinde bugün doğrulanmış gelişmeler: Marmaris'te fırtına nedeniyle feribot seferleri iptal edildi, Bodrum'da isale hattı patlaması sonrası mahallelerde su kesintisi yaşanıyor, Fethiye çevre yolunda bakım çalışması trafiği tek şeride düşürdü, Dalaman Havalimanı'nda yolcu sayısı arttı, Menteşe'de yeni yatırım programı açıklandı ve tüm ilçelerde baraj dolulukları güncellendi.";
    const pack = buildSocialSharePack({ dailyBrief: longBrief, dateKey: "2026-12-01", siteUrl: "https://muglamonitor.vercel.app", now: NOW });
    expect(pack.xPost.length).toBeLessThanOrEqual(280);
    expect(pack.xPost).toContain("#Muğla");
    expect(pack.instagramCaption.length).toBeGreaterThan(pack.xPost.length);
    expect(pack.instagramCaption).toContain(DIGEST_COMMUNITY_FOOTER);
  });
});

describe("AI-SEO / GEO dosyaları — varlık ve geçerlilik", () => {
  it("public/llms.txt mevcut ve Muğla Monitör + 13 ilçe bilgisini içerir", () => {
    const llms = readPublic("llms.txt");
    expect(llms).toContain("Muğla Monitör");
    expect(llms.toLowerCase()).toContain("13 ilçe");
    expect(llms).toContain("Bodrum");
    expect(llms).toContain("Atıf Kuralları");
  });

  it("public/robots.txt sitemap bildirimi ve AI crawler izinleri içerir", () => {
    const robots = readPublic("robots.txt");
    expect(robots).toContain("Sitemap: https://muglamonitor.vercel.app/sitemap.xml");
    expect(robots).toContain("GPTBot");
    expect(robots).toContain("ClaudeBot");
  });

  it("public/sitemap.xml geçerli urlset ve ilçe rotaları içerir", () => {
    const sitemap = readPublic("sitemap.xml");
    expect(sitemap).toContain("<urlset");
    expect(sitemap).toContain("https://muglamonitor.vercel.app/");
    expect(sitemap).toContain("/ilce/bodrum");
    expect(sitemap).toContain("/ilce/marmaris");
    // Basit iyi biçimlilik: açılış ve kapanış etiketi eşleşir
    expect(sitemap.trim().endsWith("</urlset>")).toBe(true);
  });
});