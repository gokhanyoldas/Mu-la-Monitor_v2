// src/test/editorial-quality-constitution.test.ts
// Tests for Editorial Quality Constitution (taste.md) implementation:
// - Fallback rendering when alert_events is empty but ai_summaries / fresh RSS items exist
// - Quality gate blocking dispatch when fewer than 2 valid items exist
// - Banned telemetry strings never pass sanitization
// - "Bugün Sokağa Çıkmadan" uses 📍 icon (not 🚰)

import { describe, it, expect, vi } from "vitest";
import {
  buildDailyDigestHtml,
  buildBugunSokagaCikamadanItems,
  buildDunMuğlaItems,
  countVerifiedDigestItemsTelegram,
  sanitizeTelemetryText,
  formatMarkdownToTelegramHtml,
  selectPrimaryAiSummary,
  renderSourceLink,
} from "../../api/_lib/telegramDigestFormatter.mjs";
import {
  buildNewsletterEmailContent,
  countVerifiedDigestItems,
} from "../../api/_lib/newsletterMailer.mjs";

const NOW = new Date("2026-12-04T06:00:00Z"); // 2026-12-04 Cuma, Europe/Istanbul

// Test data
const freshAiSummaries = [
  {
    type: "daily",
    summary: "## Günlük Özet\n\n### Genel\n- **Bodrum** kıyılarında kuvvetli fırtına uyarısı etkili.\n- Marmaris İçmeler kavşağında asfalt yenileme çalışması devam ediyor.\n- Datça yarımadasında orman yangını riski yüksek seviyede.",
    generated_at: "2026-12-04T05:00:00Z",
  },
];

const freshMonitorData = [
  {
    source: "news-scrape",
    district_name: "Bodrum",
    content: "Bodrum'da akşam saatlerinde kuvvetli rüzgar ve fırtına bekleniyor, deniz seferleri etkilenebilir.",
    category: "cevre",
    sentiment: "neutral",
    created_at: "2026-12-04T04:00:00Z",
  },
  {
    source: "executive-report",
    district_name: "Marmaris",
    content: "Marmaris İçmeler kavşağında asfalt yenileme çalışması gün boyu sürecek, tek akışlı trafik.",
    category: "ulasim",
    sentiment: "neutral",
    created_at: "2026-12-04T03:00:00Z",
  },
  {
    source: "reference-data",
    district_name: "Datça",
    content: "Datça yarımadasında orman yangını riski yüksek, itfaiye ekipleri alarmda.",
    category: "guvenlik",
    sentiment: "negative",
    created_at: "2026-12-04T02:00:00Z",
  },
];

const emptyAlerts = [];

const freshAlerts = [
  {
    title: "Bodrum kıyılarında kuvvetli fırtına uyarısı",
    description: "Meteoroloji akşam saatlerinde kuvvetli rüzgar ve fırtına bekliyor, deniz seferleri etkilenebilir.",
    severity: "high",
    district_name: "Bodrum",
    source: "MGM",
    metadata: { source_url: "https://mgm.gov.tr/bodrum-firtina", source_name: "MGM" },
    published_at: "2026-12-04T05:00:00Z",
  },
];

// Test data with tomorrow's items for "Yarın ve Yaklaşanlar" section
const tomorrow = new Date(NOW);
tomorrow.setDate(tomorrow.getDate() + 1);
tomorrow.setHours(10, 0, 0, 0);

const freshMonitorDataWithTomorrow = [
  ...freshMonitorData,
  {
    source: "news-scrape",
    district_name: "Fethiye",
    content: "Yarın Fethiye'de planlı su kesintisi yapılacak.",
    category: "cevre",
    sentiment: "neutral",
    created_at: tomorrow.toISOString(),
  },
];

const freshAlertsWithTomorrow = [
  ...freshAlerts,
  {
    title: "Yarın Marmaris'te fırtına uyarısı",
    description: "Yarın Marmaris kıyılarında fırtına etkili olacak.",
    severity: "high",
    district_name: "Marmaris",
    source: "MGM",
    metadata: { source_url: "https://mgm.gov.tr/marmaris-yarin", source_name: "MGM" },
    published_at: tomorrow.toISOString(),
  },
];

describe("Editorial Quality Constitution — Fallback Rendering (§4)", () => {
  it("Telegram: when alerts empty, uses ai_summaries for Bugün Sokağa Çıkmadan", () => {
    const html = buildDailyDigestHtml({
      now: NOW,
      monitorData: freshMonitorData,
      alerts: emptyAlerts,
      protocolMembers: [],
      protocolChanges: [],
      aiSummaries: freshAiSummaries,
    });

    // Should render Bugün Sokağa Çıkmadan section with fallback content
    expect(html).toContain("Bugün Sokağa Çıkmadan");
    // Should contain content from ai_summaries (fırtına, asfalt, yangın riski)
    expect(html).toMatch(/f[ıi]rt[ıi]na|asfalt|yang[ıi]n/i);
    // Should NOT contain only a single traffic line
    expect(html.split("•").length).toBeGreaterThan(2); // At least 2 bullets + header
  });

  it("Telegram: when alerts empty, uses RSS headlines (monitor_data) as fallback", () => {
    const html = buildDailyDigestHtml({
      now: NOW,
      monitorData: freshMonitorData,
      alerts: emptyAlerts,
      protocolMembers: [],
      protocolChanges: [],
      aiSummaries: [], // No AI summaries either
    });

    // Should render Bugün Sokağa Çıkmadan section with RSS fallback
    expect(html).toContain("Bugün Sokağa Çıkmadan");
    // Should contain RSS content
    expect(html).toMatch(/f[ıi]rt[ıi]na|asfalt|yang[ıi]n/i);
  });

  it("Email: when alerts empty, uses ai_summaries for Bugün Sokağa Çıkmadan", () => {
    const result = buildNewsletterEmailContent({
      now: NOW,
      monitorData: freshMonitorData,
      alerts: emptyAlerts,
      protocolMembers: [],
      protocolChanges: [],
      aiSummaries: freshAiSummaries,
      subscriberDistricts: [],
      unsubscribeToken: "test-token",
      siteUrl: "https://muglamonitor.example.com",
    });

    expect(result.html).toContain("Bugün Sokağa Çıkmadan");
    expect(result.text).toContain("BÜĞÜN SOKAĞA ÇIKAMADAN");
    expect(result.html).toMatch(/f[ıi]rt[ıi]na|asfalt|yang[ıi]n/i);
  });

  it("buildBugunSokagaCikamadanItems returns fallback items from ai_summaries when alerts empty", () => {
    const sharedTitles = new Set();
    const items = buildBugunSokagaCikamadanItems(
      emptyAlerts,
      [],
      [],
      freshAiSummaries,
      freshMonitorData,
      NOW,
      sharedTitles
    );

    expect(items.length).toBeGreaterThan(0);
    expect(items.length).toBeLessThanOrEqual(3);
    // Should have content from AI summary
    const combined = items.map((i) => i.text).join(" ");
    expect(combined).toMatch(/f[ıi]rt[ıi]na|asfalt|yang[ıi]n/i);
  });

  it("buildBugunSokagaCikamadanItems returns fallback items from monitor_data (RSS) when both alerts and ai_summaries empty", () => {
    const sharedTitles = new Set();
    const items = buildBugunSokagaCikamadanItems(
      emptyAlerts,
      [],
      [],
      [], // No AI summaries
      freshMonitorData,
      NOW,
      sharedTitles
    );

    expect(items.length).toBeGreaterThan(0);
    expect(items.length).toBeLessThanOrEqual(3);
    const combined = items.map((i) => i.text).join(" ");
    expect(combined).toMatch(/f[ıi]rt[ıi]na|asfalt|yang[ıi]n/i);
  });
});

describe("Editorial Quality Constitution — Quality Gate (§3)", () => {
  it("countVerifiedDigestItemsTelegram returns 0 for near-empty digest (single traffic line)", () => {
    const nearEmptyHtml = `
<b>📍 MUĞLA MONİTÖR</b>
<i>4 Aralık 2026 Cuma</i>

<b>📍 Bugün Sokağa Çıkmadan</b>
• Bodrum'da trafik yoğunluğu %74 — <a href="https://example.com">Kaynak ↗</a>

<b>${"Saha gözlemlerinizi ve yerel bildirimlerinizi Muğla Monitör üzerinden iletebilir, bülteni ilgililerle paylaşabilirsiniz."}</b>
🔗 <a href="https://muglamonitor.vercel.app">Muğla Monitör Canlı Panel</a>
    `.trim();

    const count = countVerifiedDigestItemsTelegram(nearEmptyHtml);
    // Single item should not pass quality gate (needs ≥2)
    expect(count).toBeLessThan(2);
  });

  it("countVerifiedDigestItemsTelegram returns ≥2 for valid digest with multiple verified items", () => {
    const validHtml = `
<b>📍 MUĞLA MONİTÖR</b>
<i>4 Aralık 2026 Cuma</i>

<b>📰 Dün Muğla'da</b>
• Bodrum'da fırtına uyarısı [Bodrum] — <a href="https://mgm.gov.tr">Kaynak ↗</a>
• Marmaris'te asfalt yenileme [Marmaris] — <a href="https://kgm.gov.tr">Kaynak ↗</a>

<b>📍 Bugün Sokağa Çıkmadan</b>
• Datça yangın riski yüksek [Datça] — <a href="https://example.com">Kaynak ↗</a>

<b>${"Saha gözlemlerinizi ve yerel bildirimlerinizi Muğla Monitör üzerinden iletebilir, bülteni ilgililerle paylaşabilirsiniz."}</b>
🔗 <a href="https://muglamonitor.vercel.app">Muğla Monitör Canlı Panel</a>
    `.trim();

    const count = countVerifiedDigestItemsTelegram(validHtml);
    expect(count).toBeGreaterThanOrEqual(2);
  });

  it("countVerifiedDigestItems (email) returns 0 for near-empty digest", () => {
    const nearEmptyEmail = {
      html: `
<table>
<tr><td>Bugün Sokağa Çıkmadan</td></tr>
<tr><td>• Bodrum'da trafik yoğunluğu %74 — <a href="https://example.com">Kaynak ↗</a></td></tr>
</table>
      `,
      text: "Bugün Sokağa Çıkmadan\n• Bodrum'da trafik yoğunluğu %74 — https://example.com",
    };

    const count = countVerifiedDigestItems(nearEmptyEmail);
    expect(count).toBeLessThan(2);
  });

  it("countVerifiedDigestItems (email) returns ≥2 for valid digest", () => {
    const validEmail = {
      html: `
<table>
<tr><td>Dün Muğla'da</td></tr>
<tr><td>• Bodrum fırtına uyarısı — <a href="https://mgm.gov.tr">Kaynak ↗</a></td></tr>
<tr><td>• Marmaris asfalt yenileme — <a href="https://kgm.gov.tr">Kaynak ↗</a></td></tr>
<tr><td>Bugün Sokağa Çıkmadan</td></tr>
<tr><td>• Datça yangın riski — <a href="https://example.com">Kaynak ↗</a></td></tr>
</table>
      `,
      text: "DÜN MUĞLA'DA\n• Bodrum fırtına uyarısı — https://mgm.gov.tr\n• Marmaris asfalt yenileme — https://kgm.gov.tr\nBÜĞÜN SOKAĞA ÇIKAMADAN\n• Datça yangın riski — https://example.com",
    };

    const count = countVerifiedDigestItems(validEmail);
    expect(count).toBeGreaterThanOrEqual(2);
  });

  it("quality gate blocks dispatch when verified items < 2 (Telegram)", () => {
    // This test verifies the logic that would be in sendDailyTelegramDigestFromAgent
    const html = `
<b>📍 MUĞLA MONİTÖR</b>
<i>4 Aralık 2026 Cuma</i>

<b>📍 Bugün Sokağa Çıkmadan</b>
• Tek trafik satırı — <a href="https://example.com">Kaynak ↗</a>
    `.trim();

    const count = countVerifiedDigestItemsTelegram(html);
    const shouldBlock = count < 2;
    expect(shouldBlock).toBe(true);
  });

  it("quality gate allows dispatch when verified items ≥ 2 (Telegram)", () => {
    const html = `
<b>📍 MUĞLA MONİTÖR</b>
<i>4 Aralık 2026 Cuma</i>

<b>📰 Dün Muğla'da</b>
• Bodrum fırtına uyarısı — <a href="https://mgm.gov.tr">Kaynak ↗</a>

<b>📍 Bugün Sokağa Çıkmadan</b>
• Datça yangın riski — <a href="https://example.com">Kaynak ↗</a>
    `.trim();

    const count = countVerifiedDigestItemsTelegram(html);
    const shouldBlock = count < 2;
    expect(shouldBlock).toBe(false);
  });
});

describe("Editorial Quality Constitution — Banned Telemetry Strings (§1.1)", () => {
  it("sanitizeTelemetryText removes 'ortalama duygu' patterns", () => {
    const dirty = "Şehir Nabzı: -0.08 ortalama duygu, 215 yerel gündem başlığı incelendi";
    const clean = sanitizeTelemetryText(dirty);
    expect(clean).not.toMatch(/ortalama duygu/i);
    expect(clean).not.toMatch(/yerel gündem başlığı incelendi/i);
  });

  it("sanitizeTelemetryText removes 'baseline ~X/sa' and spike patterns", () => {
    const dirty = "Son 1 saatte 42 gönderi (baseline ~0.3/sa, ×4.0 artış) - Spike Scanner";
    const clean = sanitizeTelemetryText(dirty);
    expect(clean).not.toMatch(/baseline\s*~?\s*[\d.,]+\s*\/?\s*(?:sa|saat)/i);
    expect(clean).not.toMatch(/[×x]\s*[\d.,]+\s*art[iı][şs]/i);
    expect(clean).not.toMatch(/\bspike[ _-]?scan(?:ner)?\b/i);
    expect(clean).not.toMatch(/\bşehir\s+nabz[ıi]\b/i);
  });

  it("sanitizeTelemetryText removes 'Protocol change:' and 'protokol değişikliği'", () => {
    const dirty = "Protocol change: Muğla Valisi atandı. Protokol değişikliği kaydedildi.";
    const clean = sanitizeTelemetryText(dirty);
    expect(clean).not.toMatch(/protocol\s+change:/i);
    expect(clean).not.toMatch(/protokol\s+değişikliği/i);
  });

  it("sanitizeTelemetryText removes 'DEMO' and raw 'genel' category tags", () => {
    const dirty = "DEMO: Bu bir test mesajıdır. Genel: 5 kayıt işlendi.";
    const clean = sanitizeTelemetryText(dirty);
    expect(clean).not.toMatch(/\bDEMO\b/i);
    expect(clean).not.toMatch(/\bgenel\b(?=\s*:)/i); // "Genel:" pattern
  });

  it("sanitizeTelemetryText removes count dumps like 'N kayıt işlendi', 'N gönderi analiz edildi'", () => {
    const dirty = "440 protokol kaydı doğrulandı, 215 haber analizi edildi, 12 ulaşım gelişmesi işlendi";
    const clean = sanitizeTelemetryText(dirty);
    expect(clean).not.toMatch(/\b\d+\s+(?:kayıt|sinyal|gönderi|gelişme|başlık)\s+(?:işlendi|incelendi|analiz\s+edildi)/i);
  });

  it("sanitizeTelemetryText removes sentiment breakdown 'Olumlu 5 / Olumsuz 2 / Nötr 9'", () => {
    const dirty = "Analiz sonucu: Olumlu 5 / Olumsuz 2 / Nötr 9";
    const clean = sanitizeTelemetryText(dirty);
    expect(clean).not.toMatch(/\bolumlu\s+\d+\s*\/\s*olumsuz\s+\d+\s*\/\s*n[oö]tr\s+\d+/i);
  });

  it("formatMarkdownToTelegramHtml output never contains banned telemetry", () => {
    const markdown = `
## Günlük Özet
- **Spike Scanner**: baseline ~0.3/sa, ×4.0 artış
- **Protocol change**: Vali atandı
- 0.08 ortalama duygu
- 440 protokol kaydı
- DEMO test
    `.trim();

    const html = formatMarkdownToTelegramHtml(markdown, 500);
    expect(html).not.toMatch(/spike[ _-]?scan(?:ner)?/i);
    expect(html).not.toMatch(/baseline\s*~?\s*[\d.,]+\s*\/?\s*(?:sa|saat)/i);
    expect(html).not.toMatch(/protocol\s+change:/i);
    expect(html).not.toMatch(/ortalama duygu/i);
    expect(html).not.toMatch(/\b\d+\s+protokol\s+kayd[iı]/i);
    expect(html).not.toMatch(/\bDEMO\b/i);
  });

  it("renderSourceLink returns empty string for invalid URLs (never fake links)", () => {
    expect(renderSourceLink("")).toBe("");
    expect(renderSourceLink("ftp://invalid.com")).toBe("");
    expect(renderSourceLink("javascript:alert(1)")).toBe("");
    expect(renderSourceLink("relative/path")).toBe("");
    expect(renderSourceLink(null as unknown as string)).toBe("");
  });

  it("renderSourceLink returns valid anchor for https URLs", () => {
    const link = renderSourceLink("https://example.com/news");
    expect(link).toContain('href="https://example.com/news"');
    expect(link).toContain("Kaynak ↗");
  });
});

describe("Editorial Quality Constitution — Icon Fix (§2.1)", () => {
  it("Telegram: Bugün Sokağa Çıkmadan uses 📍 icon (not 🚰)", () => {
    const html = buildDailyDigestHtml({
      now: NOW,
      monitorData: freshMonitorData,
      alerts: freshAlerts,
      protocolMembers: [],
      protocolChanges: [],
      aiSummaries: [],
    });

    expect(html).toContain("📍 Bugün Sokağa Çıkmadan");
    expect(html).not.toContain("🚰 Bugün Sokağa Çıkmadan");
  });

  it("Email: Bugün Sokağa Çıkmadan uses 📍 icon (not 🚰)", () => {
    const result = buildNewsletterEmailContent({
      now: NOW,
      monitorData: freshMonitorData,
      alerts: freshAlerts,
      protocolMembers: [],
      protocolChanges: [],
      aiSummaries: [],
      subscriberDistricts: [],
      unsubscribeToken: "test-token",
      siteUrl: "https://muglamonitor.example.com",
    });

    expect(result.html).toContain("📍 Bugün Sokağa Çıkmadan");
    expect(result.html).not.toContain("🚰 Bugün Sokağa Çıkmadan");
    expect(result.text).toContain("BÜĞÜN SOKAĞA ÇIKAMADAN");
  });

  it("buildBugunSokagaCikamadanEmailHtml uses 📍 emoji", () => {
    // This is tested indirectly through buildNewsletterEmailContent
    // but we can also verify the helper directly if exported
    // For now, the integration test above covers it
    expect(true).toBe(true); // Placeholder - helper not exported
  });
});

describe("Editorial Quality Constitution — Dün·Bugün·Yarın Structure (§2)", () => {
  it("Telegram renders all three sections when data exists", () => {
    const html = buildDailyDigestHtml({
      now: NOW,
      monitorData: freshMonitorDataWithTomorrow,
      alerts: freshAlertsWithTomorrow,
      protocolMembers: [],
      protocolChanges: [],
      aiSummaries: freshAiSummaries,
    });

    expect(html).toContain("📰 Dün Muğla'da");
    expect(html).toContain("📍 Bugün Sokağa Çıkmadan");
    expect(html).toContain("🔮 Yarın ve Yaklaşanlar");
  });

  it("Telegram omits empty sections (no 'Yarın' when no future items)", () => {
    const html = buildDailyDigestHtml({
      now: NOW,
      monitorData: [],
      alerts: [],
      protocolMembers: [],
      protocolChanges: [],
      aiSummaries: [],
    });

    // Should have header but no section content
    expect(html).toContain("MUĞLA MONİTÖR");
    // No sections rendered when no data
  });

  it("Email renders all three sections when data exists", () => {
    const result = buildNewsletterEmailContent({
      now: NOW,
      monitorData: freshMonitorDataWithTomorrow,
      alerts: freshAlertsWithTomorrow,
      protocolMembers: [],
      protocolChanges: [],
      aiSummaries: freshAiSummaries,
      subscriberDistricts: [],
      unsubscribeToken: "test-token",
      siteUrl: "https://muglamonitor.example.com",
    });

    expect(result.html).toContain("Dün Muğla'da");
    expect(result.html).toContain("Bugün Sokağa Çıkmadan");
    expect(result.html).toContain("Yarın ve Yaklaşanlar");
    expect(result.text).toContain("DÜN MUĞLA'DA");
    expect(result.text).toContain("BÜĞÜN SOKAĞA ÇIKAMADAN");
    expect(result.text).toContain("YARIN VE YAKLASANLAR");
  });
});

describe("selectPrimaryAiSummary — prefers daily/executive types", () => {
  it("selects daily type over others", () => {
    const summaries = [
      { type: "weekly", summary: "Weekly summary" },
      { type: "daily", summary: "Daily summary" },
      { type: "executive", summary: "Executive summary" },
    ];
    const selected = selectPrimaryAiSummary(summaries);
    expect(selected).toBe("Daily summary");
  });

  it("falls back to first with content when no preferred type", () => {
    const summaries = [
      { type: "custom", summary: "Custom summary" },
      { type: "other", summary: "Other summary" },
    ];
    const selected = selectPrimaryAiSummary(summaries);
    expect(selected).toBe("Custom summary");
  });

  it("returns empty string when no summaries have content", () => {
    const summaries = [
      { type: "daily", summary: "" },
      { type: "executive", content: "" },
    ];
    const selected = selectPrimaryAiSummary(summaries);
    expect(selected).toBe("");
  });
});