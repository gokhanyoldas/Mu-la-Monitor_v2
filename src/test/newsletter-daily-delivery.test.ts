import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildNewsletterEmailContent,
  buildUnsubscribeUrl,
  dispatchDailyNewsletterDigest,
  fetchActiveNewsletterSubscribers,
  resetNewsletterDigestMemoryGuard,
  resolveEmailProvider,
  sendDailyNewsletterDigest,
  sendEmailViaProvider,
  verifyNewsletterDigestAuth,
} from "../../api/newsletter/send-digest";
import {
  buildAgentNewsletterEmailHtml,
  buildBridgeTablePayloads,
  buildJournalisticDailySummary,
  sendDailyNewsletterDigestFromAgent,
} from "../../scripts/run-autonomous-agent.mjs";
import {
  buildDailyDigestHtml,
  extractStructuredAlerts,
} from "../../api/_lib/telegramDigestFormatter.mjs";

const FIXED_DATE = new Date("2026-11-30T06:30:00Z"); // 2026-11-30 09:30 Europe/Istanbul

describe("Newsletter daily delivery — provider selection (Resend vs Gmail SMTP fallback)", () => {
  it("prefers Resend when both RESEND_API_KEY and verified RESEND_FROM_EMAIL are configured", () => {
    const provider = resolveEmailProvider({
      RESEND_API_KEY: "re_live_example_key",
      RESEND_FROM_EMAIL: "Muğla Monitör <bulten@muglamonitor.tr>",
      SMTP_USER: "fallback@gmail.com",
      SMTP_PASS: "app-password",
    });

    expect(provider).toEqual({
      provider: "resend",
      apiKey: "re_live_example_key",
      from: "Muğla Monitör <bulten@muglamonitor.tr>",
    });
  });

  it("falls back cleanly to Gmail SMTP (smtp.gmail.com:465 SSL) when RESEND_FROM_EMAIL is missing", () => {
    const provider = resolveEmailProvider({
      RESEND_API_KEY: "re_live_example_key",
      SMTP_USER: "muglamonitor@gmail.com",
      SMTP_PASS: "abcd efgh ijkl mnop",
    });

    expect(provider).toEqual({
      provider: "smtp",
      host: "smtp.gmail.com",
      port: 465,
      secure: true,
      user: "muglamonitor@gmail.com",
      pass: "abcd efgh ijkl mnop",
      from: "Muğla Monitör <muglamonitor@gmail.com>",
    });
  });

  it("uses Gmail SMTP directly when only SMTP_USER and SMTP_PASS are provided", () => {
    const provider = resolveEmailProvider({
      SMTP_USER: "muglamonitor@gmail.com",
      SMTP_PASS: "gmail-app-secret",
    });

    expect(provider?.provider).toBe("smtp");
    if (provider?.provider === "smtp") {
      expect(provider.host).toBe("smtp.gmail.com");
      expect(provider.port).toBe(465);
      expect(provider.secure).toBe(true);
      expect(provider.user).toBe("muglamonitor@gmail.com");
    }
  });

  it("returns null when neither Resend nor Gmail SMTP credentials are complete", () => {
    expect(resolveEmailProvider({})).toBeNull();
    expect(resolveEmailProvider({ RESEND_API_KEY: "re_only_key" })).toBeNull();
    expect(resolveEmailProvider({ SMTP_USER: "onlyuser@gmail.com" })).toBeNull();
  });
});

describe("Newsletter daily delivery — dark/emerald HTML rendering hygiene & personalization", () => {
  it("renders dark/emerald HTML with no raw Markdown, no mid-word cuts, no robotic jargon, active governor, district focus, and KVKK unsubscribe link", () => {
    const result = buildNewsletterEmailContent({
      now: FIXED_DATE,
      siteUrl: "https://muglamonitor.example.com/",
      subscriberDistricts: ["Bodrum", "Fethiye"],
      unsubscribeToken: "tok-kvkk-998877",
      aiSummaries: [
        {
          type: "daily_brief",
          title: "## Günlük Muğla Özeti",
          content:
            "### Genel Görünüm\n- **Bodrum** yarımadasında su altyapısı bakım çalışmaları planlı olarak sürüyor.\n- __Fethiye__ sahil hattında trafik akışı normale döndü ve feribot seferleri zamanında yapılıyor. ".repeat(
              3
            ),
        },
      ],
      alerts: [
        {
          title: "MUSKİ: Bodrum Ortakent hattında planlı su kesintisi",
          description: "Bodrum Ortakent hattında planlı su kesintisi nedeniyle basınç düşüşü yaşanabilir.",
          severity: "high",
          district_name: "Bodrum",
          source: "MUSKİ",
        },
        {
          title: "Marmaris İçmeler kavşağında asfalt yenileme çalışması",
          description: "Marmaris İçmeler kavşağında asfalt yenileme çalışması gün boyu sürecek.",
          severity: "medium",
          district_name: "Marmaris",
          source: "KGM",
        },
      ],
      monitorData: [
        {
          source: "sync_engine",
          district_name: "Menteşe",
          content: "Grup B canlı senkronizasyon tamamlandı, 0 güncel su sinyali işlendi, baraj düğümü senkronize edildi.",
          category: "su",
        },
        {
          source: "traffic_monitor",
          district_name: "Bodrum",
          content: "Turgutreis çevre yolunda akşam saatlerinde yoğunluk %38 seviyesinde ölçüldü.",
          category: "ulasim",
        },
      ],
      protocolMembers: [
        {
          isim: "Seddar YAVUZ",
          unvan: "Muğla Valisi",
          status: "active",
          updated_at: "2026-11-30T00:00:00Z",
        },
        {
          isim: "Dr. İdris Akbıyık",
          unvan: "Muğla Valisi",
          status: "archived",
          updated_at: "2026-11-29T10:00:00Z",
        },
        {
          isim: "Ahmet Aras",
          unvan: "Muğla Büyükşehir Belediye Başkanı",
          status: "active",
          updated_at: "2026-11-29T10:00:00Z",
        },
      ],
      protocolChanges: [
        {
          unvan: "Muğla Valisi",
          isim: "Seddar YAVUZ",
          change_type: "atama",
          updated_at: "2026-11-30T00:00:00Z",
        },
      ],
    });

    expect(result.subject).toBe("Muğla Monitör — Günlük Şehir Bülteni");

    // Dark/emerald palette present
    expect(result.html).toContain("#090d12");
    expect(result.html).toContain("#0f1722");
    expect(result.html).toContain("#10b981");
    expect(result.html).toContain("#34d399");

    // No raw Markdown syntax anywhere in HTML or plain text
    for (const output of [result.html, result.text]) {
      expect(output).not.toMatch(/(^|\n|>)\s*#{1,6}\s/);
      expect(output).not.toContain("**");
      expect(output).not.toContain("__");
    }

    // No internal / robotic engine phrases
    expect(result.html).not.toMatch(/Grup\s+[A-D]\s+canlı\s+senkronizasyon/i);
    expect(result.html).not.toContain("baraj düğümü");
    expect(result.html).not.toContain("senkronize edildi");
    expect(result.html).not.toContain("0 güncel");

    // Redundant source prefix stripped and duplicate title+body omitted
    expect(result.html).not.toContain("MUSKİ: Bodrum Ortakent");
    expect(result.html).toContain("Bodrum Ortakent hattında planlı su kesintisi");
    expect(result.html).not.toContain("planlı su kesintisi: Bodrum Ortakent");

    // Selected districts highlighted & full Muğla context preserved
    expect(result.html).toContain("Seçili İlçeleriniz Öne Çıkanlar");
    expect(result.html).toContain("SEÇİLİ İLÇE");
    expect(result.html).toContain("Bodrum");
    expect(result.html).toContain("Fethiye");
    expect(result.html).toContain("Marmaris");

    // Active governor verified (Seddar Yavuz), stale İdris Akbıyık excluded
    expect(result.html).toContain("Seddar YAVUZ");
    expect(result.html).not.toContain("İdris Akbıyık");

    // No mid-word truncation before ellipsis (if truncated, ends cleanly on a full word/sentence)
    expect(result.html).not.toMatch(/[a-zçğıöşü]{1,2}…/i);

    // Working one-click KVKK/İYS unsubscribe link
    const expectedUnsubUrl =
      "https://muglamonitor.example.com/?newsletter_unsubscribe=tok-kvkk-998877";
    expect(result.unsubscribeUrl).toBe(expectedUnsubUrl);
    expect(result.html).toContain(expectedUnsubUrl);
    expect(result.html).toContain("Tek tıkla abonelikten çık");
    expect(result.text).toContain(expectedUnsubUrl);
  });

  it("builds a clean fallback manage URL when legacy subscribers do not have an unsubscribe token", () => {
    expect(buildUnsubscribeUrl("https://muglamonitor.example.com", "")).toBe(
      "https://muglamonitor.example.com/?newsletter_manage=1"
    );
    expect(buildUnsubscribeUrl("https://muglamonitor.example.com/", "abc 123")).toBe(
      "https://muglamonitor.example.com/?newsletter_unsubscribe=abc%20123"
    );
  });

  it("exposes the same clean builder through buildAgentNewsletterEmailHtml", () => {
    const built = buildAgentNewsletterEmailHtml({
      now: FIXED_DATE,
      aiSummaries: [{ type: "daily_brief", content: "## Başlık\n**Muğla** genelinde sakin seyir." }],
      unsubscribeToken: "agent-tok-1",
      siteUrl: "https://muglamonitor.example.com",
    });

    expect(built.subject).toBe("Muğla Monitör — Günlük Şehir Bülteni");
    expect(built.html).not.toContain("##");
    expect(built.html).not.toContain("**");
    expect(built.html).toContain("?newsletter_unsubscribe=agent-tok-1");
  });
});

describe("Newsletter daily delivery — provider transport, headers, and secret redaction", () => {
  it("dispatches via Resend REST API with RFC 8058 List-Unsubscribe headers", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ id: "re_msg_12345" }),
    });

    const res = await sendEmailViaProvider({
      providerConfig: {
        provider: "resend",
        apiKey: "re_secret_token_999",
        from: "Muğla Monitör <bulten@muglamonitor.tr>",
      },
      to: "okur@example.com",
      subject: "Muğla Monitör — Günlük Şehir Bülteni",
      html: "<p>Merhaba</p>",
      text: "Merhaba",
      unsubscribeUrl: "https://muglamonitor.tr/?newsletter_unsubscribe=tok-1",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(res).toEqual({
      ok: true,
      provider: "resend",
      messageId: "re_msg_12345",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.resend.com/emails");
    expect((init.headers as Record<string, string>).Authorization).toBe(
      "Bearer re_secret_token_999"
    );
    const body = JSON.parse(String(init.body));
    expect(body.to).toEqual(["okur@example.com"]);
    expect(body.headers["List-Unsubscribe"]).toBe(
      "<https://muglamonitor.tr/?newsletter_unsubscribe=tok-1>"
    );
    expect(body.headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
  });

  it("dispatches via Gmail SMTP (smtp.gmail.com:465 SSL) and redacts SMTP password on failure", async () => {
    const sendMail = vi.fn().mockResolvedValue({ messageId: "<smtp-msg-1@gmail.com>" });
    const close = vi.fn();
    const createTransport = vi.fn().mockReturnValue({ sendMail, close });

    const okRes = await sendEmailViaProvider({
      providerConfig: {
        provider: "smtp",
        host: "smtp.gmail.com",
        port: 465,
        secure: true,
        user: "mugla@gmail.com",
        pass: "super-secret-app-pass",
        from: "Muğla Monitör <mugla@gmail.com>",
      },
      to: "abone@example.com",
      subject: "Muğla Monitör — Günlük Şehir Bülteni",
      html: "<p>Bülten</p>",
      text: "Bülten",
      unsubscribeUrl: "https://muglamonitor.tr/?newsletter_unsubscribe=tok-smtp",
      createTransport,
    });

    expect(okRes).toEqual({
      ok: true,
      provider: "smtp",
      messageId: "<smtp-msg-1@gmail.com>",
    });
    expect(createTransport).toHaveBeenCalledWith({
      host: "smtp.gmail.com",
      port: 465,
      secure: true,
      auth: { user: "mugla@gmail.com", pass: "super-secret-app-pass" },
    });
    expect(close).toHaveBeenCalledTimes(1);

    // Failure redacts password
    const failingTransport = vi.fn().mockReturnValue({
      sendMail: vi.fn().mockRejectedValue(new Error("AUTH failed for super-secret-app-pass")),
      close: vi.fn(),
    });
    const failRes = await sendEmailViaProvider({
      providerConfig: {
        provider: "smtp",
        host: "smtp.gmail.com",
        port: 465,
        secure: true,
        user: "mugla@gmail.com",
        pass: "super-secret-app-pass",
        from: "Muğla Monitör <mugla@gmail.com>",
      },
      to: "abone@example.com",
      subject: "Muğla Monitör — Günlük Şehir Bülteni",
      html: "<p>Bülten</p>",
      createTransport: failingTransport,
    });

    expect(failRes.ok).toBe(false);
    expect(failRes.error).not.toContain("super-secret-app-pass");
    expect(failRes.error).toContain("[REDACTED]");
  });
});

describe("Newsletter daily delivery — subscriber schema compatibility, safe no-op, dedup & auth", () => {
  beforeEach(() => {
    resetNewsletterDigestMemoryGuard();
  });

  it("supports KVKK double opt-in schema and automatically falls back to legacy subscribed=true schema", async () => {
    const kvkkSelect = vi.fn().mockResolvedValue({
      data: [
        { email: "Ali@Example.com", districts: ["Bodrum"], unsubscribe_token: "tok-a", status: "active" },
        { email: "ali@example.com", districts: ["Bodrum"], unsubscribe_token: "tok-dup", status: "active" },
        { email: "invalid-email", districts: [], unsubscribe_token: "tok-bad", status: "active" },
      ],
    });
    const kvkkRes = await fetchActiveNewsletterSubscribers(kvkkSelect);
    expect(kvkkRes.schema).toBe("kvkk_double_opt_in");
    expect(kvkkRes.subscribers).toHaveLength(1);
    expect(kvkkRes.subscribers[0].email).toBe("ali@example.com");

    const legacySelect = vi
      .fn()
      .mockResolvedValueOnce({ error: "column newsletter_subscribers.status does not exist" })
      .mockResolvedValueOnce({
        data: [{ email: "legacy@example.com", subscribed: true, preferred_language: "tr" }],
      });
    const legacyRes = await fetchActiveNewsletterSubscribers(legacySelect);
    expect(legacyRes.schema).toBe("authenticated_toggle");
    expect(legacyRes.subscribers).toEqual([
      { email: "legacy@example.com", districts: [], unsubscribe_token: "" },
    ]);
  });

  it("safely no-ops without crashing when credentials are missing or zero active subscribers exist", async () => {
    const selectTable = vi.fn().mockResolvedValue({ data: [] });

    const noCreds = await dispatchDailyNewsletterDigest({
      selectTable,
      env: {},
      now: FIXED_DATE,
      logger: { log: vi.fn(), warn: vi.fn() },
    });
    expect(noCreds.ok).toBe(true);
    expect(noCreds.skipped).toBe(true);
    expect(noCreds.reason).toBe("email_provider_not_configured");
    expect(selectTable).not.toHaveBeenCalled();

    const zeroSubs = await sendDailyNewsletterDigestFromAgent({
      supabase: {
        select: vi.fn().mockResolvedValue({ data: [] }),
        upsert: vi.fn().mockResolvedValue({ error: null }),
      },
      env: {
        SMTP_USER: "muglamonitor@gmail.com",
        SMTP_PASS: "app-pass",
      },
      now: FIXED_DATE,
    });
    expect(zeroSubs.ok).toBe(true);
    expect(zeroSubs.skipped).toBe(true);
    expect(zeroSubs.reason).toBe("no_active_subscribers");
    expect(zeroSubs.sent).toBe(0);
  });

  it("dispatches once per Europe/Istanbul day via agent and deduplicates subsequent runs", async () => {
    const sendMail = vi.fn().mockResolvedValue({ messageId: "<m1@gmail.com>" });
    const close = vi.fn();
    const createTransport = vi.fn().mockReturnValue({ sendMail, close });
    const upsertMock = vi.fn().mockResolvedValue({ error: null });

    const FIXED_DATE_ISO = FIXED_DATE.toISOString();
    const yesterdayISO = new Date(FIXED_DATE.getTime() - 24 * 60 * 60 * 1000).toISOString();

    const supabaseMock = {
      select: vi.fn(async (table: string) => {
        if (table === "live_data_cache") return { data: [] };
        if (table === "newsletter_subscribers") {
          return {
            data: [
              {
                email: "vatandas@example.com",
                districts: ["Menteşe"],
                unsubscribe_token: "tok-mentese-1",
                status: "active",
              },
            ],
          };
        }
        if (table === "monitor_data") {
          return {
            data: [
              {
                source: "news-scrape",
                district_name: "Bodrum",
                content: "Bodrum'da akşam saatlerinde kuvvetli rüzgar ve fırtına bekleniyor, deniz seferleri etkilenebilir.",
                category: "cevre",
                sentiment: "neutral",
                created_at: FIXED_DATE_ISO,
              },
              {
                source: "executive-report",
                district_name: "Marmaris",
                content: "Marmaris İçmeler kavşağında asfalt yenileme çalışması gün boyu sürecek, tek akışlı trafik.",
                category: "ulasim",
                sentiment: "neutral",
                created_at: FIXED_DATE_ISO,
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
                published_at: FIXED_DATE_ISO,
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
                generated_at: FIXED_DATE_ISO,
              },
            ],
          };
        }
        if (table === "protocol_members") return { data: [] };
        if (table === "protocol_changes") return { data: [] };
        return { data: [] };
      }),
      upsert: upsertMock,
    };

    const first = await sendDailyNewsletterDigestFromAgent({
      supabase: supabaseMock,
      env: {
        SMTP_USER: "muglamonitor@gmail.com",
        SMTP_PASS: "app-pass-123",
        PUBLIC_APP_URL: "https://muglamonitor.example.com",
      },
      createTransport,
      now: FIXED_DATE,
    });

    expect(first.ok).toBe(true);
    expect(first.skipped).toBe(false);
    expect(first.provider).toBe("smtp");
    expect(first.sent).toBe(1);
    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
    expect(upsertMock).toHaveBeenCalledWith(
      "live_data_cache",
      expect.arrayContaining([
        expect.objectContaining({ data_type: "newsletter_digest_last_sent" }),
      ]),
      { onConflict: "data_type" }
    );

    // Second run same day is deduplicated cleanly
    const second = await sendDailyNewsletterDigestFromAgent({
      supabase: supabaseMock,
      env: {
        SMTP_USER: "muglamonitor@gmail.com",
        SMTP_PASS: "app-pass-123",
      },
      createTransport,
      now: FIXED_DATE,
    });
    expect(second.ok).toBe(true);
    expect(second.skipped).toBe(true);
    expect(second.reason).toBe("already_sent_today");
    expect(sendMail).toHaveBeenCalledTimes(1);
  });

  it("enforces fail-closed Bearer authentication on /api/newsletter/send-digest and supports Resend API dispatch", async () => {
    expect(verifyNewsletterDigestAuth("Bearer anything", {}).statusCode).toBe(503);
    expect(
      verifyNewsletterDigestAuth(undefined, { NEWSLETTER_DIGEST_SECRET: "secret-1" }).statusCode
    ).toBe(401);
    expect(
      verifyNewsletterDigestAuth("Bearer wrong", { NEWSLETTER_DIGEST_SECRET: "secret-1" })
        .statusCode
    ).toBe(403);
    expect(
      verifyNewsletterDigestAuth("Bearer secret-1", { NEWSLETTER_DIGEST_SECRET: "secret-1" })
        .authorized
    ).toBe(true);
    expect(
      verifyNewsletterDigestAuth("Bearer cron-2", { CRON_SECRET: "cron-2" }).authorized
    ).toBe(true);

    // End-to-end API helper check with Resend
    const FIXED_DATE_ISO2 = FIXED_DATE.toISOString();

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/rest/v1/live_data_cache") && !url.includes("on_conflict")) {
        return { ok: true, status: 200, json: async () => [] } as Response;
      }
      if (url.includes("/rest/v1/newsletter_subscribers")) {
        return {
          ok: true,
          status: 200,
          json: async () => [
            {
              email: "okur@mugla.tr",
              districts: ["Datça"],
              unsubscribe_token: "tok-datca",
              status: "active",
            },
          ],
        } as Response;
      }
      if (url.includes("/rest/v1/monitor_data")) {
        return {
          ok: true,
          status: 200,
          json: async () => [
            {
              source: "news-scrape",
              district_name: "Bodrum",
              content: "Bodrum'da akşam saatlerinde kuvvetli rüzgar ve fırtına bekleniyor, deniz seferleri etkilenebilir.",
              category: "cevre",
              sentiment: "neutral",
              created_at: FIXED_DATE_ISO2,
            },
            {
              source: "executive-report",
              district_name: "Marmaris",
              content: "Marmaris İçmeler kavşağında asfalt yenileme çalışması gün boyu sürecek, tek akışlı trafik.",
              category: "ulasim",
              sentiment: "neutral",
              created_at: FIXED_DATE_ISO2,
            },
          ],
        } as Response;
      }
      if (url.includes("/rest/v1/alert_events")) {
        return {
          ok: true,
          status: 200,
          json: async () => [
            {
              title: "Bodrum kıyılarında kuvvetli fırtına uyarısı",
              description: "Meteoroloji akşam saatlerinde kuvvetli rüzgar ve fırtına bekliyor, deniz seferleri etkilenebilir.",
              severity: "high",
              district_name: "Bodrum",
              source: "MGM",
              metadata: { source_url: "https://mgm.gov.tr/bodrum-firtina", source_name: "MGM" },
              published_at: FIXED_DATE_ISO2,
            },
          ],
        } as Response;
      }
      if (url.includes("/rest/v1/ai_summaries")) {
        return {
          ok: true,
          status: 200,
          json: async () => [
            {
              type: "daily",
              summary: "## Günlük Özet\n\n### Genel\n- **Bodrum** kıyılarında kuvvetli fırtına uyarısı etkili.\n- Marmaris İçmeler kavşağında asfalt yenileme çalışması devam ediyor.",
              generated_at: FIXED_DATE_ISO2,
            },
          ],
        } as Response;
      }
      if (url.includes("/rest/v1/protocol_members") || url.includes("/rest/v1/protocol_changes")) {
        return { ok: true, status: 200, json: async () => [] } as Response;
      }
      if (url.startsWith("https://api.resend.com/emails")) {
        return { ok: true, status: 200, json: async () => ({ id: "re_ok_1" }) } as Response;
      }
      return { ok: true, status: 200, json: async () => [] } as Response;
    });

    const apiRes = await sendDailyNewsletterDigest({
      env: {
        SUPABASE_URL: "https://demo.supabase.co",
        SUPABASE_SERVICE_ROLE_KEY: "service-role-test",
        RESEND_API_KEY: "re_api_key_test",
        RESEND_FROM_EMAIL: "Muğla Monitör <bulten@muglamonitor.tr>",
      },
      fetchImpl: fetchMock as unknown as typeof fetch,
      now: FIXED_DATE,
    });

    expect(apiRes.ok).toBe(true);
    expect(apiRes.provider).toBe("resend");
    expect(apiRes.sent).toBe(1);
    expect(apiRes.failed).toBe(0);
  });
});

describe("Digest quality regression fixes (email, Telegram & autonomous agent)", () => {
  it("1. syncs Günün Özeti with Bugün Sokağa Çıkmadan (never outputs contradictory 'acil uyarı bulunmuyor' or generic fallback template)", () => {
    const contradictorySummary = [
      "Hava & Deniz: Baraj ve deniz durumu izleniyor.",
      "Ulaşım & Altyapı: Yol ve altyapı akışında güncel bir aksama bildirilmedi.",
      "Güncel Uyarılar: Bugün için acil uyarı bulunmuyor.",
    ].join("\n");

    const activeAlerts = [
      {
        type: "weather",
        severity: "high",
        district: "Bodrum",
        title: "Bodrum açıklarında kuvvetli fırtına uyarısı",
        body: "Meteoroloji verilerine göre rüzgar 70 km/saate ulaşacak.",
        source: "MGM",
      },
      {
        type: "traffic",
        severity: "high",
        title: "Trafik: Marmaris",
        body: "Marmaris yoğunluğu %74 — TomTom Canlı Akış.",
        source: "Canlı Trafik İzleme",
        metadata: { district: "Marmaris", density: 74, verified: true },
      },
    ];

    const email = buildNewsletterEmailContent({
      now: FIXED_DATE,
      aiSummaries: [{ type: "daily", summary: contradictorySummary }],
      alerts: activeAlerts,
    });

    const telegram = buildDailyDigestHtml({
      now: FIXED_DATE,
      aiSummaries: [{ type: "daily", summary: contradictorySummary }],
      alerts: activeAlerts,
    });

    for (const rendered of [email.html, email.text, telegram]) {
      expect(rendered).not.toContain("Bugün için acil uyarı bulunmuyor");
      expect(rendered).not.toContain("Baraj ve deniz durumu izleniyor");
      expect(rendered).not.toContain("Yol ve altyapı akışında güncel bir aksama bildirilmedi");
      expect(rendered).toContain("fırtına uyarısı");
      expect(rendered).toContain("Marmaris'te trafik yoğunluğu %74");
    }

    // Autonomous agent journalistic summary builder synthesizes fresh alerts & headlines cleanly
    const agentSummary = buildJournalisticDailySummary({
      dateOnly: "2026-11-30",
      activeAlerts,
      findings: {
        energyOutages: [
          {
            summary: "ADM Elektrik Fethiye Merkez hattında planlı bakım kesintisi duyurdu",
          },
        ],
      },
      avgDamOccupancy: 58.4,
    });

    expect(agentSummary).not.toContain("Bugün için acil uyarı bulunmuyor");
    expect(agentSummary).not.toContain("Baraj ve deniz durumu izleniyor");
    expect(agentSummary).not.toContain("senkronize edildi");
    expect(agentSummary).toContain("fırtına uyarısı");
    expect(agentSummary).toContain("Marmaris'te trafik yoğunluğu %74");
    expect(agentSummary).toContain("ADM Elektrik Fethiye Merkez");

    // Also verify buildBridgeTablePayloads writes the synced summary into ai_summaries.
    // NOT: ham `findings.alerts` özete sızmaz (Qodo 1); doğrulanmış uyarılar
    // `validatedAlertRows` kanalından beslenir — test bu kanalı kullanır.
    const bridge = buildBridgeTablePayloads({
      findings: {
        posts: [],
        alerts: activeAlerts,
        damUpdates: [],
        protocolActivities: [],
      },
      validatedAlertRows: activeAlerts,
      group: { id: "A", districts: ["Bodrum", "Milas"] },
      recentSocialPosts: [
        {
          content:
            "ADM Elektrik Bodrum Turgutreis hattında şebeke yenileme nedeniyle planlı elektrik kesintisi uygulanıyor.",
          region: "Bodrum",
          sentiment: "negative",
        },
      ],
      now: FIXED_DATE,
    });
    const dailyRow = bridge.aiSummaryRows.find((r: { type: string }) => r.type === "daily");
    expect(dailyRow?.summary).toContain("fırtına uyarısı");
    expect(dailyRow?.summary).not.toContain("Bugün için acil uyarı bulunmuyor");
    expect(dailyRow?.summary).not.toMatch(/Grup\s+[A-D]/i);
  });

  it("2. deduplicates Traffic + Traffic Anomaly alerts per district and strips double prefixes", () => {
    const structured = extractStructuredAlerts(
      [
        {
          type: "traffic",
          severity: "high",
          title: "Trafik: Marmaris",
          body: "Marmaris yoğunluğu %74 — TomTom Canlı Akış.",
          source: "Canlı Trafik İzleme",
          metadata: { district: "Marmaris", density: 74, verified: true },
        },
        {
          type: "traffic",
          severity: "medium",
          title: "Trafik anomali: Marmaris",
          body: "Marmaris yoğunluğu %72 (önceki %38) — TomTom Canlı Akış.",
          source: "Canlı Trafik İzleme",
          metadata: { district: "Marmaris", density: 72, previous_density: 38, verified: true },
        },
        {
          type: "traffic",
          severity: "high",
          title: "Trafik: Bodrum: Bodrum yoğunluğu %68",
          body: "Bodrum yoğunluğu %68 — TomTom Canlı Akış.",
          source: "Canlı Trafik İzleme",
          metadata: { district: "Bodrum", density: 68, verified: true },
        },
      ],
      6
    );

    expect(structured).toHaveLength(2);
    const marmarisItems = structured.filter((a) => a.district === "Marmaris");
    expect(marmarisItems).toHaveLength(1);
    expect(marmarisItems[0].title).toBe("Marmaris'te trafik yoğunluğu %74");
    expect(marmarisItems[0].title).not.toContain("%72");

    const bodrumItem = structured.find((a) => a.district === "Bodrum");
    expect(bodrumItem?.title).toBe("Bodrum'da trafik yoğunluğu %68");
    expect(bodrumItem?.title).not.toContain("Trafik: Bodrum: Bodrum");
  });

  it("3. heals mid-word truncated DB alert titles, strips glued square emojis (🟥), and cleanly separates email card title & description", () => {
    const email = buildNewsletterEmailContent({
      now: FIXED_DATE,
      alerts: [
        {
          severity: "critical",
          district: "Bodrum",
          source: "MGM",
          title: "🟥Meteoroloji uyarısı: gece saatleri itibariyle Bod",
          body: "Meteoroloji uyarısı: gece saatleri itibariyle Bodrum yarımadasında kuvvetli fırtına bekleniyor.",
        },
        {
          severity: "high",
          district: "Fethiye",
          source: "ADM Elektrik",
          title: "🟥Fethiye merkezde şebeke bakım çalışması",
          description: "Çalışmalar 09:00-15:00 saatleri arasında Taşyaka mahallesini kapsayacaktır.",
        },
      ],
    });

    // No glued square emoji anywhere
    expect(email.html).not.toContain("🟥");
    expect(email.text).not.toContain("🟥");

    // Healed mid-word truncation ("...itibariyle Bod" -> full "Bodrum" sentence)
    expect(email.html).not.toContain("itibariyle Bod<");
    expect(email.html).not.toMatch(/itibariyle Bod(?![a-zçğıöşü])/i);
    expect(email.html).toContain("Bodrum yarımadasında kuvvetli fırtına bekleniyor.");

    // Alerts appear in Bugün Sokağa Çıkmadan section with clean separation
    expect(email.html).toContain("Bugün Sokağa Çıkmadan");
    expect(email.text).toContain("BÜĞÜN SOKAĞA ÇIKAMADAN");
    expect(email.html).toContain("Fethiye merkezde şebeke bakım çalışması");
    expect(email.html).toContain("Çalışmalar 09:00-15:00 saatleri arasında Taşyaka mahallesini");
    // Title and description are NOT glued into one sentence with colon (they're separate blocks)
    expect(email.html).not.toContain(
      "Fethiye merkezde şebeke bakım çalışması: Çalışmalar 09:00-15:00"
    );
  });

  it("4. removes 'İzlenen aktif protokol kaydı' count jargon and static protocol roster", () => {
    const protocolMembers = [
      { isim: "Dr. İdris Akbıyık", unvan: "Muğla Valisi", status: "active" },
      { isim: "Ahmet Aras", unvan: "Muğla Büyükşehir Belediye Başkanı", status: "active" },
      ...Array.from({ length: 438 }, (_, i) => ({
        isim: `Protokol Üyesi ${i + 1}`,
        unvan: `Kurum Müdürü ${i + 1}`,
        status: "active",
      })),
    ];

    const email = buildNewsletterEmailContent({
      now: FIXED_DATE,
      protocolMembers,
    });
    const telegram = buildDailyDigestHtml({
      now: FIXED_DATE,
      protocolMembers,
    });

    for (const rendered of [email.html, email.text, telegram]) {
      // Statik protokol rostersi bültende asla görünmez (fazla 30 satır bile değil)
      expect(rendered).not.toContain("Muğla Protokol İzleme");
      expect(rendered).not.toContain("MUĞLA PROTOKOL İZLEME");
      expect(rendered).not.toContain("İzlenen aktif protokol kaydı");
      expect(rendered).not.toContain("440");
      // Eski/yanlış vali kaydı sızmaz
      expect(rendered).not.toContain("İdris Akbıyık");
      expect(rendered).not.toContain("Akbıyık");
    }
  });
});

