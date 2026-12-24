// api/_lib/newsletterMailer.mjs
// Muğla Monitör v2 — KVKK/İYS Uyumlu Otomatik Günlük E-Posta Bülteni Motoru
//
// Hibrit Sağlayıcı Önceliği:
//   1. Resend REST API (RESEND_API_KEY + doğrulanmış RESEND_FROM_EMAIL tanımlıysa)
//   2. Gmail SMTP SSL :465 via nodemailer (SMTP_USER + SMTP_PASS tanımlıysa)
//   3. Hiçbiri yoksa güvenli, hatasız no-op (otonom ajanı asla çökertmez)
//
// Veri Hijyeni:
//   • `telegramDigestFormatter.mjs` katmanını doğrudan paylaşır:
//     ham Markdown (`##`, `**`, `__`, `- `), kelime ortasından kesme, dahili motor jargonu
//     veya eski/yanlış vali kayıtları ASLA e-postaya yansımaz.
//   • Abonenin seçtiği ilçeler tam Muğla bülteninin üstünde zümrüt vurgu şeridiyle öne çıkar.
//   • Alt bilgide mevcut `?newsletter_unsubscribe=<token>` 1-tık KVKK/İYS çıkış bağlantısı
//     ve RFC 8058 `List-Unsubscribe` başlıkları yer alır.

import {
  ALERT_RECENCY_FIELDS,
  DIGEST_COMMUNITY_FOOTER,
  buildBugunSokagaCikamadanItems,
  buildDunMuğlaItems,
  buildYarinVeYaklasanlarItems,
  escapeTelegramHtml,
  extractCitizenMonitorItems,
  extractStructuredAlerts,
  filterCitizenProtocolMembers,
  filterRowsByFreshness,
  formatMarkdownToTelegramHtml,
  formatTurkishDateHeader,
  getFreshnessCutoffIso,
  getIstanbulDateKey,
  renderSourceLink,
  resolveActiveMuglaProtocol,
  sanitizeDailySummaryAgainstAlerts,
  sanitizePublicSiteUrl,
  selectPrimaryAiSummary,
  sortRowsByRecency,
  stripMarkdownPlain,
  truncateAtBoundary,
} from "./telegramDigestFormatter.mjs";
import {
  buildMediaDigest,
  renderMediaDigestHtml,
  renderMediaDigestSectionsHtml,
  renderMediaDigestSectionsText,
  renderMediaDigestText,
} from "../../scripts/mediaDigestEngine.mjs";
import { isEmergencyText } from "../../scripts/mediaWatchlist.mjs";

export const NEWSLETTER_SUBJECT = "Muğla Monitör — Günlük Şehir Bülteni";
export const NEWSLETTER_DEDUP_CACHE_KEY = "newsletter_digest_last_sent";
const EMAIL_BATCH_LIMIT = 200;
const EMAIL_ADDRESS_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
// E-posta uyarı kartındaki ayrı başlık/açıklama alanlarının kelime sınırı üst limitleri
// (extractStructuredAlerts ile aynı) — aşırı uzun DB satırları kartı şişiremez.
const EMAIL_CARD_TITLE_MAX_LENGTH = 120;
const EMAIL_CARD_DESCRIPTION_MAX_LENGTH = 260;

const inMemoryNewsletterSentDates = new Set();

export function resetNewsletterDigestMemoryGuard() {
  inMemoryNewsletterSentDates.clear();
}

function cleanEnvValue(raw) {
  if (typeof raw !== "string") return "";
  return raw.replace(/[\r\n\t]+/g, "").trim();
}

function redactSecret(message, secrets = []) {
  let safe = String(message ?? "Bilinmeyen hata");
  for (const s of secrets) {
    if (typeof s === "string" && s.length >= 4) {
      safe = safe.split(s).join("[REDACTED]");
    }
  }
  return safe;
}

function normalizeDistrictKey(name) {
  return String(name ?? "")
    .toLocaleLowerCase("tr-TR")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/ı/g, "i")
    .trim();
}

/**
 * Hibrit e-posta sağlayıcısını ortam değişkenlerinden çözer:
 * 1) `RESEND_API_KEY` + geçerli `RESEND_FROM_EMAIL` varsa -> Resend REST API
 * 2) Aksi halde `SMTP_USER` + `SMTP_PASS` varsa -> Gmail SMTP (`smtp.gmail.com:465` SSL)
 * 3) Aksi halde `null` (güvenli atlama).
 */
export function resolveEmailProvider(env = process.env) {
  const resendApiKey = cleanEnvValue(env?.RESEND_API_KEY);
  const resendFromEmail = cleanEnvValue(env?.RESEND_FROM_EMAIL);

  if (resendApiKey && resendFromEmail && resendFromEmail.includes("@")) {
    return {
      provider: "resend",
      apiKey: resendApiKey,
      from: resendFromEmail.includes("<")
        ? resendFromEmail
        : `Muğla Monitör <${resendFromEmail}>`,
    };
  }

  const smtpUser = cleanEnvValue(env?.SMTP_USER);
  const smtpPass = cleanEnvValue(env?.SMTP_PASS);
  const smtpFromRaw = cleanEnvValue(env?.SMTP_FROM_EMAIL || env?.NEWSLETTER_FROM_EMAIL);

  if (smtpUser && smtpPass) {
    const from =
      smtpFromRaw && smtpFromRaw.includes("@")
        ? smtpFromRaw.includes("<")
          ? smtpFromRaw
          : `Muğla Monitör <${smtpFromRaw}>`
        : `Muğla Monitör <${smtpUser}>`;

    return {
      provider: "smtp",
      host: "smtp.gmail.com",
      port: 465,
      secure: true,
      user: smtpUser,
      pass: smtpPass,
      from,
    };
  }

  return null;
}

/**
 * Mevcut KVKK/İYS 1-tık abonelik çıkış bağlantısını üretir (`NewsletterActionBanner` -> `unsubscribe_newsletter` RPC).
 */
export function buildUnsubscribeUrl(siteUrl, unsubscribeToken) {
  const safeBase = sanitizePublicSiteUrl(siteUrl);
  const token = typeof unsubscribeToken === "string" ? unsubscribeToken.trim() : "";
  if (token) {
    return `${safeBase}/?newsletter_unsubscribe=${encodeURIComponent(token)}`;
  }
  return `${safeBase}/?newsletter_manage=1`;
}

/**
 * Temiz Telegram-uyumlu özet HTML'ini (`<b>`, `<i>`, `• `, satır sonları) koyu/zümrüt e-posta
 * paragraf/başlık/liste bloklarına çevirir; ham Markdown kesinlikle içermez.
 */
function renderSummaryBlocksForEmail(rawSummary) {
  const cleanHtml = formatMarkdownToTelegramHtml(rawSummary, 760);
  if (!cleanHtml) return { html: "", plain: "" };

  const lines = cleanHtml.split("\n");
  const htmlParts = [];
  const plainParts = [];
  let openList = false;

  const closeList = () => {
    if (openList) {
      htmlParts.push(`</ul>`);
      openList = false;
    }
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      closeList();
      continue;
    }

    // Tamamı kalın başlık satırı (`<b>...</b>`)
    const headingMatch = line.match(/^<b>([^<]+)<\/b>$/);
    if (headingMatch) {
      closeList();
      htmlParts.push(
        `<h3 style="margin:14px 0 6px;font-size:13px;font-weight:700;letter-spacing:0.3px;color:#34d399;text-transform:uppercase;">${headingMatch[1]}</h3>`
      );
      plainParts.push(`\n${stripMarkdownPlain(headingMatch[1])}`);
      continue;
    }

    // Madde satırı (`• ...`)
    if (line.startsWith("• ")) {
      if (!openList) {
        htmlParts.push(`<ul style="margin:6px 0 12px;padding-left:18px;color:#e2e8f0;">`);
        openList = true;
      }
      const itemHtml = line.slice(2).trim();
      htmlParts.push(
        `<li style="margin:0 0 6px;font-size:14px;line-height:1.6;color:#e2e8f0;">${itemHtml}</li>`
      );
      plainParts.push(`• ${itemHtml.replace(/<[^>]+>/g, "")}`);
      continue;
    }

    closeList();
    htmlParts.push(
      `<p style="margin:0 0 10px;font-size:14px;line-height:1.65;color:#e2e8f0;">${line}</p>`
    );
    plainParts.push(line.replace(/<[^>]+>/g, ""));
  }

  closeList();
  return {
    html: htmlParts.join("\n"),
    plain: plainParts.join("\n").trim(),
  };
}

function severityBadgeColors(severity) {
  if (severity === "critical") {
    return { bg: "#3b1116", border: "#ef4444", text: "#fca5a5" };
  }
  if (severity === "high") {
    return { bg: "#33200a", border: "#f59e0b", text: "#fcd34d" };
  }
  return { bg: "#29230b", border: "#eab308", text: "#fde047" };
}

/**
 * E-posta tek-bullet satırını HTML table row olarak render eder.
 * sourceUrl geçerli bir http:/https: ise "— Kaynak ↗" bağlantısı eklenir.
 */
function renderEmailBullet(text, sourceUrl) {
  const sourceHtml = sourceUrl
    ? ` <span style="color:#94a3b8;font-style:italic;">— <a href="${escapeTelegramHtml(sourceUrl)}" style="color:#34d399;text-decoration:underline;">Kaynak ↗</a></span>`
    : "";
  return `<tr><td style="padding:6px 10px;font-size:13px;line-height:1.5;color:#cbd5e1;">• ${text}${sourceHtml}</td></tr>`;
}

function buildSectionEmailHtml(title, emoji, items) {
  if (items.length === 0) return "";
  return `
    <tr>
      <td style="padding:16px 24px 4px;">
        <h2 style="margin:0 0 10px;font-size:15px;font-weight:700;color:#f8fafc;border-left:3px solid #10b981;padding-left:10px;">
          ${emoji} ${title}
        </h2>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
          ${items.map((item) => renderEmailBullet(item.text, item.sourceUrl)).join("")}
        </table>
      </td>
    </tr>`;
}

function buildDunMuğlaEmailHtml(items) {
  return buildSectionEmailHtml("Dün Muğla'da", "📰", items);
}

function buildBugunSokagaCikamadanEmailHtml(items) {
  return buildSectionEmailHtml("Bugün Sokağa Çıkmadan", "📍", items);
}

function buildYarinVeYaklasanlarEmailHtml(items) {
  return buildSectionEmailHtml("Yarın ve Yaklaşanlar", "🔮", items);
}

/**
 * Bülten içeriğindeki (html + text) doğrulanmış, anlamlı öğe sayısını sayar.
 * Quality gate için kullanılır (taste.md §3).
 * Kriter: öğe metni ≥15 karakter VE (sourceUrl varsa geçerli http/https) VE yasaklı telemetri kalıbı YOK.
 */
export function countVerifiedDigestItems(emailContent) {
  const bannedPatterns = [
    /ortalama duygu/i,
    /baseline\s*~?\s*[\d.,]+\s*\/?\s*(?:sa|saat)/i,
    /[×x]\s*[\d.,]+\s*art[iı][şs]/i,
    /\bspike[ _-]?scan(?:ner)?\b/i,
    /\bşehir\s+nabz[ıi]\b/i,
    /\bani\s+yo[ğg]unluk\s+s[ıi][çc]ramas[ıi]/i,
    /\bprotocol\s+change:/i,
    /\bprotokol\s+değişikliği\b/i,
    /\bDEMO\b/i,
    /\bgenel\b(?=\s*:)/i, // "Genel:" gibi ham kategori etiketi
    /\b\d+\s+(?:kayıt|sinyal|gönderi|gelişme|başlık)\s+(?:işlendi|incelendi|analiz\s+edildi)/i,
    /\bolumlu\s+\d+\s*\/\s*olumsuz\s+\d+\s*\/\s*n[oö]tr\s+\d+/i,
  ];

  function isBanned(text) {
    return bannedPatterns.some((re) => re.test(text));
  }

  function hasValidSourceUrl(text) {
    // sourceUrl varsa (Kaynak ↗ linki) geçerli mi kontrol et
    const urlMatch = text.match(/href=["'](https?:\/\/[^"']+)["']/i);
    if (!urlMatch) return false;
    try {
      const u = new URL(urlMatch[1]);
      return u.protocol === "http:" || u.protocol === "https:";
    } catch {
      return false;
    }
  }

  // Hem HTML hem text versiyonundan öğe metinlerini çıkar
  const combinedText = (emailContent.html || "") + "\n" + (emailContent.text || "");
  let count = 0;

  // Bullet maddelerini ara (• veya - ile başlayan satırlar)
  const bulletLines = combinedText.split("\n").filter((line) => {
    const trimmed = line.trim();
    return /^[•\-\*]/.test(trimmed) || /^<li[^>]*>/.test(trimmed) || /^•\s/.test(trimmed);
  });

  for (const line of bulletLines) {
    // HTML etiketlerini temizle
    const cleanText = line.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (cleanText.length < 15) continue;
    if (isBanned(cleanText)) continue;
    // Source URL kontrolü: ya link varsa geçerli olmalı, yoksa da say (RSS fallback olabilir)
    const hasSource = /Kaynak\s*↗|href=["']https?:\/\//i.test(line);
    if (hasSource && !hasValidSourceUrl(line)) continue;
    count += 1;
  }

  // Ayrıca Günün Özeti bölümündeki anlamlı paragrafları da say (bullet yoksa)
  if (count === 0) {
    const summarySection = combinedText.split(/Günün Özeti|GÜNÜN ÖZETİ/i)[1];
    if (summarySection) {
      const paras = summarySection
        .split(/<\/p>|\n\n|\.\s+/)
        .map((p) => p.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim())
        .filter((p) => p.length >= 20 && !isBanned(p));
      count = Math.min(paras.length, 3);
    }
  }

  return count;
}

/**
 * Koyu/zümrüt (dark/emerald) mobil uyumlu Türkçe HTML günlük bülten + düz metin sürümünü üretir.
 * Abonenin seçtiği ilçeler varsa tam Muğla bülteninin üstünde vurgulanır.
 */
export function buildNewsletterEmailContent({
  dateHeader,
  now = new Date(),
  monitorData = [],
  alerts = [],
  protocolMembers = [],
  protocolChanges = [],
  aiSummaries = [],
  socialPosts = [],
  mediaItems = [],
  mediaMode = false,
  subscriberDistricts = [],
  unsubscribeToken = "",
  siteUrl,
} = {}) {
  const resolvedDateHeader =
    typeof dateHeader === "string" && dateHeader.trim()
      ? dateHeader.trim()
      : formatTurkishDateHeader(now);
  const safeSiteUrl = sanitizePublicSiteUrl(siteUrl);
  const unsubscribeUrl = buildUnsubscribeUrl(safeSiteUrl, unsubscribeToken);

  // Veri tazeliği: yalnızca son 48 saat içindeki kayıtlar e-posta bültenine girer.
  // Uyarılarda önce olayın GERÇEK yayın/olay tarihi değerlendirilir; aylar önce yayınlanıp
  // yeni ingest edilen arşiv haberleri (örn. yaz yangını) `created_at` tazeliğine rağmen elenir.
  // Ardından en yeni-önce sıralanır; böylece 6 uyarı sınırı yeni kabul edilen uyarıları eler değil.
  const freshAlerts = sortRowsByRecency(
    filterRowsByFreshness(alerts, ALERT_RECENCY_FIELDS, now),
    ALERT_RECENCY_FIELDS
  );
  const freshMonitorData = filterRowsByFreshness(monitorData, ["created_at", "updated_at"], now);
  const freshAiSummaries = filterRowsByFreshness(aiSummaries, ["generated_at", "created_at", "date"], now);

  const selectedDistricts = Array.isArray(subscriberDistricts)
    ? subscriberDistricts.map((d) => String(d || "").trim()).filter(Boolean)
    : [];
  const selectedDistrictSet = new Set(selectedDistricts.map(normalizeDistrictKey));
  const hasSelectedDistricts = selectedDistrictSet.size > 0;

  const rawSummary = sanitizeDailySummaryAgainstAlerts(
    selectPrimaryAiSummary(freshAiSummaries),
    freshAlerts
  );
  const summaryRendered = renderSummaryBlocksForEmail(rawSummary);

  const allAlerts = extractStructuredAlerts(freshAlerts, 6);
  // Seçili ilçelere ait uyarıları üst sıraya al ama tam Muğla görünümünü koru
  const sortedAlerts = hasSelectedDistricts
    ? [
        ...allAlerts.filter((a) => selectedDistrictSet.has(normalizeDistrictKey(a.district))),
        ...allAlerts.filter((a) => !selectedDistrictSet.has(normalizeDistrictKey(a.district))),
      ]
    : allAlerts;

  const monitorItems = extractCitizenMonitorItems(freshMonitorData, 6);
  const { activeMembers, governor, mayor } = resolveActiveMuglaProtocol(protocolMembers);
  const citizenProtocolMembers = filterCitizenProtocolMembers(protocolMembers);

  // Dün · Bugün · Yarın section items
  // sharedTitles iki bölümde de aynı haberin tekrarlanmasını engeller
  const sharedTitles = new Set();
  const dunItems = buildDunMuğlaItems(freshMonitorData, freshAlerts, now, sharedTitles);
  const bugunItems = buildBugunSokagaCikamadanItems(freshAlerts, protocolMembers, protocolChanges, freshAiSummaries, freshMonitorData, now, sharedTitles);
  const varinItems = buildYarinVeYaklasanlarItems(freshAlerts, freshMonitorData, now);

  // 4-bölümlük medya izleme bülteni: social_posts/monitor_data/alerts/protocol_changes
  // bir araya getirilir, deterministik olarak kümelenir ve 4 bölüme yazılır.
  // socialPosts boşsa ve mediaMode açılmadısa mevcut Dün/Bugün/Yarın akışı korunur.
  const socialPostsList = Array.isArray(socialPosts) ? socialPosts : [];
  const mediaItemsList = Array.isArray(mediaItems) ? mediaItems : [];
  const useMediaDigest = mediaMode === true || socialPostsList.length > 0 || mediaItemsList.length > 0;
  let mediaDigest = null;
  if (useMediaDigest) {
    try {
      mediaDigest = buildMediaDigest({
        socialPosts: socialPostsList,
        mediaItems: mediaItemsList,
        monitorData: freshMonitorData,
        alerts: freshAlerts,
        protocolChanges,
        now,
        siteUrl: safeSiteUrl,
      });
    } catch (error) {
      // Kirli/bozuk girdi bülteni durdurmasın: legacy akışa düşülür.
      console.warn("[Bülten] Medya bülteni oluşturulamadı, legacy akışa düşülüyor");
      mediaDigest = null;
    }
  }

  // Google Alerts / Talkwalker tarzı düz akış: tek beyaz e-posta, bölüm başlığı yok.
  if (mediaDigest) {
    return {
      subject: NEWSLETTER_SUBJECT,
      html: renderMediaDigestHtml(mediaDigest, {
        now,
        siteUrl: safeSiteUrl,
        unsubscribeUrl,
      }),
      text: renderMediaDigestText(mediaDigest, { now, siteUrl: safeSiteUrl }),
      counts: mediaDigest.counts,
    };
  }

  const scopeLabel = hasSelectedDistricts
    ? `Öncelikli İlçeler: ${selectedDistricts.join(" · ")}`
    : "";

  const highlightedAlerts = hasSelectedDistricts
    ? sortedAlerts.filter((a) => selectedDistrictSet.has(normalizeDistrictKey(a.district)))
    : [];
  const highlightedMonitor = hasSelectedDistricts
    ? monitorItems.filter((m) =>
        selectedDistrictSet.has(normalizeDistrictKey(m.district || m.rawDistrict))
      )
    : [];

  // Seçili ilçe vurgu şeridi
  const districtHighlightSection = hasSelectedDistricts
    ? `
      <tr>
        <td style="padding:16px 24px 0;">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#08241d;border:1px solid #10b981;border-radius:10px;">
            <tr>
              <td style="padding:14px 16px;">
                <div style="font-size:11px;font-weight:700;letter-spacing:1.2px;text-transform:uppercase;color:#34d399;margin-bottom:6px;">
                  Seçili İlçeleriniz Öne Çıkanlar
                </div>
                <div style="font-size:13px;line-height:1.5;color:#ecfdf5;margin-bottom:${highlightedAlerts.length > 0 || highlightedMonitor.length > 0 ? "8px" : "0"};">
                  ${selectedDistricts
                    .map(
                      (d) =>
                        `<span style="display:inline-block;margin:2px 6px 2px 0;padding:3px 9px;border-radius:6px;background:#064e3b;border:1px solid #10b981;color:#a7f3d0;font-size:12px;font-weight:600;">${escapeTelegramHtml(d)} <span style="font-size:9px;opacity:0.7;">SEÇİLİ İLÇE</span></span>`
                    )
                    .join("")}
                </div>
                ${
                  highlightedAlerts.length > 0
                    ? `<div style="font-size:12px;color:#d1fae5;line-height:1.5;">Seçili ilçelerinizde <strong>${highlightedAlerts.length}</strong> güncel uyarı aşağıda öncelikli olarak işaretlendi.</div>`
                    : highlightedMonitor.length > 0
                      ? `<div style="font-size:12px;color:#d1fae5;line-height:1.5;">Seçili ilçelerinize ait güncel başlıklar aşağıda zümrüt etiketle vurgulanmıştır.</div>`
                      : `<div style="font-size:12px;color:#a7f3d0;line-height:1.5;">Seçili ilçelerinizde kayıtlı acil bir uyarı bulunmuyor; tüm Muğla özeti aşağıdadır.</div>`
                }
              </td>
            </tr>
          </table>
        </td>
      </tr>`
    : "";

  // Günün Özeti bölümü
  const summarySection = summaryRendered.html
    ? `
      <tr>
        <td style="padding:20px 24px 4px;">
          <h2 style="margin:0 0 10px;font-size:15px;font-weight:700;color:#f8fafc;border-left:3px solid #10b981;padding-left:10px;">
            Günün Özeti
          </h2>
          ${summaryRendered.html}
        </td>
      </tr>`
    : "";

  // Güncel Uyarılar bölümü
  const alertRowsHtml =
    sortedAlerts.length > 0
      ? sortedAlerts
          .map((item) => {
            const colors = severityBadgeColors(item.severity);
            const isFocus =
              hasSelectedDistricts && selectedDistrictSet.has(normalizeDistrictKey(item.district));
            const focusBadge = isFocus
              ? `<span style="display:inline-block;margin-left:6px;padding:1px 6px;border-radius:4px;background:#064e3b;border:1px solid #10b981;color:#6ee7b7;font-size:10px;font-weight:700;letter-spacing:0.4px;vertical-align:middle;">SEÇİLİ İLÇE</span>`
              : "";
            const sourcePart = item.sourceLabel
              ? ` <span style="color:#94a3b8;font-style:italic;">— ${escapeTelegramHtml(item.sourceLabel)}</span>`
              : "";
            // Başlık ve açıklama asla tek cümlede birleşmez; başlık rozetten sonra, açıklama alt satırda.
            // Her iki alan da kelime sınırında sınırlanır (aşırı uzun DB satırı kartı şişiremez).
            const titleText = truncateAtBoundary(
              String(item.title || item.headline || ""),
              EMAIL_CARD_TITLE_MAX_LENGTH,
              { preferSentence: false }
            );
            const cardTitle = escapeTelegramHtml(titleText);
            const cardDescription =
              typeof item.description === "string" &&
              item.description.trim() &&
              item.description !== item.title
                ? escapeTelegramHtml(
                    truncateAtBoundary(item.description, EMAIL_CARD_DESCRIPTION_MAX_LENGTH, {
                      preferSentence: false,
                    })
                  )
                : "";
            return `
              <tr>
                <td style="padding:10px 12px;background:${isFocus ? "#0b221c" : "#111b29"};border:1px solid ${isFocus ? "#10b981" : "#1e293b"};border-radius:8px;">
                  <div style="font-size:13px;line-height:1.55;color:#f1f5f9;">
                    <span style="display:inline-block;padding:1px 7px;border-radius:4px;background:${colors.bg};border:1px solid ${colors.border};color:${colors.text};font-size:11px;font-weight:700;margin-right:6px;">${item.icon} ${escapeTelegramHtml(item.district)}</span>${focusBadge}${sourcePart}
                    <div style="display:block;margin-top:4px;">${cardTitle}</div>
                  </div>
                  ${cardDescription ? `<div style="font-size:12px;line-height:1.5;color:#cbd5e1;margin-top:4px;">${cardDescription}</div>` : ""}
                </td>
              </tr>
              <tr><td style="height:8px;font-size:0;line-height:0;">&nbsp;</td></tr>`;
          })
          .join("")
      : `
        <tr>
          <td style="padding:12px 14px;background:#0b221c;border:1px solid #065f46;border-radius:8px;font-size:13px;color:#a7f3d0;">
            ✅ Kayıtlı kritik şehir uyarısı bulunmuyor.
          </td>
        </tr>`;

  const alertsSection = `
    <tr>
      <td style="padding:18px 24px 4px;">
        <h2 style="margin:0 0 10px;font-size:15px;font-weight:700;color:#f8fafc;border-left:3px solid #10b981;padding-left:10px;">
          Güncel Uyarılar (${sortedAlerts.length})
        </h2>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
          ${alertRowsHtml}
        </table>
      </td>
    </tr>`;

  // Öne Çıkan Şehir Gelişmeleri bölümü (boş sektör sayımı yerine gerçek doğrulanmış başlıklar)
  const monitorSection =
    monitorItems.length > 0
      ? `
        <tr>
          <td style="padding:16px 24px 4px;">
            <h2 style="margin:0 0 10px;font-size:15px;font-weight:700;color:#f8fafc;border-left:3px solid #10b981;padding-left:10px;">
              Öne Çıkan Şehir Gelişmeleri
            </h2>
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;">
              ${monitorItems
                .map((item) => {
                  const isFocus =
                    hasSelectedDistricts &&
                    selectedDistrictSet.has(normalizeDistrictKey(item.district || item.rawDistrict));
                  const districtSuffix = item.district ? ` (${item.district})` : "";
                  return `
                    <tr>
                      <td style="padding:9px 10px;border-bottom:1px solid #1e293b;font-size:13px;line-height:1.5;color:#cbd5e1;background:${isFocus ? "#0a1f1a" : "transparent"};">
                        <strong style="color:${isFocus ? "#34d399" : "#f1f5f9"};">${escapeTelegramHtml(item.label)}${escapeTelegramHtml(districtSuffix)}:</strong>
                        ${escapeTelegramHtml(item.snippet)}
                      </td>
                    </tr>`;
                })
                .join("")}
            </table>
          </td>
        </tr>`
      : "";

  // Muğla Protokol İzleme bölümü kaldırıldı — sadece gerçek senior rol değişikliği
  // olduğunda "Bugün Sokağa Çıkmadan" bölümünde citizen-relevant öğe olarak görünür.
  const hasProtocol = false;
  const activeProtocolCount = 0;
  const protocolSection = "";

  const html = `<!doctype html>
<html lang="tr">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <meta name="color-scheme" content="dark" />
    <title>${escapeTelegramHtml(NEWSLETTER_SUBJECT)}</title>
  </head>
  <body style="margin:0;padding:0;background-color:#090d12;color:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#090d12;padding:20px 10px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:620px;background-color:#0f1722;border:1px solid #1e293b;border-radius:14px;overflow:hidden;">
            <!-- Başlık -->
            <tr>
              <td style="background-color:#0c1a16;border-bottom:1px solid #134e4a;padding:22px 24px;">
                <div style="font-size:11px;font-weight:700;letter-spacing:2px;text-transform:uppercase;color:#34d399;">
                  MUĞLA MONİTÖR
                </div>
                <h1 style="margin:6px 0 4px;font-size:22px;line-height:1.25;font-weight:800;color:#ffffff;">
                  Günlük Şehir Bülteni
                </h1>
                <div style="font-size:13px;color:#94a3b8;">
                  ${escapeTelegramHtml(resolvedDateHeader)}${scopeLabel ? ` · ${escapeTelegramHtml(scopeLabel)}` : ""}
                </div>
              </td>
            </tr>

            ${districtHighlightSection}
            ${mediaDigest
              ? renderMediaDigestSectionsHtml(mediaDigest, {
                  now,
                  siteUrl: safeSiteUrl,
                  maxPerSection: 5,
                })
              : `${buildDunMuğlaEmailHtml(dunItems)}
            ${buildBugunSokagaCikamadanEmailHtml(bugunItems)}
            ${buildYarinVeYaklasanlarEmailHtml(varinItems)}`}

            <!-- Topluluk & Organik Paylaşım Daveti (ortak DIGEST_COMMUNITY_FOOTER, kaçışlanmış) -->
            <tr>
              <td style="padding:16px 24px 0;">
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#08241d;border:1px solid #10b981;border-radius:10px;">
                  <tr>
                    <td style="padding:12px 16px;font-size:13px;line-height:1.6;color:#d1fae5;">
                      ${escapeTelegramHtml(DIGEST_COMMUNITY_FOOTER)}
                    </td>
                  </tr>
                </table>
              </td>
            </tr>

            <!-- Canlı Panel CTA -->
            <tr>
              <td align="center" style="padding:22px 24px 24px;">
                <a href="${escapeTelegramHtml(safeSiteUrl)}" style="display:inline-block;background-color:#10b981;color:#052e16;font-size:14px;font-weight:700;text-decoration:none;padding:12px 24px;border-radius:8px;">
                  Muğla Monitör Canlı Paneli Aç
                </a>
              </td>
            </tr>

            <!-- KVKK / İYS 1-Tık Çıkış Alt Bilgisi -->
            <tr>
              <td style="background-color:#0b111a;border-top:1px solid #1e293b;padding:18px 24px;text-align:center;">
                <p style="margin:0 0 8px;font-size:12px;line-height:1.5;color:#94a3b8;">
                  Bu günlük bülteni Muğla Monitör üzerinden verdiğiniz KVKK/İYS açık rızanız kapsamında alıyorsunuz.
                </p>
                <a href="${escapeTelegramHtml(unsubscribeUrl)}" style="display:inline-block;font-size:12px;font-weight:600;color:#34d399;text-decoration:underline;">
                  Tek tıkla abonelikten çık (KVKK / İYS)
                </a>
                <p style="margin:12px 0 0;font-size:11px;color:#64748b;">
                  Muğla Monitör · 13 İlçe Canlı Şehir Takibi
                </p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  const textParts = [
    NEWSLETTER_SUBJECT,
    resolvedDateHeader,
    "",
  ];
  if (mediaDigest) {
    const summaryPlain = summaryRendered.plain ? summaryRendered.plain : "";
    textParts.push(
      ...(summaryPlain ? ["GÜNÜN ÖZETİ", summaryPlain, ""] : [])
    );
    textParts.push(renderMediaDigestSectionsText(mediaDigest, { now, siteUrl: safeSiteUrl, maxPerSection: 5 }));
  } else {
    if (dunItems.length > 0) {
      textParts.push("DÜN MUĞLA'DA");
      for (const item of dunItems) {
        const src = item.sourceUrl ? ` — ${item.sourceUrl}` : "";
        textParts.push(`- ${item.text}${src}`);
      }
      textParts.push("");
    }
    if (bugunItems.length > 0) {
      textParts.push("BÜĞÜN SOKAĞA ÇIKAMADAN");
      for (const item of bugunItems) {
        const src = item.sourceUrl ? ` — ${item.sourceUrl}` : "";
        textParts.push(`- ${item.text}${src}`);
      }
      textParts.push("");
    }
    if (varinItems.length > 0) {
      textParts.push("YARIN VE YAKLASANLAR");
      for (const item of varinItems) {
        const src = item.sourceUrl ? ` — ${item.sourceUrl}` : "";
        textParts.push(`- ${item.text}${src}`);
      }
      textParts.push("");
    }
  }
  textParts.push(
    `Canlı Panel: ${safeSiteUrl}`,
    `Tek tıkla abonelikten çık (KVKK/İYS): ${unsubscribeUrl}`
  );
  textParts.push(
    "",
    DIGEST_COMMUNITY_FOOTER.replace(/<[^>]+>/g, "")
  );

  return {
    subject: NEWSLETTER_SUBJECT,
    html,
    text: textParts.join("\n").trim(),
    unsubscribeUrl,
    counts: {
      alerts: sortedAlerts.length,
      monitorItems: monitorItems.length,
      activeProtocol: activeProtocolCount,
      mediaItems: mediaDigest?.counts?.total ?? 0,
      mediaDuplicatesMerged: mediaDigest?.counts?.duplicatesMerged ?? 0,
      mediaSources: mediaDigest?.counts?.sources ?? 0,
    },
  };
}

function normalizeSubscriberRows(rows) {
  const seen = new Set();
  const normalized = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    const email = typeof row?.email === "string" ? row.email.trim().toLowerCase() : "";
    if (!email || email.length > 254 || !EMAIL_ADDRESS_RE.test(email)) continue;
    if (seen.has(email)) continue;
    seen.add(email);

    const districts = Array.isArray(row?.districts)
      ? row.districts.map((d) => String(d || "").trim()).filter(Boolean)
      : [];
    const unsubscribeToken =
      typeof row?.unsubscribe_token === "string" ? row.unsubscribe_token.trim() : "";

    normalized.push({
      email,
      districts,
      unsubscribe_token: unsubscribeToken,
    });
    if (normalized.length >= EMAIL_BATCH_LIMIT) break;
  }
  return normalized;
}

/**
 * Aktif ve doğrulanmış bülten abonelerini Supabase'den çeker:
 * 1) Öncelikle KVKK/İYS çift onaylı şemayı (`status=eq.active`) sorgular.
 * 2) Tablo eski kullanıcı-bağlı şemadaysa (`status` sütunu yoksa) otomatik olarak `subscribed=eq.true` yedeğine geçer.
 */
export async function fetchActiveNewsletterSubscribers(selectTable) {
  const primaryRes = await selectTable(
    "newsletter_subscribers",
    `select=email,districts,unsubscribe_token,status,verified_at&status=eq.active&limit=${EMAIL_BATCH_LIMIT}`
  );

  if (!primaryRes?.error && Array.isArray(primaryRes?.data)) {
    return {
      subscribers: normalizeSubscriberRows(primaryRes.data),
      schema: "kvkk_double_opt_in",
    };
  }

  // Eski kullanıcı-bağlı abonelik şeması (subscribed=true) için otomatik geri dönüş
  const legacyRes = await selectTable(
    "newsletter_subscribers",
    `select=email,subscribed,preferred_language&subscribed=eq.true&limit=${EMAIL_BATCH_LIMIT}`
  );

  if (!legacyRes?.error && Array.isArray(legacyRes?.data)) {
    return {
      subscribers: normalizeSubscriberRows(legacyRes.data),
      schema: "authenticated_toggle",
    };
  }

  return {
    subscribers: [],
    schema: "unavailable",
    error: primaryRes?.error || legacyRes?.error || "newsletter_subscribers_query_failed",
  };
}

/**
 * Tek bir e-postayı seçili sağlayıcı üzerinden gönderir (Resend REST API veya nodemailer Gmail SMTP SSL :465).
 */
export async function sendEmailViaProvider({
  providerConfig,
  to,
  subject,
  html,
  text,
  unsubscribeUrl,
  fetchImpl = globalThis.fetch,
  smtpTransporter = null,
  createTransport = null,
}) {
  if (!providerConfig) {
    return { ok: false, provider: "none", error: "email_provider_not_configured" };
  }

  const headers = {};
  if (typeof unsubscribeUrl === "string" && /^https?:\/\//i.test(unsubscribeUrl)) {
    headers["List-Unsubscribe"] = `<${unsubscribeUrl}>`;
    headers["List-Unsubscribe-Post"] = "List-Unsubscribe=One-Click";
  }

  if (providerConfig.provider === "resend") {
    try {
      const response = await fetchImpl("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${providerConfig.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: providerConfig.from,
          to: [to],
          subject,
          html,
          text,
          ...(Object.keys(headers).length > 0 ? { headers } : {}),
        }),
        signal: AbortSignal.timeout(10000),
      });

      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        const detail = payload?.message || payload?.error || `HTTP ${response.status}`;
        return {
          ok: false,
          provider: "resend",
          error: redactSecret(detail, [providerConfig.apiKey]),
        };
      }

      return {
        ok: true,
        provider: "resend",
        messageId: typeof payload?.id === "string" ? payload.id : null,
      };
    } catch (err) {
      return {
        ok: false,
        provider: "resend",
        error: redactSecret(err instanceof Error ? err.message : String(err), [
          providerConfig.apiKey,
        ]),
      };
    }
  }

  // Gmail SMTP (smtp.gmail.com:465 SSL) via nodemailer
  let ownTransport = false;
  let transporter = smtpTransporter;
  try {
    if (!transporter) {
      let factory = createTransport;
      if (!factory) {
        const mod = await import("nodemailer");
        const nm = mod.default || mod;
        factory = nm.createTransport.bind(nm);
      }
      transporter = factory({
        host: providerConfig.host || "smtp.gmail.com",
        port: providerConfig.port || 465,
        secure: providerConfig.secure !== false,
        auth: {
          user: providerConfig.user,
          pass: providerConfig.pass,
        },
      });
      ownTransport = true;
    }

    const info = await transporter.sendMail({
      from: providerConfig.from,
      to,
      subject,
      html,
      text,
      ...(Object.keys(headers).length > 0 ? { headers } : {}),
    });

    return {
      ok: true,
      provider: "smtp",
      messageId: typeof info?.messageId === "string" ? info.messageId : null,
    };
  } catch (err) {
    return {
      ok: false,
      provider: "smtp",
      error: redactSecret(err instanceof Error ? err.message : String(err), [
        providerConfig.pass,
      ]),
    };
  } finally {
    if (ownTransport && transporter && typeof transporter.close === "function") {
      try {
        transporter.close();
      } catch {
        // bağlantı kapatma hatası yok sayılır
      }
    }
  }
}

/**
 * Günlük e-posta bülteni dağıtım orkestratörü:
 * - Hem `scripts/run-autonomous-agent.mjs` hem de `/api/newsletter/send-digest` tarafından kullanılır.
 * - Aynı gün (Europe/Istanbul) içinde çift gönderimi engeller (`live_data_cache` + bellek kilidi).
 * - Sağlayıcı anahtarları yoksa veya 0 aktif abone varsa güvenli, hatasız no-op döner.
 */
export async function dispatchDailyNewsletterDigest({
  selectTable,
  upsertCache,
  env = process.env,
  fetchImpl = globalThis.fetch,
  createTransport = null,
  now = new Date(),
  force = false,
  sourceLabel = "autonomous-agent",
  fallbackMonitorData = [],
  fallbackAlerts = [],
  fallbackProtocolMembers = [],
  fallbackAiSummaries = [],
  fallbackSocialPosts = [],
  logger = console,
  recordWarning = () => {},
} = {}) {
  const todayKey = getIstanbulDateKey(now);
  const providerConfig = resolveEmailProvider(env);

  if (!providerConfig) {
    logger?.log?.(
      "[Bülten] E-posta sağlayıcısı tanımlı değil (RESEND_API_KEY+RESEND_FROM_EMAIL veya SMTP_USER+SMTP_PASS); günlük e-posta bülteni atlanıyor."
    );
    return {
      ok: true,
      attempted: false,
      skipped: true,
      reason: "email_provider_not_configured",
      provider: "none",
      date: todayKey,
      totalSubscribers: 0,
      sent: 0,
      failed: 0,
    };
  }

  try {
    // 1. Günlük çift gönderim kontrolü
    if (!force) {
      if (inMemoryNewsletterSentDates.has(todayKey)) {
        return {
          ok: true,
          attempted: true,
          skipped: true,
          reason: "already_sent_today",
          provider: providerConfig.provider,
          date: todayKey,
          totalSubscribers: 0,
          sent: 0,
          failed: 0,
        };
      }

      try {
        const dedupRes = await selectTable(
          "live_data_cache",
          `select=data,updated_at&data_type=eq.${encodeURIComponent(NEWSLETTER_DEDUP_CACHE_KEY)}&limit=1`
        );
        if (Array.isArray(dedupRes?.data) && dedupRes.data[0]?.data?.date === todayKey) {
          inMemoryNewsletterSentDates.add(todayKey);
          logger?.log?.(
            `[Bülten] Günlük e-posta bülteni bugün (${todayKey}) zaten gönderilmiş; tekrar gönderilmiyor.`
          );
          return {
            ok: true,
            attempted: true,
            skipped: true,
            reason: "already_sent_today",
            provider: providerConfig.provider,
            date: todayKey,
            totalSubscribers: 0,
            sent: 0,
            failed: 0,
          };
        }
      } catch {
        // Dedup önbelleği okunamasa bile devam edilir
      }
    }

    // 2. Aktif / doğrulanmış aboneleri çek
    const subResult = await fetchActiveNewsletterSubscribers(selectTable);
    if (subResult.subscribers.length === 0) {
      logger?.log?.(
        `[Bülten] Aktif e-posta abonesi bulunamadı (şema: ${subResult.schema}); gönderim atlanıyor.`
      );
      return {
        ok: true,
        attempted: true,
        skipped: true,
        reason: "no_active_subscribers",
        provider: providerConfig.provider,
        schema: subResult.schema,
        date: todayKey,
        totalSubscribers: 0,
        sent: 0,
        failed: 0,
      };
    }

    // 3. Güncel bülten verilerini Supabase'den topla (yalnızca son 48 saat)
    const freshnessCutoff = getFreshnessCutoffIso(now);
    const [monitorRes, alertRes, protocolRes, protocolChangeRes, summaryRes, socialRes] =
      await Promise.all([
      selectTable(
        "monitor_data",
        `select=source,district_name,content,sentiment,category,created_at&created_at=gte.${freshnessCutoff}&order=created_at.desc&limit=30`
      ).catch(() => ({ data: [] })),
      selectTable(
        "alert_events",
        `select=*&created_at=gte.${freshnessCutoff}&order=created_at.desc&limit=15`
      ).catch(() => ({
        data: [],
      })),
      selectTable("protocol_members", "select=*&order=updated_at.desc&limit=500").catch(() => ({
        data: [],
      })),
      selectTable("protocol_changes", "select=*&order=updated_at.desc&limit=50").catch(() => ({
        data: [],
      })),
      selectTable(
        "ai_summaries",
        `select=*&generated_at=gte.${freshnessCutoff}&order=date.desc&limit=5`
      ).catch(() => ({ data: [] })),
      selectTable(
        "social_posts",
        `select=id,platform,author,content,sentiment,region,url,keywords_matched,raw_metadata,published_at,collected_at&or=(published_at.gte.${freshnessCutoff},collected_at.gte.${freshnessCutoff})&order=collected_at.desc&limit=100`
      ).catch(() => ({ data: [] })),
    ]);

    const monitorData =
      Array.isArray(monitorRes?.data) && monitorRes.data.length > 0
        ? monitorRes.data
        : fallbackMonitorData;
    const alerts =
      Array.isArray(alertRes?.data) && alertRes.data.length > 0 ? alertRes.data : fallbackAlerts;
    const protocolMembers =
      Array.isArray(protocolRes?.data) && protocolRes.data.length > 0
        ? protocolRes.data
        : fallbackProtocolMembers;
    const protocolChanges =
      Array.isArray(protocolChangeRes?.data) && protocolChangeRes.data.length > 0
        ? protocolChangeRes.data
        : [];
    const aiSummaries =
      Array.isArray(summaryRes?.data) && summaryRes.data.length > 0
        ? summaryRes.data
        : fallbackAiSummaries;
    const socialPosts =
      Array.isArray(socialRes?.data) && socialRes.data.length > 0
        ? socialRes.data
        : fallbackSocialPosts;

    // 4-bölümlük medya modu: sosyal gönderiler varsa veya acil/afet uyarısı
    // varsa e-postayı 4 bölümlük medya izleme bülteniyle yazdır.
    const emergencySignal =
      (Array.isArray(alerts) ? alerts : []).some((alert) =>
        isEmergencyText(`${alert?.title || ""} ${alert?.body || ""} ${alert?.description || ""}`)
      ) ||
      (Array.isArray(monitorData) ? monitorData : []).some((row) =>
        isEmergencyText(`${row?.content || ""} ${row?.source || ""}`)
      );
    const mediaMode = socialPosts.length > 0 || emergencySignal;

    const resolvedSiteUrl = env?.PUBLIC_APP_URL
      ? String(env.PUBLIC_APP_URL)
      : env?.VERCEL_URL
        ? `https://${String(env.VERCEL_URL).replace(/^https?:\/\//i, "")}`
        : undefined;

    // QUALITY GATE: Önce genel bir bülten içeriği oluşturup doğrulanmış öğe sayısını kontrol et
    // (abone spesifik kişiselleştirme öncesi). Eğer < 2 gerçek öğe varsa gönderimi iptal et.
    const qualityCheckContent = buildNewsletterEmailContent({
      now,
      monitorData,
      alerts,
      protocolMembers,
      protocolChanges,
      aiSummaries,
      socialPosts,
      mediaMode,
      subscriberDistricts: [], // genel kontrol için boş
      unsubscribeToken: "",
      siteUrl: resolvedSiteUrl,
    });
    const verifiedItemCount = countVerifiedDigestItems(qualityCheckContent);
    if (verifiedItemCount < 2) {
      const warnMsg = `Quality gate failed: only ${verifiedItemCount} verified item(s) in digest; aborting dispatch.`;
      logger?.warn?.(`[Bülten] ${warnMsg}`);
      recordWarning("E-posta günlük bülten quality gate", warnMsg);
      return {
        ok: true,
        attempted: true,
        skipped: true,
        reason: "quality_gate_failed",
        provider: providerConfig.provider,
        date: todayKey,
        totalSubscribers: subResult.subscribers.length,
        sent: 0,
        failed: 0,
        verifiedItems: verifiedItemCount,
      };
    }

    // SMTP kullanılıyorsa tek bağlantıyı tüm aboneler için paylaş
    let sharedSmtpTransporter = null;
    if (providerConfig.provider === "smtp") {
      let factory = createTransport;
      if (!factory) {
        const mod = await import("nodemailer");
        const nm = mod.default || mod;
        factory = nm.createTransport.bind(nm);
      }
      sharedSmtpTransporter = factory({
        host: providerConfig.host,
        port: providerConfig.port,
        secure: providerConfig.secure,
        auth: {
          user: providerConfig.user,
          pass: providerConfig.pass,
        },
      });
    }

    let sent = 0;
    let failed = 0;
    let lastError = null;

    try {
      for (const subscriber of subResult.subscribers) {
        const emailContent = buildNewsletterEmailContent({
          now,
          monitorData,
          alerts,
          protocolMembers,
          protocolChanges,
          aiSummaries,
          socialPosts,
          mediaMode,
          subscriberDistricts: subscriber.districts,
          unsubscribeToken: subscriber.unsubscribe_token,
          siteUrl: resolvedSiteUrl,
        });

        const delivery = await sendEmailViaProvider({
          providerConfig,
          to: subscriber.email,
          subject: emailContent.subject,
          html: emailContent.html,
          text: emailContent.text,
          unsubscribeUrl: emailContent.unsubscribeUrl,
          fetchImpl,
          smtpTransporter: sharedSmtpTransporter,
          createTransport,
        });

        if (delivery.ok) {
          sent += 1;
        } else {
          failed += 1;
          lastError = delivery.error || "email_send_failed";
        }
      }
    } finally {
      if (sharedSmtpTransporter && typeof sharedSmtpTransporter.close === "function") {
        try {
          sharedSmtpTransporter.close();
        } catch {
          // kapatma hatası yok sayılır
        }
      }
    }

    if (sent > 0) {
      inMemoryNewsletterSentDates.add(todayKey);
      if (typeof upsertCache === "function") {
        try {
          await upsertCache({
            data_type: NEWSLETTER_DEDUP_CACHE_KEY,
            data: {
              date: todayKey,
              sent_at: now.toISOString(),
              provider: providerConfig.provider,
              total_subscribers: subResult.subscribers.length,
              sent,
              failed,
              source: sourceLabel,
            },
            source: "newsletter-digest",
            updated_at: now.toISOString(),
          });
        } catch {
          // Önbellek kaydı başarısız olsa bile gönderim tamamlandı
        }
      }
    }

    if (failed > 0 && lastError) {
      recordWarning(
        "E-posta günlük bülten gönderimi",
        `${sent}/${subResult.subscribers.length} gönderildi, ${failed} başarısız (${providerConfig.provider}): ${lastError}`
      );
    }

    logger?.log?.(
      `[Bülten] Günlük e-posta bülteni tamamlandı (${todayKey}, sağlayıcı: ${providerConfig.provider}, gönderilen: ${sent}/${subResult.subscribers.length}, başarısız: ${failed}).`
    );

    return {
      ok: sent > 0 || failed === 0,
      attempted: true,
      skipped: false,
      provider: providerConfig.provider,
      schema: subResult.schema,
      date: todayKey,
      totalSubscribers: subResult.subscribers.length,
      sent,
      failed,
      ...(lastError ? { error: lastError } : {}),
    };
  } catch (err) {
    const safeMsg = redactSecret(
      err instanceof Error ? err.message : String(err || "Bilinmeyen e-posta hatası"),
      [providerConfig.apiKey, providerConfig.pass]
    );
    recordWarning("E-posta günlük bülten gönderimi", safeMsg);
    logger?.warn?.(`[Bülten] Günlük e-posta bülteni gönderilemedi (kritik değil): ${safeMsg}`);
    return {
      ok: false,
      attempted: true,
      skipped: false,
      provider: providerConfig.provider,
      date: todayKey,
      totalSubscribers: 0,
      sent: 0,
      failed: 0,
      error: safeMsg,
    };
  }
}
