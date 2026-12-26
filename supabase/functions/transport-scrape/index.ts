import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { formatDuration, parseTripsFromHtml } from "./obilet-parser.ts";
import { getCorsHeaders, handleCorsPreflight } from "../_shared/cors.ts";
import { authorizeRequest, buildRateLimitResponse, checkRateLimit } from "../_shared/auth.ts";
import { readLiveCache, writeLiveCache, writeCacheError, getServiceClient } from "../_shared/cache.ts";
import { recordSourceHealth } from "../_shared/source-health.ts";
import { mapWithConcurrency } from "../_shared/fetch.ts";
import { logCron, logWarn, logError } from "../_shared/log.ts";
import { normalizeAirportCodes, scrapeAdsbAirports } from "./airports.ts";
import {
  runMuttasScrapeDeno,
  parseLinePage,
  computeContentHash,
  type ParsedLine,
  type Direction,
  type DayType,
  type BusScheduleRow,
} from "./muttas-parser.ts";

const MUTTAS_DISTRICTS = [
  "mentese",
  "bodrum",
  "fethiye",
  "marmaris",
  "milas",
  "seydikemer",
  "ortaca",
  "dalaman",
  "koycegiz",
  "ula",
  "datca",
  "yatagan",
  "kavaklidere",
];

const BUS_CACHE_TYPE = "bus_schedule";
const BUS_CACHE_TTL = 30 * 60 * 1000; // 30 dk — panel canlı olduğundan sık tazeleme gerekmez

async function scrapeFlight(apiKey: string, airportCode: string): Promise<any> {
  try {
    const res = await fetch("https://api.firecrawl.dev/v1/scrape", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        url: airportCode === "DLM"
          ? "https://www.dalaman-airport.com/ucus-bilgileri"
          : "https://www.milas-bodrumairport.com/ucus-bilgileri",
        formats: [{ type: "json", prompt: `Extract all current flights from this airport page. For each flight return: flightNo, airline, destination, scheduled (HH:MM), estimated (HH:MM), status (one of: on_time, delayed, landed, boarding, departed, cancelled), gate, terminal. Also classify each as departure or arrival.` }],
        waitFor: 3000,
      }),
      signal: AbortSignal.timeout(15000),
    });

    if (!res.ok) {
      logWarn("transport-scrape", "firecrawl_scrape_error", { airport: airportCode, status: res.status });
      return null;
    }

    const data = await res.json();
    const json = data?.data?.json || data?.json;
    return json;
  } catch (e) {
    logWarn("transport-scrape", "flight_scrape_error", {
      airport: airportCode,
      message: e instanceof Error ? e.message : String(e),
    });
    return null;
  }
}

// obilet.com Muğla şehirlerarası rota listesi (statik HTML'deki rota bağlantıları)
const INTERCITY_ROUTES: { to: string; slug: string }[] = [
  { to: "İstanbul", slug: "istanbul" },
  { to: "Ankara", slug: "ankara" },
  { to: "İzmir", slug: "izmir" },
  { to: "Antalya", slug: "antalya" },
  { to: "Denizli", slug: "denizli" },
  { to: "Bursa", slug: "bursa" },
  { to: "Aydın", slug: "aydin" },
  { to: "Konya", slug: "konya" },
  { to: "Afyonkarahisar", slug: "afyonkarahisar" },
  { to: "Adana", slug: "adana" },
  { to: "Eskişehir", slug: "eskisehir" },
  { to: "Kayseri", slug: "kayseri" },
];

// obilet.com'dan tek yönlü bir rotanın seferlerini çek; başarısızsa null.
async function fetchObiletTrips(fromSlug: string, toSlug: string): Promise<any[] | null> {
  try {
    const url = `https://www.obilet.com/otobus-bileti/${fromSlug}-${toSlug}`;
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; MuglaMonitor/1.0)" },
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) return null;
    const html = await res.text();
    const trips = parseTripsFromHtml(html);
    return trips.length > 0 ? trips : null;
  } catch {
    return null;
  }
}

// Tek şehirlerarası rotanın seferlerini çek ve normalize et; başarısızsa null.
// Hem gidiş (Muğla → şehir) hem dönüş (şehir → Muğla) yönü ayrı sayfalardan çekilir.
async function fetchIntercityRoute(route: { to: string; slug: string }): Promise<any | null> {
  // Gidiş yönü: Muğla → şehir
  const outboundTrips = await fetchObiletTrips("mugla", route.slug);
  if (!outboundTrips) return null;

  // Dönüş yönü: şehir → Muğla (gerçek veri; çekilemezse gidiş saatlerine düşer)
  const returnTrips = await fetchObiletTrips(route.slug, "mugla");

  // Kalkış saatlerini sıralı ve eşsiz olarak topla
  const departures = Array.from(new Set(outboundTrips.map((t) => t.departure))).sort();
  const returnDepartures = returnTrips
    ? Array.from(new Set(returnTrips.map((t) => t.departure))).sort()
    : departures;

  // En düşük fiyatlı seferi referans al (bilet fiyatları gün içinde değişir)
  const best = outboundTrips.reduce((a, b) => (b.price > 0 && b.price < a.price ? b : a), outboundTrips[0]);
  const bestReturn = returnTrips
    ? returnTrips.reduce((a, b) => (b.price > 0 && b.price < a.price ? b : a), returnTrips[0])
    : best;

  return {
    line: `MUĞLA-${route.to.toUpperCase()}`,
    from: "Muğla",
    to: route.to,
    departures,
    weekday: departures,
    saturday: departures,
    sunday: departures,
    outbound_weekday: departures,
    outbound_saturday: departures,
    outbound_sunday: departures,
    // Dönüş yönü gerçek obilet sayfasından çekilir (şehir → Muğla kalkışları)
    return_weekday: returnDepartures,
    return_saturday: returnDepartures,
    return_sunday: returnDepartures,
    return_price: bestReturn.price > 0 ? `₺${Math.round(bestReturn.price)}` : "—",
    carrier: Array.from(new Set(outboundTrips.map((t) => t.carrier))).slice(0, 3).join(", "),
    duration: formatDuration(outboundTrips[0].departure, outboundTrips[0].arrival),
    price: best.price > 0 ? `₺${Math.round(best.price)}` : "—",
    type: "şehirlerarası",
    source: `https://www.obilet.com/otobus-bileti/mugla-${route.slug}`,
  };
}

// obilet.com'dan şehirlerarası seferleri paralel çek; her şehir için gidiş yönü seferleri döndürür.
async function scrapeIntercityBuses(): Promise<any[]> {
  const settled = await mapWithConcurrency(
    INTERCITY_ROUTES,
    3,
    (route) => fetchIntercityRoute(route),
  );
  return settled.filter((r): r is any => r !== null);
}

type LegacyBusRoute = {
  line: string;
  from: string;
  to: string;
  weekday: string[];
  saturday: string[];
  sunday: string[];
  outbound_weekday: string[];
  outbound_saturday: string[];
  outbound_sunday: string[];
  return_weekday: string[];
  return_saturday: string[];
  return_sunday: string[];
  carrier: string;
  source: string;
  type: string;
  partial?: boolean;
};

const MUTTAS_BUS_LINES = [
  { line: "48-7", from: "Menteşe", to: "Marmaris", url: "https://ulasim.muttas.com.tr/hat/48-7-mentese-marmaris-226" },
  { line: "48-2", from: "Menteşe", to: "Bodrum", url: "https://ulasim.muttas.com.tr/hat/48-2-mentese-bodrum-226" },
  { line: "48-3", from: "Menteşe", to: "Fethiye", url: "https://ulasim.muttas.com.tr/hat/48-3-mentese-fethiye-226" },
  { line: "48-4", from: "Menteşe", to: "Dalaman", url: "https://ulasim.muttas.com.tr/hat/48-4-mentese-dalaman-226" },
  { line: "48-5", from: "Menteşe", to: "Milas", url: "https://ulasim.muttas.com.tr/hat/48-5-mentese-milas-226" },
  { line: "48-6", from: "Menteşe", to: "Datça", url: "https://ulasim.muttas.com.tr/hat/48-6-mentese-datca-226" },
  { line: "48-8", from: "Menteşe", to: "Köyceğiz", url: "https://ulasim.muttas.com.tr/hat/48-8-mentese-koycegiz-226" },
];

function departuresFor(
  parsed: ParsedLine,
  direction: Direction,
  dayType: DayType,
): string[] {
  const entry = parsed.directions.find(
    (d) => d.direction === direction && d.dayType === dayType,
  );
  return entry ? entry.departures.map((d) => d.time) : [];
}

function hasDepartures(route: Pick<LegacyBusRoute, "weekday" | "outbound_weekday" | "return_weekday">): boolean {
  return (
    route.weekday.length > 0 ||
    route.outbound_weekday.length > 0 ||
    route.return_weekday.length > 0
  );
}

function legacyRouteFromParsed(
  parsed: ParsedLine,
  fallback: { from: string; to: string },
): LegacyBusRoute | null {
  const outboundWeekday = departuresFor(parsed, 0, "weekday");
  const outboundWeekend = departuresFor(parsed, 0, "weekend");
  const returnWeekday = departuresFor(parsed, 1, "weekday");
  const returnWeekend = departuresFor(parsed, 1, "weekend");
  if (outboundWeekday.length === 0 && outboundWeekend.length === 0) return null;

  const outbound = outboundWeekday.length > 0 ? outboundWeekday : outboundWeekend;
  const weekendOutbound = outboundWeekend.length > 0 ? outboundWeekend : outbound;
  const returnTimes = returnWeekday.length > 0 ? returnWeekday : returnWeekend;
  const returnFallback = returnTimes.length > 0 ? returnTimes : outbound;

  return {
    line: parsed.lineCode,
    from: fallback.from,
    to: fallback.to,
    weekday: outbound,
    saturday: weekendOutbound,
    sunday: weekendOutbound,
    outbound_weekday: outboundWeekday,
    outbound_saturday: outboundWeekend,
    outbound_sunday: outboundWeekend,
    return_weekday: returnTimes.length > 0 ? returnTimes : returnFallback,
    return_saturday: returnWeekend.length > 0 ? returnWeekend : returnFallback,
    return_sunday: returnWeekend.length > 0 ? returnWeekend : returnFallback,
    carrier: parsed.operator,
    source: parsed.sourceUrl,
    type: "ilçe",
    partial: returnTimes.length === 0,
  };
}

function routeFromScheduleRows(rows: any[]): LegacyBusRoute | null {
  if (rows.length === 0) return null;
  const byKey = new Map(rows.map((r) => [`${r.direction}:${r.day_type}`, r]));
  const outboundWeekday = byKey.get("0:weekday")?.departures ?? [];
  const outboundWeekend = byKey.get("0:weekend")?.departures ?? [];
  const returnWeekday = byKey.get("1:weekday")?.departures ?? [];
  const returnWeekend = byKey.get("1:weekend")?.departures ?? [];
  if (
    outboundWeekday.length === 0 &&
    outboundWeekend.length === 0 &&
    returnWeekday.length === 0 &&
    returnWeekend.length === 0
  ) {
    return null;
  }
  const first = rows[0];
  const routeName: string = first.route_name ?? first.line_code ?? "";
  const [from, to] = routeName.split(/\s+-\s+/);
  return {
    line: first.line_code,
    from: from?.trim() || "Menteşe",
    to: to?.trim() || first.line_code,
    weekday: outboundWeekday,
    saturday: outboundWeekend,
    sunday: outboundWeekend,
    outbound_weekday: outboundWeekday,
    outbound_saturday: outboundWeekend,
    outbound_sunday: outboundWeekend,
    return_weekday: returnWeekday,
    return_saturday: returnWeekend,
    return_sunday: returnWeekend,
    carrier: first.operator ?? "MUTTAŞ",
    source: first.source_url ?? "",
    type: "ilçe",
    partial:
      outboundWeekday.length === 0 &&
      outboundWeekend.length === 0 &&
      (returnWeekday.length === 0 && returnWeekend.length === 0),
  };
}

async function readCanonicalBusRoutes(): Promise<LegacyBusRoute[]> {
  const sb = getServiceClient();
  if (!sb) return [];
  const { data, error } = await sb
    .from("bus_schedule")
    .select("line_code,route_name,operator,direction,day_type,departures,source_url");
  if (error || !Array.isArray(data)) return [];
  const grouped = new Map<string, any[]>();
  for (const row of data) {
    if (!row?.line_code || !Array.isArray(row.departures) || row.departures.length === 0) continue;
    const list = grouped.get(row.line_code) ?? [];
    list.push(row);
    grouped.set(row.line_code, list);
  }
  return Array.from(grouped.entries())
    .map(([, rows]) => routeFromScheduleRows(rows))
    .filter((r): r is LegacyBusRoute => r !== null && hasDepartures(r));
}

function isIntercityRoute(route: { line: string; type?: string }): boolean {
  return route.type === "şehirlerarası" || route.line.startsWith("MUĞLA-");
}

function mergeBusRoutes(
  canonical: LegacyBusRoute[],
  fresh: LegacyBusRoute[],
  intercity: any[],
  cachedIntercity: any[],
): LegacyBusRoute[] {
  const freshByLine = new Map(fresh.map((r) => [r.line, r]));
  const canonicalByLine = new Map(canonical.map((r) => [r.line, r]));
  const merged = new Map<string, LegacyBusRoute>();

  for (const route of canonical) merged.set(route.line, route);
  for (const route of fresh) {
    if (hasDepartures(route)) merged.set(route.line, route);
  }

  const intercityByLine = new Map<string, any>();
  for (const route of intercity) {
    if (route && hasDepartures(route) && isIntercityRoute(route)) intercityByLine.set(route.line, route);
  }
  for (const route of cachedIntercity) {
    if (route && hasDepartures(route) && isIntercityRoute(route) && !intercityByLine.has(route.line)) {
      intercityByLine.set(route.line, route);
    }
  }
  for (const route of intercityByLine.values()) merged.set(route.line, route);

  return Array.from(merged.values()).filter((route) => hasDepartures(route));
}

serve(async (req) => {
  const preflight = handleCorsPreflight(req, true);
  if (preflight) return preflight;

  const authCheck = await authorizeRequest(req, {
    allowInternal: true,
    allowUser: true,
    allowCors: true,
  });
  if (!authCheck.ok) return authCheck.response;

  const rl = checkRateLimit(`transport-scrape:${authCheck.auth.userId}`, 30, 60_000);
  if (!rl.allowed) return buildRateLimitResponse(req, rl.retryAfterSec, true);

  const cors = getCorsHeaders(req);
  const { type, airports, source } = await req.json().catch(() => ({}));
  const apiKey = Deno.env.get("FIRECRAWL_API_KEY");

  try {
    if (type === "flights" && source === "adsb") {
      // adsb.fi açık verisi — Firecrawl key gerektirmeden canlı/havada uçak sayısı.
      const codes = normalizeAirportCodes(airports);
      const airportData = await scrapeAdsbAirports(codes);
      // Heartbeat (collector): 'flights' kaynağı için success kaydı.
      await recordSourceHealth(getServiceClient(), { name: "flights", ok: true });
      return new Response(JSON.stringify({
        airports: airportData,
        source: "adsb.fi (ADS-B, canlı)",
        scraped_at: new Date().toISOString(),
      }), { headers: { ...cors, "Content-Type": "application/json" } });
    }

    // Yalnızca Firecrawl tabanlı flights için gerekli; bus/adsb doğrudan okunur
    if (type === "flights" && !apiKey) {
      await recordSourceHealth(getServiceClient(), { name: "flights", ok: false, error: "FIRECRAWL_API_KEY not configured" });
      return new Response(JSON.stringify({ error: "FIRECRAWL_API_KEY not configured" }), {
        status: 500,
        headers: { ...cors, "Content-Type": "application/json" },
      });
    }

    if (type === "flights") {
      const codes = normalizeAirportCodes(airports);
      const results = await mapWithConcurrency(codes, 2, (c: string) => scrapeFlight(apiKey, c));
      // Heartbeat (collector): Firecrawl uçuş taraması tamamlandı.
      await recordSourceHealth(getServiceClient(), { name: "flights", ok: true });

      const airportData = codes.map((code, i) => {
        const raw = results[i];
        if (!raw) return { code, name: code === "DLM" ? "Dalaman Havalimanı" : "Milas-Bodrum Havalimanı", departures: [], arrivals: [] };

        const departures = (raw.departures || raw.flights?.filter((f: any) => f.type === "departure") || []).map((f: any) => ({
          flightNo: f.flightNo || f.flight_no || "",
          airline: f.airline || "",
          destination: f.destination || "",
          scheduled: f.scheduled || "",
          estimated: f.estimated || f.scheduled || "",
          status: f.status || "on_time",
          gate: f.gate || "",
          terminal: f.terminal || "",
        }));

        const arrivals = (raw.arrivals || raw.flights?.filter((f: any) => f.type === "arrival") || []).map((f: any) => ({
          flightNo: f.flightNo || f.flight_no || "",
          airline: f.airline || "",
          destination: f.destination || "",
          scheduled: f.scheduled || "",
          estimated: f.estimated || f.scheduled || "",
          status: f.status || "on_time",
          gate: f.gate || "",
          terminal: f.terminal || "",
        }));

        return {
          code,
          name: code === "DLM" ? "Dalaman Havalimanı" : "Milas-Bodrum Havalimanı",
          departures,
          arrivals,
        };
      });

      logCron("transport-scrape", "ok", { type: "flights", airports: airportData.length, written: 0, skipped: 0 });
      return new Response(JSON.stringify({ airports: airportData, scraped_at: new Date().toISOString() }), {
        headers: { ...cors, "Content-Type": "application/json" },
      });
    }

    if (type === "bus") {
      // Önce kalıcı cache'i oku; tazeyse obilet/MUTTAŞ'a istek atma.
      // (Cron her 30 dk'da cache'i tazeler; frontend de bu cache'ten hızlı okur.)
      const cached = await readLiveCache<{ routes: LegacyBusRoute[]; scraped_at?: string }>(
        BUS_CACHE_TYPE,
        Number.MAX_SAFE_INTEGER,
      ).catch(() => null);
      const cachedRoutes = Array.isArray(cached?.data?.routes)
        ? cached.data.routes.filter((r) => r && hasDepartures(r))
        : [];

      // MUTTAŞ resmi hat sayfalarından canlı otobüs saatleri çek.
      // Yapılandırılmış ayrıştırıcı (DOM + data-time) kullanılır; sayfa yapısı
      // değişirse boş dizi üretmek yerine o hat atlanır ve mevcut satır korunur.
      const freshRoutes: LegacyBusRoute[] = [];
      const scrapedRows: BusScheduleRow[] = [];
      const nowIso = new Date().toISOString();
      for (const l of MUTTAS_BUS_LINES) {
        try {
          const res = await fetch(l.url, {
            headers: { "User-Agent": "Mozilla/5.0 (compatible; MuglaMonitor/1.0)" },
            signal: AbortSignal.timeout(10000),
          });
          if (!res.ok) continue;
          const html = await res.text();
          const parsed = parseLinePage(html, l.url);
          const route = legacyRouteFromParsed(parsed, { from: l.from, to: l.to });
          if (route) freshRoutes.push(route);
          for (const d of parsed.directions) {
            const departures = d.departures.map((x) => x.time);
            if (departures.length === 0) continue;
            scrapedRows.push({
              line_code: parsed.lineCode,
              route_name: parsed.routeName,
              operator: parsed.operator,
              direction: d.direction,
              day_type: d.dayType,
              departures,
              stops: parsed.stops[d.direction] ?? [],
              source_url: parsed.sourceUrl,
              content_hash: await computeContentHash(parsed),
              fetched_at: nowIso,
            });
          }
        } catch (e) {
          logWarn("transport-scrape", "muttas_line_parse_error", {
            line: l.line,
            message: e instanceof Error ? e.message : String(e),
          });
        }
      }
      // Boş yönü public.bus_schedule'a yazma; aynı content_hash'i olan satırlar
      // da yeniden yazılmaz (idempotent cron).
      if (scrapedRows.length > 0) {
        const { upsertBusSchedule } = await import("./muttas-parser.ts");
        await upsertBusSchedule(scrapedRows);
      }

      // Kalıcı cache + kanonik public.bus_schedule + güncel obilet verisini birleştir.
      const [canonical, intercity] = await Promise.all([
        readCanonicalBusRoutes(),
        scrapeIntercityBuses().catch(() => [] as any[]),
      ]);
      const merged = mergeBusRoutes(canonical, freshRoutes, intercity, cachedRoutes);

      if (merged.length === 0) {
        const cachedPayload = (cached?.data ?? {}) as { routes?: LegacyBusRoute[] };
        const validCached = (Array.isArray(cachedPayload.routes) ? cachedPayload.routes : []).filter(
          (r) => r && hasDepartures(r),
        );
        if (validCached.length > 0) {
          // Boş/yanıltıcı veri yazma: son sağlam cache'i koru ve hatayı kaydet.
          await writeCacheError(BUS_CACHE_TYPE, "bus scrape produced no valid routes; kept last known good cache");
          await recordSourceHealth(getServiceClient(), {
            name: BUS_CACHE_TYPE,
            ok: false,
            error: "bus scrape produced no valid routes",
          });
          logWarn("transport-scrape", "bus_no_valid_routes_preserved_cache", { count: validCached.length });
          return new Response(JSON.stringify({
            routes: validCached,
            source: "Kalıcı cache (MUTTAŞ + obilet.com) — son başarılı",
            source_period: "30 dk tazeleme",
            cached_at: cached?.fetched_at ?? null,
            scraped_at: new Date().toISOString(),
            stale: true,
            preserve_cache: true,
            error: "bus scrape produced no valid routes",
          }), { headers: { ...cors, "Content-Type": "application/json" } });
        }
        throw new Error("bus scrape produced no valid routes");
      }

      // Kalıcı cache'e yaz — cron bu veriyi arka planda güncel tutar,
      // frontend her açılışta obilet'e istek atmaz ve sunucu yeniden başlasa
      // bile en son canlı veri mock'a düşmeden gösterilir.
      const cacheWrite = await writeLiveCache(
        BUS_CACHE_TYPE,
        { routes: merged, scraped_at: nowIso },
        BUS_CACHE_TTL,
        "MUTTAŞ + obilet.com",
        true, // zaman damgası her 30 dk'da güncellensin; sefer listesi valid ise
      );
      await recordSourceHealth(getServiceClient(), {
        name: BUS_CACHE_TYPE,
        ok: cacheWrite.reason !== "error",
        error: cacheWrite.reason === "error" ? cacheWrite.error : undefined,
      });
      logCron("transport-scrape", cacheWrite.reason === "error" ? "partial" : "ok", {
        type: "bus",
        routes: merged.length,
        written: cacheWrite.written ? 1 : 0,
        skipped: cacheWrite.skipped ? 1 : 0,
      });

      return new Response(JSON.stringify({
        routes: merged,
        source: "MUTTAŞ resmi hat sayfaları + obilet.com (canlı)",
        source_period: "Güncel hat saatleri",
        scraped_at: new Date().toISOString(),
      }), {
        headers: { ...cors, "Content-Type": "application/json" },
      });
    }

    if (type === "muttas") {
      // UYARI: Bu tür 30-dk Edge Function cron'una bağlanmayın.
      // Tam 13-ilçe senkronizasyonu günde bir kez (.github/workflows/muttas-transit-sync.yml,
      // 15 1 * * * UTC = 04:15 Europe/Istanbul) GitHub Actions üzerinden çalıştırılır.
      // Bu, ücretsiz Supabase kota ve MUTTAŞ sunucu yükünü korur.
      // Yapılandırılmış MUTTAŞ hat tarayıcısı: ilçe indexleri → /hat/* sayfaları,
      // SHA-256 content_hash, değişiklik yoksa yazma yok, public.bus_schedule'a upsert.
      const result = await runMuttasScrapeDeno({
        baseUrl: "https://ulasim.muttas.com.tr",
        districts: MUTTAS_DISTRICTS,
        concurrency: 3,
        delayMs: 1000,
        timeoutMs: 15000,
        maxRetries: 3,
        log: (msg) => console.log(msg),
      });
      await recordSourceHealth(getServiceClient(), {
        name: "muttas_bus_schedule",
        ok: result.linesWritten > 0 || result.linesUnchanged > 0,
        error: result.failures.length > 0 ? `${result.failures.length} başarısız URL` : undefined,
      });
      return new Response(JSON.stringify({
        source: "ulasim.muttas.com.tr (yapılandırılmış MUTTAŞ tarayıcısı)",
        districts: result.districts,
        linesDiscovered: result.linesDiscovered,
        linesFetched: result.linesFetched,
        linesWritten: result.linesWritten,
        linesUnchanged: result.linesUnchanged,
        linesSkipped: result.linesSkipped,
        failures: result.failures,
        scraped_at: new Date().toISOString(),
      }), {
        headers: { ...cors, "Content-Type": "application/json" },
      });
    }

    return new Response(JSON.stringify({ error: "Invalid type. Use 'flights', 'bus' or 'muttas'." }), {
      status: 400,
      headers: { ...cors, "Content-Type": "application/json" },
    });
  } catch (e) {
    logError("transport-scrape", e, { phase: "handler" });
    return new Response(JSON.stringify({ error: e instanceof Error ? e.message : "Unknown error" }), {
      status: 500,
      headers: { ...cors, "Content-Type": "application/json" },
    });
  }
});
