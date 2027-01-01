// src/lib/muttasScrape.ts
// MUTTAŞ (ulasim.muttas.com.tr) structured transit scraper.
//
// Discovers district line index pages, fetches individual /hat/* line pages,
// normalizes departures + ordered stops, computes a SHA-256 content_hash and
// produces concise human-readable diffs. Never fabricates or invents times /
// stops: on parse/network failure the URL is logged as skipped/failed and the
// last known good cached rows are left intact (no overwrite).
//
// Runtime notes:
//   • parse* functions are pure DOM functions — testable with saved HTML.
//   • fetch is injected (default globalThis.fetch) so tests use zero network.
//   • SHA-256 uses globalThis.crypto.subtle (Node 22 + Deno + browsers).
//     Inject hashFn in tests when webcrypto is unavailable.

export type DayType = "weekday" | "weekend";
export type Direction = 0 | 1;

export interface ParsedDeparture {
  /** "HH:MM" */
  time: string;
  /** "ÖTT" or "MUTTAŞ" badge observed on this departure, or null. */
  operatorBadge: "ÖTT" | "MUTTAŞ" | null;
}

export interface ParsedDirection {
  direction: Direction;
  /** Human direction label from the page, e.g. "Fethiye → Menteşe". */
  label: string;
  dayType: DayType;
  departures: ParsedDeparture[];
}

export interface ParsedStop {
  /** 1-based order along the direction's route. */
  stopOrder: number;
  name: string;
  lat?: number;
  lon?: number;
}

export interface ParsedLine {
  /** Verified line code, e.g. "48-2". */
  lineCode: string;
  /** Route name from <h1>, e.g. "Fethiye - Menteşe". */
  routeName: string;
  /** Majority operator badge across departures: "MUTTAŞ" | "ÖTT". */
  operator: "MUTTAŞ" | "ÖTT";
  /** District context (from breadcrumb / brand context), when readable. */
  district?: string;
  /** Canonical line page URL. */
  sourceUrl: string;
  /** "Son güncelleme" / last-modified timestamp, ISO when parseable. */
  lastUpdated?: string;
  /** One entry per dayType × direction. */
  directions: ParsedDirection[];
  /** Ordered stops per direction. */
  stops: Record<Direction, ParsedStop[]>;
}

/** One row destined for the public.bus_schedule table. */
export interface BusScheduleRow {
  line_code: string;
  route_name: string;
  operator: "MUTTAŞ" | "ÖTT";
  /** 0 = outbound (first direction), 1 = inbound / return. */
  direction: Direction;
  day_type: DayType;
  /** Sorted, deduplicated "HH:MM" departures. */
  departures: string[];
  /** Ordered stop list for this direction. */
  stops: ParsedStop[];
  source_url: string;
  content_hash: string;
  fetched_at: string;
}

export interface MuttasDiff {
  changed: boolean;
  /** Per "dayType:direction" key. */
  addedDepartures: Array<{ key: string; times: string[] }>;
  removedDepartures: Array<{ key: string; times: string[] }>;
  addedStops: Array<{ key: string; stops: string[] }>;
  removedStops: Array<{ key: string; stops: string[] }>;
  /** Human-readable single-line summary. */
  summary: string;
}

export interface ScrapeOptions {
  baseUrl: string;
  /** District slugs to discover (e.g. mentese, bodrum …). Unknown/404 slugs are skipped. */
  districts: string[];
  /** Max concurrent district index fetches. */
  concurrency?: number;
  /** Delay (ms) between request batches. */
  delayMs?: number;
  /** Per-request timeout (ms). */
  timeoutMs?: number;
  /** Retries on 429 / 5xx / network error. */
  maxRetries?: number;
  fetchFn?: typeof fetch;
  /** SHA-256 (defaults to webcrypto). Inject in tests. */
  hashFn?: (input: string) => string | Promise<string>;
  log?: (msg: string) => void;
  /** Previously parsed lines keyed by sourceUrl, used for diff + unchanged skip. */
  previous?: Map<string, ParsedLine>;
  /** Optional persistence layer. getContentHash -> skip unchanged; upsert -> write changed. */
  db?: {
    getContentHash(sourceUrl: string): Promise<string | null>;
    /** Reconstruct the previously cached ParsedLine for diff logging (optional). */
    getPreviousLine?(sourceUrl: string): Promise<ParsedLine | null>;
    upsert(rows: BusScheduleRow[]): Promise<void>;
  };
}

export interface ScrapeSummary {
  districts: number;
  linesDiscovered: number;
  linesFetched: number;
  linesWritten: number;
  linesUnchanged: number;
  linesSkipped: number;
  failures: Array<{ url: string; reason: string }>;
}

const DEFAULT_CONCURRENCY = 3;
const DEFAULT_DELAY_MS = 1000;
const DEFAULT_TIMEOUT_MS = 15000;
const DEFAULT_MAX_RETRIES = 3;

const ENCODER = new TextEncoder();

/** ------------------------------------------------------------------ */
/*                        SHA-256 content hash                        */
/** ------------------------------------------------------------------ */

async function sha256(input: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (subtle) {
    const buf = await subtle.digest("SHA-256", ENCODER.encode(input));
    return Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  throw new Error("webcrypto SHA-256 is not available in this runtime");
}

/** Normalized, deterministic payload whose SHA-256 becomes content_hash. */
export function normalizePayload(line: ParsedLine): string {
  const directions = [...line.directions].sort((a, b) =>
    `${a.dayType}:${a.direction}` < `${b.dayType}:${b.direction}` ? -1 : 1
  );
  const payload = {
    lineCode: line.lineCode,
    routeName: line.routeName,
    operator: line.operator,
    directions: directions.map((d) => ({
      dayType: d.dayType,
      direction: d.direction,
      departures: d.departures.map((x) => x.time).sort(),
      stops: (line.stops[d.direction] ?? []).map((s) => s.name),
    })),
  };
  return JSON.stringify(payload);
}

/**
 * Compute the SHA-256 content_hash for a parsed line from its normalized
 * departures + ordered stops.
 */
export async function computeContentHash(
  line: ParsedLine,
  hashFn?: (input: string) => string | Promise<string>
): Promise<string> {
  const hash = hashFn ?? sha256;
  return hash(normalizePayload(line));
}

/** ------------------------------------------------------------------ */
/*                        Pure DOM parsing                            */
/** ------------------------------------------------------------------ */

function trimT(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

function normKey(s: string): string {
  return trimT(s).toLocaleLowerCase("tr-TR");
}

function parseHtml(html: string): Document {
  return new DOMParser().parseFromString(html, "text/html");
}

function elText(el: Element | null): string {
  return el ? trimT(el.textContent ?? "") : "";
}

function elAttr(el: Element | null, name: string): string | null {
  return el ? el.getAttribute(name) : null;
}

/** Main line page. */
export function parseLinePage(html: string, sourceUrl: string): ParsedLine {
  const doc = parseHtml(html);
  const main = doc.querySelector('main#line-content, main.line-detail, main#main-content') ??
    doc.querySelector("main") ??
    doc.body;

  const lineCodeAttr = elAttr(main, "data-line-code");
  const routeCodeEl = main.querySelector(".route-code");
  const lineCode = trimT(lineCodeAttr ?? routeCodeEl?.textContent ?? "");
  if (!lineCode) {
    throw new Error(`parseLinePage: no line code found on ${sourceUrl}`);
  }

  const h1 = main.querySelector("h1");
  const routeName = trimT(h1?.textContent ?? "");

  // Operator: majority badge across all departures; fall back to brand context.
  const brandContextEl = main.querySelector(".line-brand-context > span");
  const brandContext = trimT(brandContextEl?.textContent ?? "");

  const dayEls = Array.from(doc.querySelectorAll('section.schedule-day[id^="day-"]'));
  const directionsByKey = new Map<string, ParsedDirection>();
  const stopsByDirection: Record<Direction, ParsedStop[]> = { 0: [], 1: [] };

  let ottCount = 0;
  let muttasCount = 0;

  for (const dayEl of dayEls) {
    const dayId = elAttr(dayEl, "id") ?? "";
    const dayNumber = Number(dayId.replace(/^day-/, ""));
    if (!Number.isFinite(dayNumber)) continue;
    const dayType: DayType = dayNumber === 0 ? "weekday" : "weekend";

    const panels = Array.from(dayEl.querySelectorAll('section.direction-panel[data-departure-direction]'));
    for (const panel of panels) {
      const dirAttr = elAttr(panel, "data-departure-direction");
      const direction: Direction = dirAttr === "1" ? 1 : 0;
      const heading = panel.querySelector(".direction-heading h4");
      const label = trimT(heading?.textContent ?? "");

      const departures: ParsedDeparture[] = [];
      const depEls = Array.from(panel.querySelectorAll('.departure-grid > .departure, .departure[data-time]'));
      for (const depEl of depEls) {
        const timeAttr = elAttr(depEl, "data-time");
        const timeEl = depEl.querySelector("time");
        const time = trimT(timeAttr ?? timeEl?.textContent ?? "");
        if (!/^\d{2}:\d{2}$/.test(time)) continue;

        let badge: "ÖTT" | "MUTTAŞ" | null = null;
        const badgeHtml = depEl.innerHTML;
        if (/symbol-operator-otta|otta-badge/i.test(badgeHtml)) {
          badge = "ÖTT";
          ottCount += 1;
        } else if (/symbol-operator-muttas/i.test(badgeHtml)) {
          badge = "MUTTAŞ";
          muttasCount += 1;
        }
        departures.push({ time, operatorBadge: badge });
      }

      // Deduplicate + sort times and merge multiple weekend blocks (Cumartesi/Pazar)
      // into a single (dayType, direction) entry so Postgres ON CONFLICT batches never collide.
      const key = `${dayType}:${direction}`;
      const existing = directionsByKey.get(key);
      const byTime = new Map<string, ParsedDeparture>();
      for (const d of existing?.departures ?? []) {
        if (!byTime.has(d.time)) byTime.set(d.time, d);
      }
      for (const d of departures) {
        if (!byTime.has(d.time)) byTime.set(d.time, d);
      }
      directionsByKey.set(key, {
        direction,
        label: existing?.label || label,
        dayType,
        departures: [...byTime.values()].sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0)),
      });
    }
  }
  const directions: ParsedDirection[] = [...directionsByKey.values()];

  // Ordered stops per direction (section-stops).
  const stopsSection = doc.querySelector('section#section-stops, section[aria-labelledby*="tab-stops"]');
  if (stopsSection) {
    for (const dir of [0, 1] as Direction[]) {
      const col = stopsSection.querySelector(`.stop-column[data-stop-direction="${dir}"]`);
      if (!col) continue;
      const items = Array.from(col.querySelectorAll("ol.stops-list > li > .manual-stop"));
      stopsByDirection[dir] = items.map((li, i) => ({
        stopOrder: i + 1,
        name: trimT(li.textContent ?? ""),
      }));
    }
  }

  let lastUpdated: string | undefined;
  const meta = doc.querySelector('meta[name="last-modified"]');
  if (meta) {
    const content = elAttr(meta, "content");
    if (content) lastUpdated = content;
  }
  if (!lastUpdated) {
    const m = /Son güncelleme:\s*([^<]+)/i.exec(doc.body.textContent ?? "");
    if (m) lastUpdated = trimT(m[1]);
  }

  const operator: "MUTTAŞ" | "ÖTT" =
    ottCount + muttasCount > 0
      ? ottCount >= muttasCount
        ? "ÖTT"
        : "MUTTAŞ"
      : brandContext === "MUTTAŞ"
      ? "MUTTAŞ"
      : "MUTTAŞ";

  const district = brandContext || undefined;

  return {
    lineCode,
    routeName,
    operator,
    district,
    sourceUrl,
    lastUpdated,
    directions,
    stops: stopsByDirection,
  };
}

/** District line index page: /hatlar/<slug>. */
export interface LineCard {
  lineCode: string;
  routeName: string;
  sourceUrl: string;
  district?: string;
}

export function parseDistrictIndex(html: string, baseUrl: string): LineCard[] {
  const doc = parseHtml(html);
  const cards: LineCard[] = [];
  const seen = new Set<string>();
  for (const art of Array.from(doc.querySelectorAll('article[data-line-card], .line-card'))) {
    const link = art.querySelector('a.line-card-link[href]') ?? art.querySelector("a[href]");
    const href = elAttr(link, "href");
    if (!href) continue;
    const url = new URL(href, baseUrl).href;
    if (seen.has(url)) continue;
    seen.add(url);
    const codeEl = art.querySelector(".line-card-code");
    const nameEl = art.querySelector("h3");
    const lineCode = trimT(codeEl?.textContent ?? "");
    const routeName = trimT(nameEl?.textContent ?? "");
    if (!lineCode || !routeName) continue;
    cards.push({ lineCode, routeName, sourceUrl: url });
  }
  return cards;
}

/** ------------------------------------------------------------------ */
/*                      Diff + content hash helpers                   */
/** ------------------------------------------------------------------ */

function depKey(d: ParsedDirection): string {
  return `${d.dayType}:${d.direction}`;
}

function depTimes(d: ParsedDirection): string[] {
  return d.departures.map((x) => x.time);
}

function stopNames(stops: ParsedStop[]): string[] {
  return stops.map((s) => s.name);
}

/**
 * Compare a previously parsed line with a freshly parsed one. Returns a
 * human-readable diff (added/removed departure times or stops per
 * dayType:direction) without inventing anything.
 */
export function diffLines(prev: ParsedLine, curr: ParsedLine): MuttasDiff {
  const out: MuttasDiff = {
    changed: false,
    addedDepartures: [],
    removedDepartures: [],
    addedStops: [],
    removedStops: [],
    summary: "",
  };

  const prevByKey = new Map(prev.directions.map((d) => [depKey(d), d]));
  const currByKey = new Map(curr.directions.map((d) => [depKey(d), d]));

  const allKeys = new Set([...prevByKey.keys(), ...currByKey.keys()]);
  for (const key of allKeys) {
    const p = prevByKey.get(key);
    const c = currByKey.get(key);
    const pTimes = new Set(p ? depTimes(p) : []);
    const cTimes = new Set(c ? depTimes(c) : []);
    const added = [...cTimes].filter((t) => !pTimes.has(t));
    const removed = [...pTimes].filter((t) => !cTimes.has(t));
    if (added.length) {
      out.changed = true;
      out.addedDepartures.push({ key, times: added });
    }
    if (removed.length) {
      out.changed = true;
      out.removedDepartures.push({ key, times: removed });
    }

    const pDir = p?.direction ?? 0;
    const cDir = c?.direction ?? 0;
    const pStops = new Set(stopNames(prev.stops[pDir] ?? []));
    const cStops = new Set(stopNames(curr.stops[cDir] ?? []));
    const sAdded = [...cStops].filter((s) => !pStops.has(s));
    const sRemoved = [...pStops].filter((s) => !cStops.has(s));
    if (sAdded.length) {
      out.changed = true;
      out.addedStops.push({ key, stops: sAdded });
    }
    if (sRemoved.length) {
      out.changed = true;
      out.removedStops.push({ key, stops: sRemoved });
    }
  }

  // Operator / route name / line code changes.
  if (prev.lineCode !== curr.lineCode || prev.routeName !== curr.routeName || prev.operator !== curr.operator) {
    out.changed = true;
  }

  const parts: string[] = [];
  for (const a of out.addedDepartures)
    parts.push(`${a.key}: +${a.times.join(", ")}`);
  for (const r of out.removedDepartures)
    parts.push(`${r.key}: −${r.times.join(", ")}`);
  for (const a of out.addedStops) parts.push(`${a.key} durak +: ${a.stops.join(", ")}`);
  for (const r of out.removedStops) parts.push(`${r.key} durak −: ${r.stops.join(", ")}`);
  out.summary = parts.length ? parts.join(" ; ") : "değişiklik yok";
  return out;
}

/** ------------------------------------------------------------------ */
/*                      Polite fetch with retry                       */
/** ------------------------------------------------------------------ */

interface FetchResult {
  ok: boolean;
  status: number | null;
  html: string | null;
  error: string | null;
  notFound: boolean;
}

async function sleepMs(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function fetchWithRetry(
  fetchFn: typeof fetch,
  url: string,
  { timeoutMs, maxRetries, log }: { timeoutMs: number; maxRetries: number; log?: (m: string) => void }
): Promise<FetchResult> {
  let lastError: string | null = null;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      let res: Response;
      try {
        res = await fetchFn(url, {
          headers: {
            "User-Agent": "Mozilla/5.0 (compatible; MuglaMonitor/2.0; +https://muglamonitor.vercel.app)",
            Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "tr-TR,tr;q=0.9,en-US;q=0.8,en;q=0.7",
          },
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timer);
      }

      if (res.status === 404) {
        return { ok: false, status: 404, html: null, error: null, notFound: true };
      }
      if (res.status === 429 || res.status >= 500) {
        const retryAfter = res.headers.get("retry-after");
        const wait = retryAfter ? Number(retryAfter) * 1000 : Math.min(1000 * 2 ** attempt, 8000);
        lastError = `HTTP ${res.status}`;
        log?.(`[retry] ${url} attempt ${attempt + 1}: HTTP ${res.status}, bekle ${wait}ms`);
        await sleepMs(wait);
        continue;
      }
      if (!res.ok) {
        return { ok: false, status: res.status, html: null, error: `HTTP ${res.status}`, notFound: false };
      }
      const html = await res.text();
      return { ok: true, status: res.status, html, error: null, notFound: false };
    } catch (e) {
      lastError = e instanceof Error ? e.message : String(e);
      if (attempt < maxRetries) {
        const wait = Math.min(1000 * 2 ** attempt, 8000);
        log?.(`[retry] ${url} attempt ${attempt + 1}: ${lastError}, bekle ${wait}ms`);
        await sleepMs(wait);
        continue;
      }
      return { ok: false, status: null, html: null, error: lastError, notFound: false };
    }
  }
  return { ok: false, status: null, html: null, error: lastError ?? "unknown", notFound: false };
}

/** ------------------------------------------------------------------ */
/*                       Orchestrated scrape                          */
/** ------------------------------------------------------------------ */

export async function runMuttasScrape(options: ScrapeOptions): Promise<ScrapeSummary> {
  const {
    baseUrl,
    districts,
    concurrency = DEFAULT_CONCURRENCY,
    delayMs = DEFAULT_DELAY_MS,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxRetries = DEFAULT_MAX_RETRIES,
    fetchFn = globalThis.fetch,
    hashFn,
    log = () => {},
    previous = new Map<string, ParsedLine>(),
    db,
  } = options;

  const logLine = (msg: string) => log(`[muttas-scrape] ${msg}`);

  // 1. Discover line cards from district index pages.
  const lineUrls = new Map<string, { slug: string; card: LineCard }>();
  const districtSem = pLimit(concurrency);
  await Promise.all(
    districts.map((slug) =>
      districtSem(async () => {
        const url = `${baseUrl.replace(/\/$/, "")}/hatlar/${slug}`;
        logLine(`İlçe indexi taranıyor: ${slug}`);
        const result = await fetchWithRetry(fetchFn, url, { timeoutMs, maxRetries, log: logLine });
        if (result.notFound || !result.ok || !result.html) {
          logLine(`İlçe atlandı (404/erişilemedi): ${slug} (${result.error ?? result.status})`);
          return;
        }
        let cards: LineCard[];
        try {
          cards = parseDistrictIndex(result.html, baseUrl);
        } catch (e) {
          logLine(`İlçe ayrıştırma hatası: ${slug}: ${e}`);
          return;
        }
        for (const card of cards) {
          if (!lineUrls.has(card.sourceUrl)) {
            lineUrls.set(card.sourceUrl, { slug, card });
          }
        }
        if (cards.length === 0) {
          const titleMatch = /<title[^>]*>([^<]{1,120})<\/title>/i.exec(result.html);
          const title = titleMatch ? trimT(titleMatch[1]) : "(başlık yok)";
          logLine(
            `İlçe ${slug}: 0 hat bulundu (HTTP ${result.status ?? "?"}, ${result.html.length} bayt, başlık="${title}")`
          );
        } else {
          logLine(`İlçe ${slug}: ${cards.length} hat bulundu`);
        }
      })
    )
  );

  const linesDiscovered = lineUrls.size;
  logLine(`Toplam keşfedilen hat: ${linesDiscovered}`);

  // 2. Fetch + parse individual line pages with polite rate limiting.
  const entries = Array.from(lineUrls.values());
  const summary: ScrapeSummary = {
    districts: districts.length,
    linesDiscovered,
    linesFetched: 0,
    linesWritten: 0,
    linesUnchanged: 0,
    linesSkipped: 0,
    failures: [],
  };

  for (let i = 0; i < entries.length; i += concurrency) {
    const batch = entries.slice(i, i + concurrency);
    const results = await Promise.all(
      batch.map(async ({ slug, card }) => {
        logLine(`Hat sayfası çekiliyor: ${card.lineCode} (${slug})`);
        const result = await fetchWithRetry(fetchFn, card.sourceUrl, {
          timeoutMs,
          maxRetries,
          log: logLine,
        });
        summary.linesFetched += 1;
        if (!result.ok || !result.html) {
          const reason = result.notFound ? "404" : result.error ?? `HTTP ${result.status}`;
          logLine(`Hat atlandı (çekilemedi): ${card.sourceUrl} — ${reason}`);
          summary.failures.push({ url: card.sourceUrl, reason });
          summary.linesSkipped += 1;
          return null;
        }
        let parsed: ParsedLine;
        try {
          parsed = parseLinePage(result.html, card.sourceUrl);
        } catch (e) {
          logLine(`Hat ayrıştırma hatası: ${card.sourceUrl}: ${e}`);
          summary.failures.push({ url: card.sourceUrl, reason: `parse error: ${e}` });
          summary.linesSkipped += 1;
          return null;
        }
        return parsed;
      })
    );

    // 3. Hash + diff + write (unchanged skipped).
    for (const parsed of results) {
      if (!parsed) continue;
      let contentHash: string;
      try {
        contentHash = await computeContentHash(parsed, hashFn);
      } catch (e) {
        logLine(`Hash hesaplanamadı: ${parsed.sourceUrl}: ${e}`);
        summary.failures.push({ url: parsed.sourceUrl, reason: `hash error: ${e}` });
        summary.linesSkipped += 1;
        continue;
      }

      let prev = previous.get(parsed.sourceUrl);
      if (!prev && db?.getPreviousLine) {
        try {
          prev = await db.getPreviousLine(parsed.sourceUrl);
          if (prev) previous.set(parsed.sourceUrl, prev);
        } catch {
          /* diff comparison atışı olmadan devam edilir */
        }
      }
      if (prev) {
        const prevHash = await computeContentHash(prev, hashFn);
        if (prevHash === contentHash) {
          logLine(`Değişiklik yok (yazılmadı): ${parsed.lineCode} ${parsed.sourceUrl}`);
          summary.linesUnchanged += 1;
          continue;
        }
        const diff = diffLines(prev, parsed);
        logLine(`Değişiklik tespit edildi: ${parsed.lineCode} — ${diff.summary}`);
      } else {
        logLine(`Yeni hat kaydı: ${parsed.lineCode} ${parsed.sourceUrl}`);
      }

      // Build DB rows (one per dayType × direction).
      const rows: BusScheduleRow[] = [];
      const fetchedAt = new Date().toISOString();
      for (const d of parsed.directions) {
        rows.push({
          line_code: parsed.lineCode,
          route_name: parsed.routeName,
          operator: parsed.operator,
          direction: d.direction,
          day_type: d.dayType,
          departures: depTimes(d),
          stops: parsed.stops[d.direction] ?? [],
          source_url: parsed.sourceUrl,
          content_hash: contentHash,
          fetched_at: fetchedAt,
        });
      }

      if (db) {
        try {
          await db.upsert(rows);
          logLine(`Yazıldı: ${parsed.lineCode} (${rows.length} satır)`);
        } catch (e) {
          logLine(`DB yazım hatası: ${parsed.sourceUrl}: ${e}`);
          summary.failures.push({ url: parsed.sourceUrl, reason: `db error: ${e}` });
          summary.linesSkipped += 1;
          continue;
        }
      }
      summary.linesWritten += 1;
    }

    // Polite delay between batches (not after the last).
    if (i + concurrency < entries.length) {
      await sleepMs(delayMs);
    }
  }

  logLine(
    `Tarama bandı: yazılan=${summary.linesWritten} değişmeyen=${summary.linesUnchanged} atlanan=${summary.linesSkipped} başarısız=${summary.failures.length}`
  );
  return summary;
}

/** ------------------------------------------------------------------ */
/*                      Concurrency helper                            */
/** ------------------------------------------------------------------ */

function pLimit(limit: number) {
  const queue: Array<() => void> = [];
  let running = 0;
  return (fn: () => Promise<unknown>): Promise<unknown> => {
    return new Promise((resolve) => {
      queue.push(() => {
        running += 1;
        Promise.resolve(fn())
          .then(resolve)
          .catch(resolve)
          .finally(() => {
            running -= 1;
            processQueue();
          });
      });
      processQueue();
    });
  };
  function processQueue() {
    while (running < limit && queue.length) {
      const next = queue.shift()!;
      next();
    }
  }
}
