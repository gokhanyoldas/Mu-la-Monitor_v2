import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { formatDuration, parseTripsFromHtml } from "./obilet-parser.ts";
import { getCorsHeaders, handleCorsPreflight } from "../_shared/cors.ts";
import { authorizeRequest, buildRateLimitResponse, checkRateLimit } from "../_shared/auth.ts";
import { readLiveCache, writeLiveCache, getServiceClient } from "../_shared/cache.ts";
import { recordSourceHealth } from "../_shared/source-health.ts";
import { mapWithConcurrency } from "../_shared/fetch.ts";
import { logCron, logWarn, logError } from "../_shared/log.ts";
import { normalizeAirportCodes, scrapeAdsbAirports } from "./airports.ts";
import { runMuttasScrapeDeno } from "./muttas-parser.ts";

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
      const cached = await readLiveCache<{ routes: unknown[] }>(BUS_CACHE_TYPE, BUS_CACHE_TTL);
      if (cached?.fresh) {
        // Heartbeat: taze cache servis ediliyor (cron 30 dk'ta yeniden tarar).
        await recordSourceHealth(getServiceClient(), { name: BUS_CACHE_TYPE, ok: true });
        logCron("transport-scrape", "ok", { type: "bus", cache_hit: true, written: 0, skipped: 1 });
        return new Response(JSON.stringify({
          routes: cached.data.routes,
          source: "Kalıcı cache (MUTTAŞ + obilet.com)",
          source_period: "30 dk tazeleme",
          cached_at: cached.fetched_at,
          scraped_at: cached.fetched_at,
        }), { headers: { ...cors, "Content-Type": "application/json" } });
      }

      // MUTTAŞ resmi hat sayfalarından canlı otobüs saatleri çek
      const MUTTAS_LINES = [
        { line: "48-7", from: "Menteşe", to: "Marmaris", url: "https://ulasim.muttas.com.tr/hat/48-7-mentese-marmaris-226" },
        { line: "48-2", from: "Menteşe", to: "Bodrum", url: "https://ulasim.muttas.com.tr/hat/48-2-mentese-bodrum-226" },
        { line: "48-3", from: "Menteşe", to: "Fethiye", url: "https://ulasim.muttas.com.tr/hat/48-3-mentese-fethiye-226" },
        { line: "48-4", from: "Menteşe", to: "Dalaman", url: "https://ulasim.muttas.com.tr/hat/48-4-mentese-dalaman-226" },
        { line: "48-5", from: "Menteşe", to: "Milas", url: "https://ulasim.muttas.com.tr/hat/48-5-mentese-milas-226" },
        { line: "48-6", from: "Menteşe", to: "Datça", url: "https://ulasim.muttas.com.tr/hat/48-6-mentese-datca-226" },
        { line: "48-8", from: "Menteşe", to: "Köyceğiz", url: "https://ulasim.muttas.com.tr/hat/48-8-mentese-koycegiz-226" },
      ];

      const routes: {
        line: string; from: string; to: string;
        weekday: string[]; saturday: string[]; sunday: string[];
        // Gidiş (from kalkış) ve Dönüş (to kalkış) ayrı listeler
        outbound_weekday: string[]; outbound_saturday: string[]; outbound_sunday: string[];
        return_weekday: string[]; return_saturday: string[]; return_sunday: string[];
        carrier: string; source: string; type: string;
        departures?: string[]; duration?: string; price?: string;
      }[] = [];

      for (const l of MUTTAS_LINES) {
        try {
          const res = await fetch(l.url, { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(10000) });
          if (!res.ok) continue;
          const html = await res.text();
          const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

          // İki kalkış bloğunu ayır: "<From> Kalkış" ve "<To> Kalkış"
          const fromKalkis = new RegExp(`${l.from}\\s+Kalkış`, "i");
          const toKalkis = new RegExp(`${l.to}\\s+Kalkış`, "i");
          const parts = text.split(/(?=Menteşe\s+Kalkış|Marmaris\s+Kalkış|Bodrum\s+Kalkış|Fethiye\s+Kalkış|Dalaman\s+Kalkış|Milas\s+Kalkış|Datça\s+Kalkış|Köyceğiz\s+Kalkış)/i);

          const extractTimes = (block: string) =>
            Array.from(new Set(block.match(/\b\d{2}:\d{2}\b/g) ?? [])).sort();

          // İlk blok = from kalkış (gidiş), ikinci = to kalkış (dönüş)
          const outbound = parts.find(p => fromKalkis.test(p)) ?? text;
          const ret = parts.find(p => toKalkis.test(p)) ?? "";
          const outboundTimes = extractTimes(outbound);
          const returnTimes = extractTimes(ret);

          // Dönüş bloğu bulunamadıysa outbound'u dönüş olarak kullan (çift yönlü simetrik hatlar)
          const finalReturn = returnTimes.length > 0 ? returnTimes : outboundTimes;
          routes.push({
            line: l.line, from: l.from, to: l.to,
            weekday: outboundTimes, saturday: outboundTimes, sunday: outboundTimes,
            outbound_weekday: outboundTimes, outbound_saturday: outboundTimes, outbound_sunday: outboundTimes,
            return_weekday: finalReturn, return_saturday: finalReturn, return_sunday: finalReturn,
            carrier: "MUTTAŞ", source: l.url, type: "ilçe",
          });
        } catch { /* tek hat hatası diğerlerini etkilemez */ }
      }

      // obilet.com'dan canlı şehirlerarası seferleri ekle
      const intercity = await scrapeIntercityBuses();
      routes.push(...intercity);
      if (routes.length === 0) {
        throw new Error("bus scrape produced no routes");
      }

      // Kalıcı cache'e yaz — cron bu veriyi arka planda güncel tutar,
      // frontend her açılışta obilet'e istek atmaz ve sunucu yeniden başlasa
      // bile en son canlı veri mock'a düşmeden gösterilir.
      const cacheWrite = await writeLiveCache(BUS_CACHE_TYPE, { routes, scraped_at: new Date().toISOString() }, BUS_CACHE_TTL, "MUTTAŞ + obilet.com");
      // Heartbeat (collector): bus scrape başarılı.
      await recordSourceHealth(getServiceClient(), { name: BUS_CACHE_TYPE, ok: true });
      logCron("transport-scrape", cacheWrite.reason === "error" ? "partial" : "ok", {
        type: "bus",
        routes: routes.length,
        written: cacheWrite.written ? 1 : 0,
        skipped: cacheWrite.skipped ? 1 : 0,
      });

      return new Response(JSON.stringify({
        routes,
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
