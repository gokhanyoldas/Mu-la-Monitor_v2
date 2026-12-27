// supabase/functions/news-scrape/html.ts
// HTML kaynakları için saf yardımcılar: HTML entity çözme, gerçek yayım
// tarihi ayrıştırma, 14 günlük dilim ve detay sayfasından tarih çekme.
// Dene/DB bağımlılığı yok; test edilebilir kalsın diye ayrı modülde.

export interface HtmlListItem {
  title: string;
  link: string; // mutlak (resolve edilmiş) URL
  canonical?: string | null;
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00A0",
  hellip: "…",
  mdash: "—",
  ndash: "–",
  rsquo: "’",
  lsquo: "‘",
  ldquo: "“",
  rdquo: "”",
  laquo: "«",
  raquo: "»",
  middot: "·",
  bull: "•",
  deg: "°",
  plusmn: "±",
  times: "×",
  divide: "÷",
  szlig: "ß",
  Auml: "Ä",
  Ouml: "Ö",
  Uuml: "Ü",
  auml: "ä",
  ouml: "ö",
  uuml: "ü",
  Ccedil: "Ç",
  ccedil: "ç",
  Scedil: "Ş",
  scedil: "ş",
  Gbreve: "Ğ",
  gbreve: "ğ",
};

const ENTITY_RE = /&(#x[0-9a-fA-F]+|#\d+|[A-Za-z][A-Za-z0-9]*);/g;

/** Sayısal (&#...; / &#x...;) ve adlı HTML entity'lerini çözer. Bilinmeyenleri korur. */
export function decodeHtmlEntities(input: string): string {
  return input.replace(ENTITY_RE, (match, entity: string) => {
    if (entity[0] === "#") {
      const codePoint =
        entity[1].toLowerCase() === "x"
          ? Number.parseInt(entity.slice(2), 16)
          : Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(codePoint) && codePoint > 0
        ? String.fromCodePoint(codePoint)
        : match;
    }
    const named = NAMED_ENTITIES[entity];
    return named ?? match;
  });
}

const TR_MONTHS: Record<string, number> = {
  ocak: 0, oca: 0,
  subat: 1, şubat: 1,
  mart: 2,
  nisan: 3,
  mayis: 4, mayıs: 4,
  haziran: 5,
  temmuz: 6,
  agustos: 7, ağustos: 7,
  eylul: 8, eylül: 8,
  ekim: 9,
  kasim: 10, kasım: 10,
  aralik: 11, aralık: 11,
};

const TR_DATE_RE = /(\d{1,2})\s+([A-Za-zÇĞİÖŞÜçğİıöşü]+)\.?\s+(\d{4})/;
const DOT_DATE_RE = /(\d{1,2})\.(\d{1,2})\.(\d{4})\b/;
const ISO_DATE_RE = /(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/;

function toIso(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) return null;
  return date.toISOString();
}

/** Türkçe (14 Aralık 2026), DD.MM.YYYY ve ISO tarihlerini ISO string'e çevirir. */
export function parseDateLike(text: string): string | null {
  const iso = text.match(ISO_DATE_RE);
  if (iso) {
    return toIso(
      Number(iso[1]),
      Number(iso[2]),
      Number(iso[3]),
      iso[4] ? Number(iso[4]) : undefined,
      iso[5] ? Number(iso[5]) : undefined,
      iso[6] ? Number(iso[6]) : undefined,
    );
  }

  const dot = text.match(DOT_DATE_RE);
  if (dot) return toIso(Number(dot[3]), Number(dot[2]), Number(dot[1]));

  const tr = text.match(TR_DATE_RE);
  if (tr) {
    const month = TR_MONTHS[tr[2].toLowerCase()];
    if (month === undefined) return null;
    return toIso(Number(tr[3]), month + 1, Number(tr[1]));
  }

  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

/** Detay sayfasında gerçek yayım tarihini arar (meta/time/tekst/ISO). */
export function extractDetailDate(html: string): string | null {
  const metaPatterns = [
    /<meta[^>]+(?:property|name)=["'](?:article:published_time|datePublished)["'][^>]*content=["']([^"']+)["'][^>]*>/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["'](?:article:published_time|datePublished)["'][^>]*>/i,
  ];
  for (const pattern of metaPatterns) {
    const match = html.match(pattern);
    if (match) {
      const iso = parseDateLike(match[1]);
      if (iso) return iso;
    }
  }

  const time = html.match(/<time[^>]+datetime=["']([^"']+)["'][^>]*>/i);
  if (time) {
    const iso = parseDateLike(time[1]);
    if (iso) return iso;
  }

  const tr = html.match(TR_DATE_RE);
  if (tr) {
    const iso = parseDateLike(tr[0]);
    if (iso) return iso;
  }

  const iso = html.match(/\d{4}-\d{2}-\d{2}/);
  return iso ? parseDateLike(iso[0]) : null;
}

/** Liste sayfasından haber/duyuru bağlantı ve başlıklarını çözer. */
export function parseHtmlListItems(html: string, limit = 15): HtmlListItem[] {
  const anchors =
    html.match(/<a[^>]+href="([^"]*(?:haber|duyuru|news)[^"]*)"[^>]*>([^<]{10,200})<\/a>/gi) ?? [];
  const out: HtmlListItem[] = [];
  for (const anchor of anchors.slice(0, limit)) {
    const href = anchor.match(/href="([^"]+)"/i)?.[1] ?? "";
    const title = decodeHtmlEntities(anchor.replace(/<[^>]+>/g, "")).trim();
    if (title.length > 10 && href) {
      out.push({ title, link: decodeHtmlEntities(href) });
    }
  }
  return out;
}

export interface HtmlEnrichmentOptions {
  now: Date;
  maxFetches?: number;
  ttlDays?: number;
}

export interface HtmlEnrichmentResult<T extends HtmlItemBase> {
  items: Array<T & { publishedAt: string }>;
  skippedNoDate: number;
  skippedOld: number;
  fetched: number;
}

export interface HtmlItemBase {
  title: string;
  link: string;
  canonical?: string | null;
}

async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  const size = Math.max(1, Math.min(limit, items.length));
  let cursor = 0;
  const worker = async () => {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await fn(items[index]);
    }
  };
  await Promise.all(Array.from({ length: size }, worker));
  return results;
}

/**
 * HTML listesi için detay sayfası fetçip gerçek yayım tarihini doğrular.
 * maxFetches ile kaynak başına istek sayısı sınırlanır; tarih yoksa veya
 * 14 günden eskiyse öğe dönermaz (çağıran atlar).
 */
export async function enrichHtmlItems<T extends HtmlItemBase>(
  items: readonly T[],
  fetchDetail: (url: string) => Promise<string | null>,
  options: HtmlEnrichmentOptions,
): Promise<HtmlEnrichmentResult<T>> {
  const maxFetches = Math.max(0, options.maxFetches ?? 6);
  const ttlDays = options.ttlDays ?? 14;
  const cutoff = options.now.getTime() - ttlDays * 86_400_000;
  const targets = items.slice(0, maxFetches);

  const details = await mapLimit(targets, 2, async (item) => {
    const html = await fetchDetail(item.link);
    if (!html) return { link: item.link, iso: null as string | null };
    return { link: item.link, iso: extractDetailDate(html) };
  });

  const isoByLink = new Map<string, string | null>(details.map((d) => [d.link, d.iso]));

  const out: Array<T & { publishedAt: string }> = [];
  let skippedNoDate = 0;
  let skippedOld = 0;

  for (const item of items) {
    const iso = isoByLink.get(item.link) ?? null;
    if (!iso) {
      skippedNoDate++;
      continue;
    }
    const published = new Date(iso);
    if (Number.isNaN(published.getTime())) {
      skippedNoDate++;
      continue;
    }
    if (published.getTime() < cutoff) {
      skippedOld++;
      continue;
    }
    out.push({ ...item, publishedAt: published.toISOString() });
  }

  return { items: out, skippedNoDate, skippedOld, fetched: targets.length };
}