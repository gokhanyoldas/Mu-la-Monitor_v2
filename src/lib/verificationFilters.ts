// src/lib/verificationFilters.ts
// Hijyi katmanı: Haber Doğrulama / kanıt kartlarının göstereceği kayıtlardan
// dahili telemetri, ham JSON anlık görüntüleri ve Muğla dışı (yabancı deprem)
// kayıtlarını eleme. Saf fonksiyonlardır; DOM/DB yoktur ve vitest altında
// doğrudan test edilebilir.
//
// Kural: bir kayıt yalnızca (a) dahili gürültü değilse ve (b) sıkı Muğla
///gorunum alanına karşılık geliyorsa gösterilir. Bu, `social_posts`,
// `alert_events`, `protocol_members` ve canlı sinyal (`diagramEvents`)
// tüm görünümlerinde uygulanır.

import type {
  LiveAlertRecord,
  LiveDiagramEvent,
} from "@/services/liveDiagramBuilder";
import type {
  MonitorProtocolMemberRecord,
  MonitorSocialItem,
} from "@/store/useMonitorStore";
import { isMuğlaRelevant, normalizeMuğlaText } from "@/lib/muglaRelevance";

/** Spike Scanner / hacim sıçraması telemetrisi kaynaklı dahili kayıt. */
const SPIKE_SCANNER_SOURCE_RE = /\bspike[ _-]?scan(?:ner)?\b/i;
const SPIKE_SCANNER_TELEMETRY_RE =
  /(?:ani\s+yo[gğ]unluk\s+s[iı][cç]ramas[iı])|(?:[şs]ehir\s+nabz[iı])|(?:son\s+\d+\s+saatte\s+\d+\s+g[oö]nderi)|(?:baseline\s*~?\s*[\d.,]+)|(?:[×x]\s*[\d.,]+\s*art[ıi][şs])/i;

/** Ham JSON anlık görüntülerini işaretleyen anahtarlar. */
const SNAPSHOT_KEY_RE = /\b(tabKey|generatedAt|monitorTabs|rawContent|baseline|events|socialPosts|metrics|timestamp)\b\s*:/i;

/** Yabancı deprem için kullanılan belgelenmiş şehir/lokasyon ipuçları. */
const FOREIGN_PLACE_HINTS = [
  "alaska",
  "rancho",
  "istanbul",
  "ankara",
  "izmir",
  "antalya",
  "bursa",
  "sabiha",
  "gokcen",
  "sabiha gokcen",
];

const EARTHQUAKE_RE = /deprem|earthquake|sismik|magnitude|b[üu]y[üu]kl[üu]k[ğg]?/i;

/** Metnin ham bir JSON anlık görüntüsü (snapshot) olup olmadığını tespit eder. */
export function looksLikeRawJsonSnapshot(text: string): boolean {
  const trimmed = typeof text === "string" ? text.trim() : "";
  if (!trimmed) return false;

  // Tam olarak ayrıştırılabilen JSON nesnesi ve snapshot anahtarı içeriyorsa evet.
  if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const keys = Object.keys(parsed);
        if (SNAPSHOT_KEY_RE.test(keys.join(" "))) return true;
      }
    } catch {
      // JSON değilse aşağıdaki ham kısım kontrolüne düşülür.
    }
  }

  // Biçimsel olarak ayrıştırılmasa da içerikte snapshot anahtarları varsa ele.
  return SNAPSHOT_KEY_RE.test(trimmed);
}

/** Bir kaydın dahili telemetri / ham snapshot / yabancı deprem olup olmadığını tespit eder. */
export function isInternalNoiseRecord(fields: {
  title?: string | null;
  body?: string | null;
  content?: string | null;
  summary?: string | null;
  source?: string | null;
}): boolean {
  const source = fields.source ?? "";
  if (source && SPIKE_SCANNER_SOURCE_RE.test(source)) return true;

  const haystack = [fields.title, fields.body, fields.content, fields.summary]
    .filter((value): value is string => typeof value === "string" && value.trim().length > 0)
    .join(" ");

  if (!haystack) return false;
  if (SPIKE_SCANNER_TELEMETRY_RE.test(haystack)) return true;
  if (looksLikeRawJsonSnapshot(haystack)) return true;

  // Yabancı deprem: deprem ile ilgili ve Muğla ilişkisi yoksa ele.
  if (EARTHQUAKE_RE.test(haystack) && !isMuğlaRelevant(haystack)) {
    const normalized = normalizeMuğlaText(haystack);
    if (FOREIGN_PLACE_HINTS.some((hint) => normalized.includes(hint))) return true;
  }

  return false;
}

export interface VerificationFilterInput {
  posts?: MonitorSocialItem[] | null;
  alerts?: LiveAlertRecord[] | null;
  protocolMembers?: MonitorProtocolMemberRecord[] | null;
  diagramEvents?: LiveDiagramEvent[] | null;
}

export interface VerificationFilterResult {
  posts: MonitorSocialItem[];
  alerts: LiveAlertRecord[];
  protocolMembers: MonitorProtocolMemberRecord[];
  diagramEvents: LiveDiagramEvent[];
  dropped: {
    posts: number;
    alerts: number;
    protocolMembers: number;
    diagramEvents: number;
  };
}

function asArray<T>(value: T[] | null | undefined): T[] {
  return Array.isArray(value) ? value : [];
}

/**
 * Tüm canlı doğrulama görünümlerinden gürültülü/yabancı kayıtları eler.
 * Fonksiyon safdır ve girdileri değiştirmez; yeni dizi döner.
 */
export function filterVerificationRecords(input: VerificationFilterInput): VerificationFilterResult {
  const posts = asArray(input.posts);
  const alerts = asArray(input.alerts);
  const protocolMembers = asArray(input.protocolMembers);
  const diagramEvents = asArray(input.diagramEvents);

  const keptPosts = posts.filter((post) => {
    if (isInternalNoiseRecord({ content: post.content, source: post.author ?? post.platform })) {
      return false;
    }
    // Strictly Muğla / South-Aegean allowlist. Yabancı depremler ve Muğla
    // ilişkisi olmayan ham anlık görüntüler bu kapsamda elenir.
    return isMuğlaRelevant(post.content);
  });

  const keptAlerts = alerts.filter((alert) => {
    if (isInternalNoiseRecord({ title: alert.title, body: alert.body, source: alert.source })) {
      return false;
    }
    return isMuğlaRelevant(`${alert.title} ${alert.body ?? ""}`);
  });

  const keptProtocol = protocolMembers.filter((member) => {
    if (
      isInternalNoiseRecord({
        title: member.isim,
        body: member.unvan,
        source: member.kategori,
      })
    ) {
      return false;
    }
    return isMuğlaRelevant(`${member.isim} ${member.unvan} ${member.kategori} ${member.district ?? ""}`);
  });

  const keptEvents = diagramEvents.filter((event) => {
    if (
      isInternalNoiseRecord({
        title: event.title,
        summary: event.summary,
        source: event.sourceName,
      })
    ) {
      return false;
    }
    return isMuğlaRelevant(`${event.title} ${event.summary ?? ""} ${event.district}`);
  });

  return {
    posts: keptPosts,
    alerts: keptAlerts,
    protocolMembers: keptProtocol,
    diagramEvents: keptEvents,
    dropped: {
      posts: posts.length - keptPosts.length,
      alerts: alerts.length - keptAlerts.length,
      protocolMembers: protocolMembers.length - keptProtocol.length,
      diagramEvents: diagramEvents.length - keptEvents.length,
    },
  };
}