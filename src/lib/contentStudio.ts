// src/lib/contentStudio.ts
// Ücretsiz, tamamı istemci tarafında çalışan İçerik Stüdyosu motoru.
//
// Katman sorumlulukları:
//  1. `buildContentStudioSources` yalnızca Muğla/South-Aegean allowlist'inden
//     geçen, doğrulanmış sosyal gönderileri ve aktif (auto_approved/approved)
//     metrik güncellemelerini içerir. Yabancı deprem/haber metinleri burada elenir.
//  2. Üretim fonksiyonları yalnızca bu kaynaklardan yararlanır; hiçbir sahte
//     istatistik/haber uydurmaz. Boş kaynak kümesi → boş üretim ("" veya []).
//  3. X tweet'leri UTF-16 `.length` ile kesin 280 karaktere sığdırılır.

import {
  contentDedupKey,
  isMicroEarthquake,
  isMuğlaRelevant,
  normalizeMuğlaText,
  stripRepeatedTitleHalf,
} from "@/lib/muglaRelevance";
import { findMetricById } from "@/data/metricRegistry";

export type StudioTone = "calm" | "urgent";

export type StudioSourceKind = "alert" | "social" | "metric";

export type StudioSourceVerification = "verified" | "auto_approved" | "approved";

export interface StudioSource {
  id: string;
  kind: StudioSourceKind;
  title: string;
  summary: string;
  source: string;
  publishedAt: string;
  verification: StudioSourceVerification;
  url?: string;
}

export interface RawAlertEvent {
  id: string | number;
  type?: string | null;
  severity?: string | null;
  title: string;
  body?: string | null;
  source?: string | null;
  created_at?: string | null;
}

export interface RawSocialPost {
  id: string | number;
  platform: string;
  content: string;
  author?: string | null;
  url?: string | null;
  published_at?: string | null;
  verification_status?: string | null;
  verification_score?: number | null;
}

export interface RawMetricProposal {
  id: string | number;
  metric_id: string;
  tab_key?: string | null;
  proposed_value: string;
  previous_value?: string | null;
  unit?: string | null;
  period?: string | null;
  source_name: string;
  source_url?: string | null;
  evidence_excerpt?: string | null;
  status: string;
  detected_at?: string | null;
}

export const TWEET_LIMIT = 280;
export const CAROUSEL_MIN_CARDS = 3;
export const CAROUSEL_MAX_CARDS = 5;
export const MAX_STUDIO_SOURCES = 30;

export const MUGLA_HASHTAGS = Object.freeze([
  "#Muğla",
  "#MuğlaMonitör",
  "#Bodrum",
  "#Marmaris",
  "#Fethiye",
  "#Milas",
  "#Datça",
  "#Dalaman",
  "#Ortaca",
  "#Köyceğiz",
  "#Yatağan",
  "#Ula",
  "#Seydikemer",
  "#Kavaklıdere",
] as const);

export function buildMuglaHashtags(count = 6): string[] {
  const safeCount = Number.isFinite(count) ? Math.max(0, Math.min(Math.trunc(count), MUGLA_HASHTAGS.length)) : 0;
  return MUGLA_HASHTAGS.slice(0, safeCount) as string[];
}

export function normalizeWhitespace(text: string): string {
  return String(text ?? "").replace(/\s+/g, " ").trim();
}

/** Word-boundary truncate with a single ellipsis; never exceeds `max`. */
export function shortText(text: string, max: number): string {
  const value = normalizeWhitespace(text);
  if (!value) return "";
  if (value.length <= max) return value;
  if (max <= 1) return "…";
  const cut = value.slice(0, max - 1);
  const lastSpace = cut.lastIndexOf(" ");
  const base = lastSpace > Math.floor(max * 0.5) ? cut.slice(0, lastSpace) : cut;
  return `${base.replace(/\s+/g, " ").trim()}…`;
}

/** UTF-16 character count (what `tweet.length` and the UI counter show). */
export function characterCount(text: string): number {
  return String(text ?? "").length;
}

export function fitsLimit(text: string, limit = TWEET_LIMIT): boolean {
  return characterCount(text) <= limit;
}

/**
 * Kesin üst sınıra indirger. Türkçe karakterler BMP olduğu için `.length`
 * kullanıcı gözündeki karakter sayısıyla aynıdır; emoji X metinlerinde
 * kullanılmaz (emoji 2 UTF-16 unit üretir).
 */
export function fitToLimit(text: string, limit = TWEET_LIMIT): string {
  const value = normalizeWhitespace(text);
  if (value.length <= limit) return value;
  if (limit <= 1) return "…";
  const budget = limit - 1; // "…" için 1 karakter bırak
  const cut = value.slice(0, budget);
  const lastSpace = cut.lastIndexOf(" ");
  const base = lastSpace > Math.floor(budget * 0.5) ? cut.slice(0, lastSpace) : cut;
  const trimmed = base.replace(/\s+/g, " ").trim();
  return `${trimmed}…`;
}

const TRUSTED_PRESS_PLATFORMS = new Set([
  "news",
  "local_rss",
  "google_news",
  "emergency_feed",
]);

function hasSafeHttpUrl(url: string | null | undefined): boolean {
  const trimmed = String(url ?? "").trim();
  return /^https?:\/\//i.test(trimmed);
}

export function isVerifiedSocialPost(post: RawSocialPost): boolean {
  const status = normalizeMuğlaText(post.verification_status ?? "");
  if (status === "corroborated" || status === "verified") return true;
  const score = Number(post.verification_score);
  if (Number.isFinite(score) && score >= 0.7) return true;

  // Güvenilir yerel basın / resmî haber akışı (kaynak URL'li) Stüdyo havuzuna dahil edilir;
  // doğrulanmamış anonim sosyal medya (twitter/bluesky/reddit) yine dışarıda kalır.
  const platform = String(post.platform ?? "").trim().toLowerCase();
  if (TRUSTED_PRESS_PLATFORMS.has(platform) && hasSafeHttpUrl(post.url)) {
    return true;
  }
  return false;
}

function isMetricUpdateActive(status: string): boolean {
  const normalized = String(status ?? "").trim().toLowerCase();
  return normalized === "auto_approved" || normalized === "approved";
}

function formatTurkishDate(date: Date, withYear = true): string {
  try {
    return new Intl.DateTimeFormat("tr-TR", {
      day: "2-digit",
      month: withYear ? "long" : "short",
      ...(withYear ? { year: "numeric" } : {}),
      timeZone: "Europe/Istanbul",
    }).format(date);
  } catch {
    return date.toISOString();
  }
}

export function formatStudioDate(iso: string | number | Date | null | undefined): string {
  const date = iso instanceof Date ? iso : new Date(iso ?? Date.now());
  if (Number.isNaN(date.getTime())) return "—";
  return formatTurkishDate(date);
}

export function formatStudioShortDate(iso: string | number | Date | null | undefined): string {
  const date = iso instanceof Date ? iso : new Date(iso ?? Date.now());
  if (Number.isNaN(date.getTime())) return "—";
  return formatTurkishDate(date, false);
}

function clean(value: unknown): string {
  return normalizeWhitespace(typeof value === "string" ? value : "");
}

/**
 * Live alert_events + doğrulanmış/güvenilir basın social_posts + aktif metric_update_proposals
 * kayıtlarını Muğla allowlist'ine göre süzüp StudioSource listesine dönüştürür.
 *
 * Kurallar:
 *  - alert/social metinleri `isMuğlaRelevant` (ilçe/havalimanı/kurum/Muğla) geçirmezse elenir.
 *  - M 3.0 altındaki tek kaynaklı mikro-depremler elenir.
 *  - social_posts corroborated/verified, score >= 0.7 veya kaynak URL'li güvenilir yerel basın ise kabul edilir.
 *  - yalnızca status auto_approved/approved metrik güncellemeleri kabul edilir.
 *  - Aynı içerik tekilleştirilir; en yeni tarih sıralanır; en fazla 30 kayıt.
 */
export function buildContentStudioSources(params: {
  alerts?: RawAlertEvent[];
  socialPosts?: RawSocialPost[];
  metricProposals?: RawMetricProposal[];
  now?: string | number | Date;
}): StudioSource[] {
  const alerts = Array.isArray(params.alerts) ? params.alerts : [];
  const socialPosts = Array.isArray(params.socialPosts) ? params.socialPosts : [];
  const metricProposals = Array.isArray(params.metricProposals) ? params.metricProposals : [];
  const now = params.now ? new Date(params.now) : new Date();
  const nowIso = Number.isNaN(now.getTime()) ? new Date().toISOString() : now.toISOString();

  const accepted: StudioSource[] = [];
  const seenIds = new Set<string>();
  const seenContent = new Set<string>();

  const push = (source: StudioSource): void => {
    if (!source.title || !source.summary) return;
    const idKey = `${source.kind}:${source.id}`;
    if (seenIds.has(idKey)) return;
    const contentKey = contentDedupKey({
      title: source.title,
      content: source.summary,
      platform: source.kind,
    });
    if (seenContent.has(contentKey)) return;
    seenIds.add(idKey);
    seenContent.add(contentKey);
    accepted.push(source);
  };

  for (const alert of alerts) {
    if (!alert || typeof alert !== "object") continue;
    const title = clean(alert.title);
    const body = clean(alert.body);
    if (!title && !body) continue;
    const sourceName = clean(alert.source) || "Uyarı Merkezi";
    const text = `${title} ${body} ${sourceName} ${clean(alert.type)}`;
    if (!isMuğlaRelevant(text) || isMicroEarthquake(text)) continue;
    push({
      id: `alert-${alert.id}`,
      kind: "alert",
      title: title || "Resmî uyarı",
      summary: body || title,
      source: sourceName,
      publishedAt: alert.created_at || nowIso,
      verification: "verified",
    });
  }

  for (const post of socialPosts) {
    if (!post || typeof post !== "object") continue;
    const content = clean(stripRepeatedTitleHalf(String(post.content ?? "")));
    if (!content) continue;
    if (!isVerifiedSocialPost(post)) continue;
    const sourceName = clean(post.author) || clean(post.platform) || "Sosyal medya";
    const text = `${content} ${sourceName} ${clean(post.platform)}`;
    if (!isMuğlaRelevant(text) || isMicroEarthquake(text)) continue;
    const title = shortText(content, 140);
    push({
      id: `social-${post.id}`,
      kind: "social",
      title,
      summary: content,
      source: sourceName,
      publishedAt: post.published_at || nowIso,
      verification: "verified",
      url: clean(post.url) || undefined,
    });
  }

  for (const proposal of metricProposals) {
    if (!proposal || typeof proposal !== "object") continue;
    if (!isMetricUpdateActive(proposal.status)) continue;
    const metric = findMetricById(proposal.metric_id);
    const label = metric?.label ?? proposal.metric_id;
    const value = clean(proposal.proposed_value);
    if (!value) continue;
    const period = clean(proposal.period);
    const unit = clean(proposal.unit);
    const sourceName = clean(proposal.source_name) || "Metrik kaynağı";
    const evidence = clean(proposal.evidence_excerpt);
    const displayValue = unit ? `${value} ${unit}` : value;
    const text = `${label} Muğla${period ? ` ${period}` : ""}: ${displayValue} — ${sourceName} ${evidence}`;
    if (!isMuğlaRelevant(text)) continue;
    push({
      id: `metric-${proposal.id}`,
      kind: "metric",
      title: period ? `${label} (${period})` : label,
      summary: `${label}: ${displayValue}${period ? ` · ${period}` : ""}. Kaynak: ${sourceName}.${evidence ? ` ${evidence}` : ""}`,
      source: sourceName,
      publishedAt: proposal.detected_at || nowIso,
      verification: proposal.status === "approved" ? "approved" : "auto_approved",
      url: clean(proposal.source_url) || undefined,
    });
  }

  return accepted
    .sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime())
    .slice(0, MAX_STUDIO_SOURCES);
}

export function buildStudioSummary(
  sources: StudioSource[],
  tone: StudioTone = "calm",
  maxLength = 280
): string {
  if (!sources.length) return "";
  const picked = sources.slice(0, 3);
  const body = picked.map((source) => shortText(source.summary, 220)).join(" ");
  const prefix = tone === "urgent" ? "ACİL — " : "";
  return fitToLimit(`${prefix}${body}`, maxLength);
}

export function generateStudioHeadline(sources: StudioSource[], tone: StudioTone = "calm"): string {
  if (!sources.length) return "Doğrulanmış Muğla kaydı yok";
  const top = sources[0];
  const base = shortText(top.title, 96) || "Muğla Günlük Özeti";
  return tone === "urgent" ? `ACİL: ${base}` : base;
}

export interface XThreadCard {
  id: string;
  index: number;
  text: string;
  chars: number;
  limit: number;
}

export function buildXFlood(
  sources: StudioSource[],
  headline: string,
  tone: StudioTone = "calm"
): XThreadCard[] {
  if (!sources.length) return [];

  const cards: XThreadCard[] = [];
  const push = (raw: string): void => {
    const text = fitToLimit(raw, TWEET_LIMIT);
    cards.push({
      id: `x-${cards.length + 1}`,
      index: cards.length + 1,
      text,
      chars: characterCount(text),
      limit: TWEET_LIMIT,
    });
  };

  const count = sources.length;
  const prefix = tone === "urgent" ? "ACİL UYARI" : "GÜNDEM";
  const headlineText = normalizeWhitespace(headline) || "Muğla Günlük Özeti";

  push(`Muğla Monitör ${prefix}: ${headlineText} — ${count} doğrulanmış kaynak. ${formatStudioDate(new Date())}`);

  const first = sources[0];
  const firstLabel = first.kind === "metric" ? "Metrik" : first.kind === "alert" ? "Uyarı" : "Sosyal";
  push(`${firstLabel}: ${first.title} — ${shortText(first.summary, 190)} (${first.source})`);

  if (sources.length > 1) {
    const second = sources[1];
    push(`${second.title} — ${shortText(second.summary, 190)} (${second.source})`);
  } else {
    push(`Kaynak kümesi: ${count} kayıt. Ayrıntı için Muğla Monitör paneli.`);
  }

  if (sources.length >= 3) {
    const third = sources[2];
    push(`${third.title} — ${shortText(third.summary, 170)} (${third.source})`);
  }

  for (const card of cards) {
    card.chars = characterCount(card.text);
    if (card.chars > TWEET_LIMIT) {
      card.text = fitToLimit(card.text, TWEET_LIMIT);
      card.chars = characterCount(card.text);
    }
  }

  return cards;
}

export interface CarouselCard {
  id: string;
  index: number;
  kicker: string;
  title: string;
  body: string;
  footer: string;
}

export function buildCarouselCards(
  sources: StudioSource[],
  headline: string,
  tone: StudioTone = "calm"
): CarouselCard[] {
  if (!sources.length) return [];

  const cards: CarouselCard[] = [];
  const today = formatStudioDate(new Date());

  cards.push({
    id: "carousel-cover",
    index: 1,
    kicker: tone === "urgent" ? "ACİL UYARI" : "MÜGLA MONİTÖR",
    title: shortText(headline || "Muğla Günlük Özeti", 110),
    body: `${sources.length} doğrulanmış kaynak · ${today}`,
    footer: "Doğrulanmış kaynaklar · Manuel yayın",
  });

  const factCount = Math.min(sources.length, 3);
  for (let i = 0; i < factCount; i++) {
    const source = sources[i];
    cards.push({
      id: `carousel-source-${i + 1}`,
      index: cards.length + 1,
      kicker: `KAYNAK ${i + 1}/${sources.length}`,
      title: shortText(source.title, 96),
      body: shortText(source.summary, 260),
      footer: `${source.source} · ${formatStudioShortDate(source.publishedAt)}`,
    });
  }

  cards.push({
    id: "carousel-sources",
    index: cards.length + 1,
    kicker: "KAYNAKLAR",
    title: "Kaynak kümesi",
    body: sources
      .slice(0, 5)
      .map((source, idx) => `${idx + 1}. ${shortText(source.title, 90)} — ${source.source}`)
      .join("\n"),
    footer: "Muğla Monitör · Manuel yayın",
  });

  return cards.slice(0, CAROUSEL_MAX_CARDS);
}

export function buildCarouselCaption(
  sources: StudioSource[],
  headline: string,
  tone: StudioTone = "calm"
): string {
  if (!sources.length) return "";
  const header = tone === "urgent" ? "⚠ ACİL UYARI" : "📰 MUĞLA MONİTÖR";
  const lines = [
    header,
    "",
    headline || "Muğla Günlük Özeti",
    "",
    ...sources.slice(0, 5).map((source, idx) => `${idx + 1}) ${source.title} — ${shortText(source.summary, 220)}`),
    "",
    `Kaynak: ${sources.map((source) => source.source).filter(Boolean).join(" · ")}`,
    "",
    buildMuglaHashtags(6).join(" "),
  ];
  return lines.join("\n");
}

export function buildDigest(
  sources: StudioSource[],
  headline: string,
  tone: StudioTone = "calm"
): string {
  if (!sources.length) return "";
  const lines = [
    "🤖 MUĞLA MONİTÖR · GÜNLÜK ÖZET",
    formatStudioDate(new Date()),
    "",
    tone === "urgent" ? "⚠ ACİL UYARI" : "📰 SADE HABER",
    "",
    headline || "Muğla Günlük Özeti",
    "",
    ...sources.slice(0, 6).map((source, idx) => `${idx + 1}. ${source.title}\n   ${shortText(source.summary, 240)}`),
    "",
    `Kaynak kümesi: ${sources.length} doğrulanmış kayıt`,
    `Kaynaklar: ${sources.map((source) => source.source).filter(Boolean).join(" · ")}`,
    "",
    buildMuglaHashtags(6).join(" "),
  ];
  return lines.join("\n");
}

/** Seçili kaynakları koruyarak yeni dizi döner (sıralama korunur). */
export function filterSelectedSources(
  sources: StudioSource[],
  selectedIds: Iterable<string>
): StudioSource[] {
  const selected = new Set(selectedIds);
  return sources.filter((source) => selected.has(source.id));
}