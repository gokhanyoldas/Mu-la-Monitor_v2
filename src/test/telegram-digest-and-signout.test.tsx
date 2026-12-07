import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import {
  verifyDigestAuth,
  sendDailyTelegramDigest,
  buildDailyDigestHtml,
  escapeTelegramHtml,
  resetTelegramDigestMemoryGuard,
} from "../../api/telegram/send-digest";
import {
  sendDailyTelegramDigestFromAgent,
  buildAgentTelegramDigestHtml,
} from "../../scripts/run-autonomous-agent.mjs";
import {
  formatMarkdownToTelegramHtml,
  truncateAtBoundary,
  formatAlertsForTelegram,
  resolveActiveMuglaProtocol,
  decodeHtmlEntities,
  sanitizeTelemetryText,
  sanitizePublicSiteUrl,
  filterRowsByFreshness,
  getFreshnessCutoffIso,
} from "../../api/_lib/telegramDigestFormatter.mjs";
import { buildUnsubscribeUrl } from "../../api/_lib/newsletterMailer.mjs";
import { DashboardHeader, resolveTelegramChannelUrl } from "@/components/dashboard/DashboardHeader";

const mockAuthState = vi.hoisted(() => ({
  user: null as { id: string; email?: string; user_metadata?: Record<string, unknown> } | null,
  signOut: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: mockAuthState.user,
    session: mockAuthState.user ? { user: mockAuthState.user } : null,
    isAuthenticated: Boolean(mockAuthState.user),
    isAdmin: false,
    loading: false,
    signIn: vi.fn(),
    signUp: vi.fn(),
    signOut: mockAuthState.signOut,
  }),
}));

vi.mock("@/hooks/useNewsletterSubscription", () => ({
  useNewsletterSubscription: () => ({
    subscribed: false,
    isLoading: false,
    isSaving: false,
    errorMessage: null,
    toggleSubscription: vi.fn().mockResolvedValue(true),
  }),
  resetNewsletterSubscriptionState: vi.fn(),
}));

vi.mock("@/hooks/useTranslation", () => ({
  useTranslation: () => ({
    lang: "tr",
    setLang: vi.fn(),
    t: (key: string) => key,
  }),
}));

vi.mock("@/components/dashboard/AlertPanel", () => ({
  AlertPanel: () => null,
}));

vi.mock("@/components/dashboard/AccessibilityToolbar", () => ({
  AccessibilityToolbar: () => null,
}));

vi.mock("@/components/LanguageSwitcher", () => ({
  LanguageSwitcher: () => null,
}));

vi.mock("@/components/NotificationBell", () => ({
  NotificationBell: () => null,
}));

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("Telegram Günlük Bülten API (api/telegram/send-digest.ts)", () => {
  beforeEach(() => {
    resetTelegramDigestMemoryGuard();
  });

  it("Bearer doğrulaması gizli anahtar yoksa 503 fail-closed döner ve yalnızca geçerli TELEGRAM_DIGEST_SECRET / CRON_SECRET kabul eder", () => {
    expect(verifyDigestAuth("Bearer anything", {})).toMatchObject({
      authorized: false,
      statusCode: 503,
    });

    const env = {
      TELEGRAM_DIGEST_SECRET: "digest-secret-123",
      CRON_SECRET: "cron-secret-456",
    };

    expect(verifyDigestAuth(undefined, env)).toMatchObject({
      authorized: false,
      statusCode: 401,
    });
    expect(verifyDigestAuth("Basic abc", env)).toMatchObject({
      authorized: false,
      statusCode: 401,
    });
    expect(verifyDigestAuth("Bearer wrong-secret", env)).toMatchObject({
      authorized: false,
      statusCode: 403,
    });
    expect(verifyDigestAuth("Bearer digest-secret-123", env)).toMatchObject({
      authorized: true,
      statusCode: 200,
    });
    expect(verifyDigestAuth("Bearer cron-secret-456", env)).toMatchObject({
      authorized: true,
      statusCode: 200,
    });
  });

  it("HTML özel karakterlerini kaçışlar ve summary/content şema varyantlarını okur", () => {
    expect(escapeTelegramHtml(`<script>alert("x&y")</script>`)).toBe(
      "&lt;script&gt;alert(&quot;x&amp;y&quot;)&lt;/script&gt;"
    );

    const html = buildDailyDigestHtml({
      dateHeader: "28 Kasım 2026 Cumartesi",
      aiSummaries: [{ type: "daily", summary: "Muğla geneli <sakin> & istikrarlı seyrediyor." }],
      alerts: [{ severity: "high", title: "Bodrum <Su> Kesintisi", body: "Bakım çalışması & hat yenileme." }],
      monitorData: [{ category: "cevre", district_name: "Menteşe", content: "Hava kalitesi 42 AQI" }],
      protocolMembers: [{ isim: "Seddar Yavuz", unvan: "Muğla Valisi" }],
      protocolChanges: [{ unvan: "Muğla Valisi", isim: "Seddar Yavuz", change_type: "atama", updated_at: "2026-12-04T00:00:00Z" }],
      siteUrl: "https://muglamonitor.example.com",
    });

    // HTML entity escaping: ham <>& karakterleri kaçışlanmalı
    expect(html).not.toContain("<sakin>");
    expect(html).not.toContain("<Su>");
    expect(html).toContain("&lt;Su&gt;");
    expect(html).toContain("Bodrum &lt;Su&gt; Kesintisi");
    expect(html).toContain("Seddar Yavuz");
    expect(html).toContain("https://muglamonitor.example.com");
  });

  it("Supabase tablolarından günlük özeti derler, Telegram'a HTML olarak gönderir ve aynı gün ikinci çağrıyı engeller", async () => {
    const calls: { url: string; method: string; body?: string }[] = [];
    let cachedDate: string | null = null;

    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method || "GET").toUpperCase();
      const bodyStr = typeof init?.body === "string" ? init.body : undefined;
      calls.push({ url, method, body: bodyStr });

      if (url.includes("/rest/v1/live_data_cache") && method === "GET") {
        return makeJsonResponse(cachedDate ? [{ data: { date: cachedDate } }] : []);
      }
      if (url.includes("/rest/v1/live_data_cache") && method === "POST") {
        const parsed = bodyStr ? JSON.parse(bodyStr) : null;
        cachedDate = parsed?.data?.date ?? null;
        return makeJsonResponse([], 201);
      }
      if (url.includes("/rest/v1/monitor_data")) {
        return makeJsonResponse([
          { category: "cevre", district_name: "Bodrum", content: "Baraj doluluğu %54" },
        ]);
      }
      if (url.includes("/rest/v1/alert_events")) {
        return makeJsonResponse([
          { severity: "high", title: "Rüzgar Uyarısı", body: "Datça açıklarında fırtına" },
        ]);
      }
      if (url.includes("/rest/v1/protocol_members")) {
        return makeJsonResponse([
          { isim: "Seddar Yavuz", unvan: "Muğla Valisi" },
        ]);
      }
      if (url.includes("/rest/v1/ai_summaries")) {
        return makeJsonResponse([
          { type: "daily", summary: "Muğla genelinde ulaşım akıcı, enerji kesintisi yok." },
        ]);
      }
      if (url.includes("api.telegram.org/bot")) {
        return makeJsonResponse({ ok: true, result: { message_id: 901 } });
      }
      return makeJsonResponse([]);
    }) as unknown as typeof fetch;

    const env = {
      TELEGRAM_BOT_TOKEN: "test-bot-token",
      TELEGRAM_CHAT_ID: "@muglamonitor",
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SERVICE_ROLE_KEY: "service-role-secret",
      PUBLIC_APP_URL: "https://muglamonitor.vercel.app",
    };

    const fixedNow = new Date("2026-11-28T07:00:00Z");
    const first = await sendDailyTelegramDigest({
      env,
      fetchImpl: mockFetch,
      now: fixedNow,
    });

    expect(first.ok).toBe(true);
    expect(first.skipped).toBe(false);
    expect(first.messageId).toBe(901);

    const telegramCalls = calls.filter((c) => c.url.includes("api.telegram.org/bot"));
    expect(telegramCalls).toHaveLength(1);
    const sentPayload = JSON.parse(telegramCalls[0].body || "{}");
    expect(sentPayload.chat_id).toBe("@muglamonitor");
    expect(sentPayload.parse_mode).toBe("HTML");
    expect(sentPayload.disable_web_page_preview).toBe(true);
    expect(sentPayload.text).toContain("Baraj doluluğu %54");
    expect(sentPayload.text).toContain("Rüzgar Uyarısı");
    expect(sentPayload.text).toContain("https://muglamonitor.vercel.app");

    // Aynı gün içinde ikinci çağrı: bellek + Supabase cache nedeniyle tekrar göndermemeli
    resetTelegramDigestMemoryGuard();
    const second = await sendDailyTelegramDigest({
      env,
      fetchImpl: mockFetch,
      now: fixedNow,
    });
    expect(second.ok).toBe(true);
    expect(second.skipped).toBe(true);
    expect(second.reason).toBe("already_sent_today");
    expect(calls.filter((c) => c.url.includes("api.telegram.org/bot"))).toHaveLength(1);
  });

  it("Markdown sözdizimini (##, ###, **, __, - ) temiz Telegram HTML'ine dönüştürür ve asla kelime ortasından kesmez", () => {
    const rawMarkdown = [
      "## Günün Değerlendirmesi",
      "### Öne Çıkan Başlıklar",
      "- **Bodrum** ve __Fethiye__ hattında *ulaşım* akıcı seyrediyor.",
      "- Muğla genelinde yerel istihbarat kapsamında paylaşılan tüm saha bildirimleri düzenli olarak izleniyor ve vatandaşlara aktarılıyor.",
      "---",
      "Muğla geneli <sakin> & istikrarlı bir gün geçiriyor.",
    ].join("\n");

    const rendered = formatMarkdownToTelegramHtml(rawMarkdown, 180);
    expect(rendered).not.toMatch(/##|###|\*\*|__|^- /m);
    expect(rendered).toContain("<b>Günün Değerlendirmesi</b>");
    expect(rendered).toContain("<b>Öne Çıkan Başlıklar</b>");
    expect(rendered).toContain("• <b>Bodrum</b> ve <b>Fethiye</b> hattında <i>ulaşım</i> akıcı seyrediyor.");

    // Kelime ortasından kesme koruması ("...istihbarat ka" gibi yarım kelime olmamalı)
    const sample = "Muğla genelinde yerel istihbarat kapsamında günlük değerlendirme raporu hazırlandı.";
    const cut = truncateAtBoundary(sample, 36, { preferSentence: false });
    expect(cut.length).toBeLessThanOrEqual(36);
    expect(cut.endsWith("…")).toBe(true);
    expect(cut).not.toMatch(/kapsamın|istihbarat ka/i);
    expect(cut).toBe("Muğla genelinde yerel istihbarat…");

    // Tam cümle sınırında kesme (ondalık sayı 44.8 veya "Dr." kısaltması cümle sonu sanılmamalı)
    const multiSentence =
      "Muğla bütçesi 44.8 Milyar TL olarak açıklandı. Dr. İdris Akbıyık ilçelerde incelemelerde bulundu. Ulaşım hatlarında aksama bildirilmedi.";
    const sentenceCut = truncateAtBoundary(multiSentence, 105, { preferSentence: true });
    expect(sentenceCut).toBe(
      "Muğla bütçesi 44.8 Milyar TL olarak açıklandı. Dr. İdris Akbıyık ilçelerde incelemelerde bulundu."
    );

    // Tam bülten HTML çıktısında ham Markdown kalmamalı
    const digestHtml = buildDailyDigestHtml({
      dateHeader: "30 Kasım 2026 Pazartesi",
      aiSummaries: [{ type: "daily", summary: rawMarkdown }],
      alerts: [],
      monitorData: [],
      protocolMembers: [],
    });
    expect(digestHtml).not.toMatch(/##|###|\*\*|__/);
    expect(digestHtml).not.toMatch(/^- /m);
  });

  it("Uyarı satırlarında yinelenen başlık+gövde ve kaynak öneklerini ayıklar, tek satırda (≤140 karakter) sunar", () => {
    const lines = formatAlertsForTelegram([
      {
        severity: "high",
        district: "Bodrum",
        source: "AFAD",
        title: "AFAD: [Bodrum] Bodrum açıklarında 4.1 büyüklüğünde deprem kaydedildi",
        description:
          "Bodrum açıklarında 4.1 büyüklüğünde deprem kaydedildi. AFAD verilerine göre derinlik 7 km.",
      },
      {
        // Aynı uyarının kopyası — tekilleştirilmeli
        severity: "high",
        district: "Bodrum",
        source: "AFAD",
        title: "Bodrum açıklarında 4.1 büyüklüğünde deprem kaydedildi",
        summary: "Bodrum açıklarında 4.1 büyüklüğünde deprem kaydedildi",
      },
      {
        severity: "critical",
        source: "ADM Elektrik",
        title:
          "ADM Elektrik - Marmaris İçmeler mahallesinde devam eden şebeke yenileme ve trafo bakım çalışmaları nedeniyle planlı enerji kesintisi akşam saatlerine kadar sürecektir",
        description:
          "Marmaris İçmeler mahallesinde devam eden şebeke yenileme ve trafo bakım çalışmaları nedeniyle planlı enerji kesintisi akşam saatlerine kadar sürecektir",
      },
    ]);

    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe(
      "🟠 <b>[Bodrum]</b> Bodrum açıklarında 4.1 büyüklüğünde deprem kaydedildi — <i>AFAD</i>"
    );
    // Başlık içinde tekrar eden "AFAD:" veya "[Bodrum]" öneki ve tekrar eden açıklama gövdesi olmamalı
    expect(lines[0]).not.toContain("AFAD:");
    expect(lines[0]).not.toContain("derinlik 7 km");

    // Uzun uyarı satırı görünürde <= 140 karakter olmalı ve kelime ortasından kesilmemeli
    const visibleSecond = lines[1].replace(/<[^>]+>/g, "");
    expect(visibleSecond.length).toBeLessThanOrEqual(140);
    expect(lines[1]).toContain("🔴 <b>[Marmaris]</b>");
    expect(lines[1]).toContain(" — <i>ADM Elektrik</i>");
    expect(lines[1]).not.toContain("ADM Elektrik -");
    expect(visibleSecond).toContain("… — ADM Elektrik");
  });

  it("Mutfak-Salon ayrımı: dahili senkronizasyon, baraj düğümü ve 0-sinyalli özetleri vatandaş bülteninden ayıklar", () => {
    const html = buildDailyDigestHtml({
      dateHeader: "30 Kasım 2026 Pazartesi",
      aiSummaries: [],
      alerts: [],
      monitorData: [
        {
          category: "genel",
          district_name: "Menteşe",
          content: JSON.stringify({
            tabKey: "genel",
            summary: "Muğla (13 ilçe, 1.066.736 nüfus) — Grup B canlı senkronizasyon tamamlandı.",
            metrics: { socialPostsAnalyzed: 0, activeAlertCount: 0, scanGroup: "B" },
          }),
        },
        {
          category: "diyagram",
          district_name: "Menteşe",
          content: JSON.stringify({
            tabKey: "diyagram",
            summary: "13 ilçe, 412 protokol üyesi ve 8 baraj düğümü senkronize edildi.",
            metrics: { districtNodes: 13, protocolNodes: 412, damNodes: 8 },
          }),
        },
        {
          category: "ekonomi",
          district_name: "Menteşe",
          content: JSON.stringify({
            tabKey: "ekonomi",
            summary: "Toplam yerel yönetim bütçesi 44.8 Milyar ₺ (2026); 0 güncel ekonomi/ihale sinyali işlendi.",
            metrics: {
              combinedTotalBillionTry: 44.8,
              budgetYear: 2026,
              socialMentions: 0,
              economyUpdates: {
                items: [
                  {
                    title: "Muğla Büyükşehir 2026 yatırım programı açıklandı",
                    amountLabel: "14.2 Milyar ₺",
                  },
                ],
              },
            },
          }),
        },
        {
          category: "turizm",
          district_name: "Menteşe",
          content: JSON.stringify({
            tabKey: "turizm",
            summary: "2026/2027 turizm verileri ve 0 turizm sinyali senkronize edildi.",
            metrics: { hotelOccupancyPct: null, headlinesCount: 0, socialMentions: 0 },
          }),
        },
        {
          category: "ulasim",
          district_name: "Menteşe",
          content: JSON.stringify({
            tabKey: "ulasim",
            summary: "13 ilçe trafik/altyapı akışı ve 0 güncel yol/altyapı bildirimi işlendi.",
            metrics: { activeIncidentsCount: 0, socialMentions: 0 },
          }),
        },
        {
          category: "cevre",
          district_name: "Bodrum",
          content: JSON.stringify({
            tabKey: "cevre",
            summary: "8 resmi Muğla barajı izleniyor; 3 barajda güncel ölçüm doğrulandı.",
            metrics: { damCount: 8, verifiedDamCount: 3, avgOccupancyPct: 54.2, socialMentions: 2 },
          }),
        },
      ],
      protocolMembers: [],
    });

    expect(html).not.toMatch(/Grup B canlı senkronizasyon/i);
    expect(html).not.toMatch(/baraj düğümü/i);
    expect(html).not.toMatch(/senkronize edildi/i);
    expect(html).not.toMatch(/0 güncel/i);
    expect(html).not.toContain("DİYAGRAM");
    expect(html).not.toContain("Turizm");
    expect(html).not.toContain("Ulaşım");
    // Statik, her gün tekrarlayan bütçe satırı YASAK; yalnızca bu turun gerçekten yeni gelişmesi gösterilir
    expect(html).not.toContain("Yerel yönetim bütçesi 44.8 Milyar ₺ (2026)");
    expect(html).toContain("Muğla Büyükşehir 2026 yatırım programı açıklandı");
    expect(html).toContain("Baraj doluluğu ort. %54.2 (3/8 baraj)");
  });

  it("Protokol doğruluk koruması: güncel Vali Seddar YAVUZ'u doğrular; eski İdris Akbıyık, pasif kayıtlar ve Vali Yardımcısı karışmasını engeller", () => {
    const resolved = resolveActiveMuglaProtocol([
      { isim: "Seddar YAVUZ", unvan: "Muğla Valisi", updated_at: "2026-11-30T08:00:00Z" },
      { isim: "Mehmet Yardımcı", unvan: "Muğla Vali Yardımcısı", updated_at: "2026-11-30T07:00:00Z" },
      { isim: "Eski Vali", unvan: "Muğla Valisi", is_active: false, updated_at: "2026-11-30T06:00:00Z" },
      { isim: "Dr. İdris Akbıyık", unvan: "Muğla Valisi", is_active: true, updated_at: "2026-11-29T06:00:00Z" },
      { isim: "Ahmet Aras", unvan: "Muğla Büyükşehir Belediye Başkanı", is_active: true },
    ]);

    expect(resolved.governor?.isim).toBe("Seddar YAVUZ");
    expect(resolved.mayor?.isim).toBe("Ahmet Aras");
    // Eski/yanlış "Dr. İdris Akbıyık" kaydı (Türkçe ı varyasyonu dahil) aktif üye listesine girmemeli
    expect(resolved.activeMembers.some((m) => /akb[iı]y[iı]k/i.test(String(m.isim)))).toBe(false);

    // Yalnızca güncel "Seddar YAVUZ" kaydı gelse bile bültende görünmeli; eski Akbıyık görünmemeli
    const agentHtml = buildAgentTelegramDigestHtml({
      now: new Date("2026-11-30T07:00:00Z"),
      protocolMembers: [
        { isim: "Seddar YAVUZ", unvan: "Muğla Valisi", updated_at: "2026-11-30T08:00:00Z" },
        { isim: "Ahmet Aras", unvan: "Muğla Büyükşehir Belediye Başkanı" },
      ],
      protocolChanges: [
        { unvan: "Muğla Valisi", isim: "Seddar YAVUZ", change_type: "atama", updated_at: "2026-11-30T08:00:00Z" },
        { unvan: "Muğla Büyükşehir Belediye Başkanı", isim: "Ahmet Aras", change_type: "atama", updated_at: "2026-11-30T08:00:00Z" },
      ],
      aiSummaries: [
        {
          type: "daily",
          summary: "## Günlük Durum\nProtokol: Muğla Valisi Seddar YAVUZ ile 412 kayıt senkronize edildi.",
        },
      ],
    });

    expect(agentHtml).toMatch(/Seddar\s+Yavuz/i);
    expect(agentHtml).not.toMatch(/Akbıyık/i);
    expect(agentHtml).not.toContain("##");
    expect(agentHtml).toContain("Ahmet Aras");
  });
});

describe("Otonom Ajan Telegram Bülten Entegrasyonu (scripts/run-autonomous-agent.mjs)", () => {
  it("TELEGRAM_BOT_TOKEN/CHAT_ID yoksa sessizce atlar ve uyarı üretmez", async () => {
    const warnings: string[] = [];
    const result = await sendDailyTelegramDigestFromAgent({
      supabase: { select: vi.fn(), upsert: vi.fn() },
      env: {},
      recordWarning: (step: string) => warnings.push(step),
    });

    expect(result.attempted).toBe(false);
    expect(result.skipped).toBe(true);
    expect(warnings).toHaveLength(0);
  });

  it("Telegram API hata verdiğinde ajanı çökertmez, token sızdırmadan uyarı kaydeder", async () => {
    const warnings: { step: string; detail: string }[] = [];
    const secretToken = "99999:SUPER_SECRET_BOT_TOKEN";
    const testDate = new Date("2026-11-28T07:00:00Z");
    const testDateISO = testDate.toISOString();

    const mockSupabase = {
      select: vi.fn(async (table: string) => {
        if (table === "live_data_cache") return { data: [] };
        if (table === "monitor_data") {
          return {
            data: [
              {
                source: "news-scrape",
                district_name: "Bodrum",
                content: "Bodrum'da akşam saatlerinde kuvvetli rüzgar ve fırtına bekleniyor, deniz seferleri etkilenebilir.",
                category: "cevre",
                sentiment: "neutral",
                created_at: testDateISO,
              },
              {
                source: "executive-report",
                district_name: "Marmaris",
                content: "Marmaris İçmeler kavşağında asfalt yenileme çalışması gün boyu sürecek, tek akışlı trafik.",
                category: "ulasim",
                sentiment: "neutral",
                created_at: testDateISO,
              },
            ],
          };
        }
        if (table === "alert_events") {
          return {
            data: [
              {
                title: "Bodrum kıyılarında kuvvetli fırtına uyarısı",
                description: "Meteoroloji akşam saatlerinde kuvvetli rüzgar ve fırtına bekliyor, deniz seferleri etkilenebilir.",
                severity: "high",
                district_name: "Bodrum",
                source: "MGM",
                metadata: { source_url: "https://mgm.gov.tr/bodrum-firtina", source_name: "MGM" },
                published_at: testDateISO,
              },
            ],
          };
        }
        if (table === "ai_summaries") {
          return {
            data: [
              {
                type: "daily",
                summary: "## Günlük Özet\n\n### Genel\n- **Bodrum** kıyılarında kuvvetli fırtına uyarısı etkili.\n- Marmaris İçmeler kavşağında asfalt yenileme çalışması devam ediyor.",
                generated_at: testDateISO,
              },
            ],
          };
        }
        if (table === "protocol_members") return { data: [] };
        return { data: [] };
      }),
      upsert: vi.fn(async () => ({ error: null })),
    };

    const failingFetch = vi.fn(async () =>
      makeJsonResponse({ ok: false, description: `Unauthorized for ${secretToken}` }, 401)
    ) as unknown as typeof fetch;

    const htmlPreview = buildAgentTelegramDigestHtml({
      now: testDate,
      monitorData: [
        {
          source: "news-scrape",
          district_name: "Bodrum",
          content: "Bodrum'da akşam saatlerinde kuvvetli rüzgar ve fırtına bekleniyor, deniz seferleri etkilenebilir.",
          category: "cevre",
          sentiment: "neutral",
          created_at: testDateISO,
        },
        {
          source: "executive-report",
          district_name: "Marmaris",
          content: "Marmaris İçmeler kavşağında asfalt yenileme çalışması gün boyu sürecek, tek akışlı trafik.",
          category: "ulasim",
          sentiment: "neutral",
          created_at: testDateISO,
        },
      ],
      alerts: [
        {
          title: "Bodrum kıyılarında kuvvetli fırtına uyarısı",
          description: "Meteoroloji akşam saatlerinde kuvvetli rüzgar ve fırtına bekliyor, deniz seferleri etkilenebilir.",
          severity: "high",
          district_name: "Bodrum",
          source: "MGM",
          metadata: { source_url: "https://mgm.gov.tr/bodrum-firtina", source_name: "MGM" },
          published_at: testDateISO,
        },
      ],
      aiSummaries: [
        {
          type: "daily",
          summary: "## Günlük Özet\n\n### Genel\n- **Bodrum** kıyılarında kuvvetli fırtına uyarısı etkili.\n- Marmaris İçmeler kavşağında asfalt yenileme çalışması devam ediyor.",
          generated_at: testDateISO,
        },
      ],
    });
    expect(htmlPreview).toContain("MUĞLA MONİTÖR");

    const result = await sendDailyTelegramDigestFromAgent({
      supabase: mockSupabase,
      env: {
        TELEGRAM_BOT_TOKEN: secretToken,
        TELEGRAM_CHAT_ID: "@muglamonitor",
      },
      fetchImpl: failingFetch,
      now: testDate,
      recordWarning: (step: string, detail: string) => warnings.push({ step, detail }),
    });

    expect(result.attempted).toBe(true);
    expect(result.sent).toBe(false);
    expect(warnings).toHaveLength(1);
    expect(warnings[0].detail).not.toContain(secretToken);
    expect(warnings[0].detail).toContain("[REDACTED]");
  });

  it("Aynı gün zaten gönderildiyse Telegram'a tekrar istek atmaz", async () => {
    const fetchSpy = vi.fn();
    const mockSupabase = {
      select: vi.fn(async (table: string) => {
        if (table === "live_data_cache") {
          return { data: [{ data: { date: "2026-11-28" } }] };
        }
        return { data: [] };
      }),
      upsert: vi.fn(),
    };

    const result = await sendDailyTelegramDigestFromAgent({
      supabase: mockSupabase,
      env: {
        TELEGRAM_BOT_TOKEN: "valid-token",
        TELEGRAM_CHAT_ID: "@muglamonitor",
      },
      fetchImpl: fetchSpy as unknown as typeof fetch,
      now: new Date("2026-11-28T09:00:00Z"),
    });

    expect(result.skipped).toBe(true);
    expect(result.reason).toBe("already_sent_today");
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("Üst Bar Çıkış Yap & Telegram Bülteni Bağlantısı", () => {
  beforeEach(() => {
    mockAuthState.user = null;
    mockAuthState.signOut.mockClear();
  });

  it("resolveTelegramChannelUrl yalnızca http/https adreslerini kabul eder, zararlı şemaları engeller", () => {
    expect(resolveTelegramChannelUrl("")).toBe("https://t.me/muglamonitor");
    expect(resolveTelegramChannelUrl("javascript:alert(1)")).toBe("https://t.me/muglamonitor");
    expect(resolveTelegramChannelUrl("https://t.me/ozelkanal")).toBe("https://t.me/ozelkanal");
  });

  it("Giriş yapmış kullanıcı üst barda Çıkış Yap butonunu ve Telegram Bülteni bağlantısını görür", () => {
    mockAuthState.user = { id: "u-1", email: "yonetici@mugla.gov.tr" };

    render(
      <MemoryRouter>
        <DashboardHeader activeTab="genel" />
      </MemoryRouter>
    );

    const signOutBtn = screen.getByTestId("header-signout-btn");
    expect(signOutBtn).toBeInTheDocument();
    expect(signOutBtn.textContent).toContain("Çıkış Yap");

    fireEvent.click(signOutBtn);
    expect(mockAuthState.signOut).toHaveBeenCalledTimes(1);

    const tgLink = screen.getByTestId("header-telegram-link");
    expect(tgLink).toBeInTheDocument();
    expect(tgLink).toHaveAttribute("href", "https://t.me/muglamonitor");
    expect(tgLink).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("Giriş yapmamış misafir kullanıcıda Çıkış Yap butonu gizlidir, Telegram Bülteni görünür", () => {
    mockAuthState.user = null;

    render(
      <MemoryRouter>
        <DashboardHeader activeTab="genel" />
      </MemoryRouter>
    );

    expect(screen.queryByTestId("header-signout-btn")).not.toBeInTheDocument();
    expect(screen.getByTestId("header-telegram-link")).toBeInTheDocument();
  });
});

describe("Günlük Bülten Veri Tazeliği, Kanonik URL ve Biçimlendirme Düzeltmeleri", () => {
  it("Kanonik canlı adres (tiresiz) kullanılır: panel bağlantısı, e-posta CTA ve abonelikten çıkma", () => {
    expect(sanitizePublicSiteUrl(undefined)).toBe("https://muglamonitor.vercel.app");
    expect(sanitizePublicSiteUrl("")).toBe("https://muglamonitor.vercel.app");
    expect(buildUnsubscribeUrl(undefined, "tok-123")).toBe(
      "https://muglamonitor.vercel.app/?newsletter_unsubscribe=tok-123"
    );

    const html = buildDailyDigestHtml({
      dateHeader: "30 Kasım 2026 Pazartesi",
      aiSummaries: [],
      alerts: [],
      monitorData: [],
      protocolMembers: [],
    });
    expect(html).toContain("https://muglamonitor.vercel.app");
    expect(html).not.toContain("mugla-monitor.vercel.app");
  });

  it("48 saatten eski kayıtlar (örn. yaz yangını arşivi) elenir, yalnızca taze uyarılar bültene girer", () => {
    const now = new Date("2026-11-30T07:00:00Z");
    expect(getFreshnessCutoffIso(now)).toBe("2026-11-28T07:00:00.000Z");

    const rows = [
      { title: "Yaz yangını (arşiv)", created_at: "2026-07-15T10:00:00Z" },
      { title: "Güncel fırtına", created_at: "2026-11-30T06:00:00Z" },
    ];
    const fresh = filterRowsByFreshness(rows, ["created_at", "published_at"], now);
    expect(fresh).toHaveLength(1);
    expect(fresh[0].title).toBe("Güncel fırtına");

    const html = buildDailyDigestHtml({
      dateHeader: "30 Kasım 2026 Pazartesi",
      now,
      aiSummaries: [],
      alerts: [
        {
          severity: "high",
          district: "Marmaris",
          title: "Yaz yangını: orman yangını kontrol altına alındı",
          created_at: "2026-07-15T10:00:00Z",
        },
        {
          severity: "high",
          district: "Datça",
          title: "Fırtına uyarısı",
          created_at: "2026-11-30T06:00:00Z",
        },
      ],
      monitorData: [],
      protocolMembers: [],
    });

    expect(html).toContain("Bugün Sokağa Çıkmadan");
    expect(html).not.toMatch(/Yaz yangını/i);
    expect(html).toContain("Fırtına uyarısı");
  });

  it("Ham HTML varlıkları (&nbsp; vb.) kaçışlamadan önce çözülür; bültende &nbsp; görünmez", () => {
    expect(decodeHtmlEntities("a&nbsp;b&nbsp;&nbsp;c")).toBe("a b  c");
    expect(escapeTelegramHtml("Kesinti&nbsp;&nbsp;yaşandı")).not.toContain("&nbsp;");
    expect(escapeTelegramHtml("Kesinti&nbsp;&nbsp;yaşandı")).toContain("Kesinti");

    const html = buildDailyDigestHtml({
      dateHeader: "30 Kasım 2026 Pazartesi",
      aiSummaries: [],
      alerts: [],
      monitorData: [
        { category: "cevre", district_name: "Bodrum", content: "Baraj&nbsp;doluluğu&nbsp;%54" },
      ],
      protocolMembers: [],
    });
    expect(html).not.toContain("&nbsp;");
  });

  it("Dahili telemetri/kod jargonu (fire_disaster, tourism, baseline, Spike Scanner, N kayıt işlendi) vatandaş diline çevrilir", () => {
    const out = sanitizeTelemetryText(
      "fire_disaster: 3 olay (baseline ~0.3/sa, ×4.0 artış) ve tourism verisi Spike Scanner tarafından 0 kayıt işlendi."
    );
    expect(out).toContain("Yangın/Afet");
    expect(out).toContain("Turizm");
    expect(out).toContain("Şehir Nabzı");
    expect(out).not.toMatch(/fire_disaster|tourism|baseline|Spike Scanner/i);
    expect(out).not.toMatch(/kayıt işlendi/i);
  });

  it("Kelime/cümle sınırı kırpma değişmezi: metin asla kelime ortasından kesilmez (ör. '...itibariyle Bod' olamaz)", () => {
    const base =
      "Muğla genelinde yerel istihbarat kapsamında saha bildirimleri saat itibariyle Bodrum, Datça ve Marmaris ilçelerinde düzenli olarak izleniyor.";
    const isDelimiter = (ch: string) => /^[\s,.;:!?()[\]—–\-/…]$/.test(ch);

    for (const preferSentence of [true, false]) {
      for (const len of [28, 33, 40, 47, 52]) {
        const cut = truncateAtBoundary(base, len, { preferSentence });
        expect(cut.length).toBeLessThanOrEqual(len);
        if (!cut.endsWith("…")) continue;
        const stem = cut.slice(0, -1).replace(/\s+$/, "");
        expect(stem.length).toBeGreaterThan(0);
        // Kırpılan gövde orijinal metnin başı olmalı
        expect(base.startsWith(stem)).toBe(true);
        // Kesme noktasından sonraki karakter kelime ortası olmamalı
        const nextChar = base[stem.length];
        if (nextChar) expect(isDelimiter(nextChar)).toBe(true);
      }
    }

    const longTitle =
      "Muğla Büyükşehir Belediyesi tarafından yürütülen altyapı ve ulaşım çalışmaları kapsamında il genelinde saha düzenlemeleri saat itibariyle Bodrum ve Datça ilçelerinde devam ediyor";
    const lines = formatAlertsForTelegram([
      { severity: "high", district: "Muğla", source: "Yerel Basın", title: longTitle },
    ]);
    const visible = lines[0].replace(/<[^>]+>/g, "");
    expect(visible.length).toBeLessThanOrEqual(140);
    expect(visible).not.toMatch(/Bod…$/);

    // Başlık gövdesini önek (ikon + ilçe) ve kaynak sonekinden ayır, sınırı yalnızca gövdede doğrula
    const headline = visible.replace(/^\S+\s+\[[^\]]+\]\s*/, "").replace(/\s+—\s+.*$/, "");
    if (headline.endsWith("…")) {
      const stem = headline.slice(0, -1).replace(/\s+$/, "");
      expect(longTitle.startsWith(stem)).toBe(true);
      const nextChar = longTitle[stem.length];
      if (nextChar) expect(isDelimiter(nextChar)).toBe(true);
    }
  });
});
