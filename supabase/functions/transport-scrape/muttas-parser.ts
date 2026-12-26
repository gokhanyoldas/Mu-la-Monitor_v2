// supabase/functions/transport-scrape/muttas-parser.ts
// Deno-uyumlu MUTTAŞ yapılandırılmış sefer ayrıştırıcısı (transport-scrape için).
// globalThis.fetch / DOMParser / crypto.subtle kullanır; Node'a özel modül yoktur.
// Aynı mantık scripts/muttas-transit-scrape.ts (src/lib/muttasScrape.ts) ile paylaşılır.

export type DayType = "weekday" | "weekend";
export type Direction = 0 | 1;

export interface ParsedDeparture {
  time: string;
  operatorBadge: "ÖTT" | "MUTTAŞ" | null;
}

export interface ParsedDirection {
  direction: Direction;
  label: string;
  dayType: DayType;
  departures: ParsedDeparture[];
}

export interface ParsedStop {
  stopOrder: number;
  name: string;
  lat?: number;
  lon?: number;
}

export interface ParsedLine {
  lineCode: string;
  routeName: string;
  operator: "MUTTAŞ" | "ÖTT";
  district?: string;
  sourceUrl: string;
  lastUpdated?: string;
  directions: ParsedDirection[];
  stops: Record<Direction, ParsedStop[]>;
}

export interface BusScheduleRow {
  line_code: string;
  route_name: string;
  operator: "MUTTAŞ" | "ÖTT";
  direction: Direction;
  day_type: DayType;
  departures: string[];
  stops: ParsedStop[];
  source_url: string;
  content_hash: string;
  fetched_at: string;
}

export interface MuttasDiff {
  changed: boolean;
  addedDepartures: Array<{ key: string; times: string[] }>;
  removedDepartures: Array<{ key: string; times: string[] }>;
  addedStops: Array<{ key: string; stops: string[] }>;
  removedStops: Array<{ key: string; stops: string[] }>;
  summary: string;
}

const ENCODER = new TextEncoder();
const BASE_URL = "https://ulasim.muttas.com.tr";

async function sha256(input: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", ENCODER.encode(input));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function normalizePayload(line: ParsedLine): string {
  const directions = [...line.directions].sort((a, b) =>
    `${a.dayType}:${a.direction}` < `${b.dayType}:${b.direction}` ? -1 : 1
  );
  return JSON.stringify({
    lineCode: line.lineCode,
    routeName: line.routeName,
    operator: line.operator,
    directions: directions.map((d) => ({
      dayType: d.dayType,
      direction: d.direction,
      departures: d.departures.map((x) => x.time).sort(),
      stops: d.stops ?? [],
    })),
  });
}

export async function computeContentHash(line: ParsedLine): Promise<string> {
  return sha256(normalizePayload(line));
}

function trimT(s: string): string {
  return s.replace(/\s+/g, " ").trim();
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

export function parseLinePage(html: string, sourceUrl: string): ParsedLine {
  const doc = parseHtml(html);
  const main =
    doc.querySelector("main.line-detail") ?? doc.querySelector("main#main-content") ?? doc.querySelector("main") ?? doc.body;

  const lineCodeAttr = elAttr(main, "data-line-code");
  const routeCodeEl = main.querySelector(".route-code");
  const lineCode = trimT(lineCodeAttr ?? routeCodeEl?.textContent ?? "");
  if (!lineCode) throw new Error(`parseLinePage: no line code on ${sourceUrl}`);

  const h1 = main.querySelector("h1");
  const routeName = trimT(h1?.textContent ?? "");
  const brandContextEl = main.querySelector(".line-brand-context > span");
  const brandContext = trimT(brandContextEl?.textContent ?? "");

  const dayEls = Array.from(doc.querySelectorAll('section.schedule-day[id^="day-"]'));
  const directions: ParsedDirection[] = [];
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

      const byTime = new Map<string, ParsedDeparture>();
      const depEls = Array.from(panel.querySelectorAll('.departure-grid > .departure, .departure[data-time]'));
      for (const depEl of depEls) {
        const timeAttr = elAttr(depEl, "data-time");
        const timeEl = depEl.querySelector("time");
        const time = trimT(timeAttr ?? timeEl?.textContent ?? "");
        if (!/^\d{2}:\d{2}$/.test(time)) continue;
        let badge: "ÖTT" | "MUTTAŞ" | null = null;
        const htmlInner = depEl.innerHTML;
        if (/symbol-operator-otta|otta-badge/i.test(htmlInner)) {
          badge = "ÖTT";
          ottCount += 1;
        } else if (/symbol-operator-muttas/i.test(htmlInner)) {
          badge = "MUTTAŞ";
          muttasCount += 1;
        }
        if (!byTime.has(time)) byTime.set(time, { time, operatorBadge: badge });
      }
      directions.push({
        direction,
        label,
        dayType,
        departures: [...byTime.values()].sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0)),
      });
    }
  }

  const stopsSection = doc.querySelector('section#section-stops, section[aria-labelledby*="tab-stops"]');
  if (stopsSection) {
    for (const dir of [0, 1] as Direction[]) {
      const col = stopsSection.querySelector(`.stop-column[data-stop-direction="${dir}"]`);
      if (!col) continue;
      const items = Array.from(col.querySelectorAll("ol.stops-list > li > .manual-stop"));
      stopsByDirection[dir] = items.map((li, i) => ({ stopOrder: i + 1, name: trimT(li.textContent ?? "") }));
    }
  }

  let lastUpdated: string | undefined;
  const meta = doc.querySelector('meta[name="last-modified"]');
  if (meta) lastUpdated = elAttr(meta, "content") ?? undefined;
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

  return {
    lineCode,
    routeName,
    operator,
    district: brandContext || undefined,
    sourceUrl,
    lastUpdated,
    directions,
    stops: stopsByDirection,
  };
}

export interface LineCard {
  lineCode: string;
  routeName: string;
  sourceUrl: string;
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

function depKey(d: ParsedDirection): string {
  return `${d.dayType}:${d.direction}`;
}
function depTimes(d: ParsedDirection): string[] {
  return d.departures.map((x) => x.time);
}
function stopNames(stops: ParsedStop[]): string[] {
  return stops.map((s) => s.name);
}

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
    for (const t of cTimes) if (!pTimes.has(t)) { out.changed = true; out.addedDepartures.push({ key, times: [t] }); }
    for (const t of pTimes) if (!cTimes.has(t)) { out.changed = true; out.removedDepartures.push({ key, times: [t] }); }
    const pStops = new Set(stopNames(p?.stops ?? []));
    const cStops = new Set(stopNames(c?.stops ?? []));
    for (const s of cStops) if (!pStops.has(s)) { out.changed = true; out.addedStops.push({ key, stops: [s] }); }
    for (const s of pStops) if (!cStops.has(s)) { out.changed = true; out.removedStops.push({ key, stops: [s] }); }
  }
  if (prev.lineCode !== curr.lineCode || prev.routeName !== curr.routeName || prev.operator !== curr.operator) out.changed = true;
  const parts: string[] = [];
  for (const a of out.addedDepartures) parts.push(`${a.key}: +${a.times.join(", ")}`);
  for (const r of out.removedDepartures) parts.push(`${r.key}: −${r.times.join(", ")}`);
  for (const a of out.addedStops) parts.push(`${a.key} durak +: ${a.stops.join(", ")}`);
  for (const r of out.removedStops) parts.push(`${r.key} durak −: ${r.stops.join(", ")}`);
  out.summary = parts.length ? parts.join(" ; ") : "değişiklik yok";
  return out;
}

async function sleepMs(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

interface FetchResult {
  ok: boolean;
  status: number | null;
  html: string | null;
  error: string | null;
  notFound: boolean;
}

async function fetchWithRetry(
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
        res = await fetch(url, {
          headers: { "User-Agent": "Mozilla/5.0 (compatible; MuglaMonitor/1.0; +muttas-scraper)" },
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timer);
      }
      if (res.status === 404) return { ok: false, status: 404, html: null, error: null, notFound: true };
      if (res.status === 429 || res.status >= 500) {
        const retryAfter = res.headers.get("retry-after");
        const wait = retryAfter ? Number(retryAfter) * 1000 : Math.min(1000 * 2 ** attempt, 8000);
        lastError = `HTTP ${res.status}`;
        log?.(`[retry] ${url} attempt ${attempt + 1}: HTTP ${res.status}, bekle ${wait}ms`);
        await sleepMs(wait);
        continue;
      }
      if (!res.ok) return { ok: false, status: res.status, html: null, error: `HTTP ${res.status}`, notFound: false };
      return { ok: true, status: res.status, html: await res.text(), error: null, notFound: false };
    } catch (e) {
      lastError = e instanceof Error ? e.message : String(e);
      if (attempt < maxRetries) {
        const wait = Math.min(1000 * 2 ** attempt, 8000);
        log?.(`[retry] ${url} attempt ${attempt + 1}: ${lastError}, bekle ${wait}ms`);
        await sleepMs(wait);
        continue;
      }
      return { ok: false, status: null, html: null, error: lastError ?? "unknown", notFound: false };
    }
  }
  return { ok: false, status: null, html: null, error: lastError ?? "unknown", notFound: false };
}

function pLimit(limit: number) {
  const queue: Array<() => void> = [];
  let running = 0;
  return (fn: () => Promise<unknown>): Promise<unknown> => {
    return new Promise((resolve) => {
      queue.push(() => {
        running += 1;
        Promise.resolve(fn()).then(resolve).catch(resolve).finally(() => {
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

export interface ScrapeOptions {
  baseUrl: string;
  districts: string[];
  concurrency?: number;
  delayMs?: number;
  timeoutMs?: number;
  maxRetries?: number;
  log?: (msg: string) => void;
}

export async function runMuttasScrapeDeno(options: ScrapeOptions) {
  const {
    baseUrl = BASE_URL,
    districts,
    concurrency = 3,
    delayMs = 1000,
    timeoutMs = 15000,
    maxRetries = 3,
    log = () => {},
  } = options;
  const logLine = (msg: string) => log(`[muttas-scrape] ${msg}`);

  const lineUrls = new Map<string, { card: import("./muttas-parser.ts").LineCard }>();
  const districtSem = pLimit(concurrency);
  await Promise.all(
    districts.map((slug) =>
      districtSem(async () => {
        const url = `${baseUrl.replace(/\/$/, "")}/hatlar/${slug}`;
        logLine(`İlçe indexi taranıyor: ${slug}`);
        const result = await fetchWithRetry(url, { timeoutMs, maxRetries, log: logLine });
        if (result.notFound || !result.ok || !result.html) {
          logLine(`İlçe atlandı: ${slug} (${result.error ?? result.status})`);
          return;
        }
        let cards: LineCard[];
        try {
          cards = parseDistrictIndex(result.html, baseUrl);
        } catch (e) {
          logLine(`İlçe ayrıştırma hatası: ${slug}: ${e}`);
          return;
        }
        for (const card of cards) if (!lineUrls.has(card.sourceUrl)) lineUrls.set(card.sourceUrl, { card });
        logLine(`İlçe ${slug}: ${cards.length} hat`);
      })
    )
  );

  const entries = Array.from(lineUrls.values());
  const summary: any = {
    districts: districts.length,
    linesDiscovered: lineUrls.size,
    linesFetched: 0,
    linesWritten: 0,
    linesUnchanged: 0,
    linesSkipped: 0,
    failures: [] as Array<{ url: string; reason: string }>,
  };
  const previous = new Map<string, ParsedLine>();

  for (let i = 0; i < entries.length; i += concurrency) {
    const batch = entries.slice(i, i + concurrency);
    const results = await Promise.all(
      batch.map(async ({ card }) => {
        logLine(`Hat sayfası çekiliyor: ${card.lineCode}`);
        const result = await fetchWithRetry(card.sourceUrl, { timeoutMs, maxRetries, log: logLine });
        summary.linesFetched += 1;
        if (!result.ok || !result.html) {
          summary.failures.push({ url: card.sourceUrl, reason: result.notFound ? "404" : result.error ?? `HTTP ${result.status}` });
          summary.linesSkipped += 1;
          return null;
        }
        try {
          return parseLinePage(result.html, card.sourceUrl);
        } catch (e) {
          summary.failures.push({ url: card.sourceUrl, reason: `parse error: ${e}` });
          summary.linesSkipped += 1;
          return null;
        }
      })
    );

    for (const parsed of results) {
      if (!parsed) continue;
      let contentHash: string;
      try {
        contentHash = await computeContentHash(parsed);
      } catch (e) {
        summary.failures.push({ url: parsed.sourceUrl, reason: `hash error: ${e}` });
        summary.linesSkipped += 1;
        continue;
      }
      const prev = previous.get(parsed.sourceUrl);
      if (prev) {
        const prevHash = await computeContentHash(prev);
        if (prevHash === contentHash) {
          logLine(`Değişiklik yok: ${parsed.lineCode}`);
          summary.linesUnchanged += 1;
          continue;
        }
        logLine(`Değişiklik: ${parsed.lineCode} — ${diffLines(prev, parsed).summary}`);
      }
      const fetchedAt = new Date().toISOString();
      const rows: BusScheduleRow[] = parsed.directions.map((d) => ({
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
      }));
      try {
        await upsertBusSchedule(rows);
        logLine(`Yazıldı: ${parsed.lineCode} (${rows.length} satır)`);
      } catch (e) {
        logLine(`DB yazım hatası: ${parsed.sourceUrl}: ${e}`);
        summary.failures.push({ url: parsed.sourceUrl, reason: `db error: ${e}` });
        summary.linesSkipped += 1;
        continue;
      }
      summary.linesWritten += 1;
    }
    if (i + concurrency < entries.length) await sleepMs(delayMs);
  }
  return summary;
}

export async function upsertBusSchedule(rows: BusScheduleRow[]): Promise<void> {
  // Empty departures must never overwrite a verified row: a partial page/parse
  // would otherwise blank out an entire line direction in public.bus_schedule.
  const validRows = rows.filter((r) => r.departures.length > 0);
  if (validRows.length === 0) return;
  const { getServiceClient } = await import("../_shared/cache.ts");
  const supabase = getServiceClient();
  if (!supabase) return;
  const { data: existing, error: selectError } = await supabase
    .from("bus_schedule")
    .select("line_code,direction,day_type,content_hash")
    .in("line_code", Array.from(new Set(validRows.map((r) => r.line_code))));
  if (selectError) throw selectError;
  const existingByKey = new Map(
    (existing ?? []).map((r) => [`${r.line_code}:${r.direction}:${r.day_type}`, r.content_hash]),
  );
  const rowsToUpsert = validRows.filter(
    (r) => existingByKey.get(`${r.line_code}:${r.direction}:${r.day_type}`) !== r.content_hash,
  );
  if (rowsToUpsert.length === 0) return;
  const { error } = await supabase
    .from("bus_schedule")
    .upsert(
      rowsToUpsert.map((r) => ({
        line_code: r.line_code,
        route_name: r.route_name,
        operator: r.operator,
        direction: r.direction,
        day_type: r.day_type,
        departures: r.departures,
        stops: r.stops,
        source_url: r.source_url,
        content_hash: r.content_hash,
        fetched_at: r.fetched_at,
      })),
      { onConflict: "line_code, direction, day_type" }
    );
  if (error) throw error;
}
