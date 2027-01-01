// news-scrape — Muğla yerel haber kaynakları + belediye duyuruları + RSS.
// User-agent rotasyonu, üstel geri çekilmeli yeniden deneme, zaman aşımı,
// sınırlı eşzamanlılık ve kaynak-bazlı devre kesici ile social_posts
// tablosuna yazar (content_hash unique — otomatik dedupe).
//
// Toplu çalıştırma (batching): ?batch=A|B|C|D parametresi kaynakları 4 gruba
// bölerek her çağrının duvar-saati süresini kısaltır ve zaman aşımını önler.
// Parametre verilmezse tüm kaynaklar (geriye dönük uyumlu) işlenir.

import { enrichHtmlItems, parseHtmlListItems } from "./html.ts";
import { handleCorsPreflight } from "../_shared/cors.ts";
import { authorizeRequest } from "../_shared/auth.ts";
import { getServiceClient } from "../_shared/cache.ts";
import { analyzeText } from "../_shared/nlp.ts";
import { canonicalizeUrl } from "../_shared/url.ts";
import { fetchWithRetry, mapWithConcurrency, type FetchOutcome } from "../_shared/fetch.ts";
import { resilientSource, describeSourceFailure } from "../_shared/source-endpoints.ts";
import { loadOpenCircuitNames, recordSourceHealth } from "../_shared/source-health.ts";
import { logCron, logWarn } from "../_shared/log.ts";

const USER_AGENTS = [
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15",
  "Mozilla/5.0 (X11; Linux x86_64; rv:127.0) Gecko/20100101 Firefox/127.0",
  "MuglaMonitorBot/1.0 (+https://mu-la-monitor-v2.vercel.app)",
];
let uaIdx = 0;
const nextUA = () => USER_AGENTS[uaIdx++ % USER_AGENTS.length];

// Eşzamanlı kaynak çekimi üst sınırı (zaman aşımı bütçesini korur)
const FETCH_CONCURRENCY = 4;

// HTML kaynaklarında detay sayfasından tarih için üst sınırlar: istekleri
// düşük tutmak için kaynak başına en fazla 6 detay ve toplamda 14 günden
// eskileri atlanır.
const MAX_DETAIL_FETCHES_PER_SOURCE = 6;
const MAX_ITEM_AGE_DAYS = 14;

import { isInEmergencyScope } from "../_shared/emergency-scope.ts";

interface FeedSource {
  name: string;
  url: string;
  type: "rss" | "html";
  platform: "news" | "emergency";
  /** Resmi alternatif adres (ör. RSS). Ana adres başarısız/boşsa denenir. */
  fallback?: { url: string; type: "rss" | "html" };
}

/** Çok-adresli (RSS + HTML) kaynakları RESILIENT_SOURCES tanımlarından kurar. */
function resilientFeedSource(name: string, platform: "news" | "emergency"): FeedSource {
  const r = resilientSource(name);
  if (!r) throw new Error(`unknown resilient source: ${name}`);
  return {
    name,
    platform,
    url: r.primary.url,
    type: r.primary.type,
    fallback: r.fallback,
  };
}

// 13 ilçeyi kapsayan Google News RSS sorguları (NLP NER ilçe etiketlemesi yapar)
const GN = (q: string) => `https://news.google.com/rss/search?q=${q}&hl=tr&gl=TR&ceid=TR:tr`;

const SOURCES: FeedSource[] = [
  // ── Acil durum & kamu kaynakları ──
  // AFAD: resmî RSS'e öncelik ver, HTML sayfasına düş. TLS doğrulaması hiçbir
  // koşulda kapatılmaz; sertifika zinciri eksikse (UnknownIssuer/526) kaynak
  // hata olarak kaydedilir ve sahte veri üretilmez.
  { ...resilientFeedSource("AFAD Duyurular", "emergency") },
  {
    name: "Deprem İzleme (USGS)",
    type: "rss", platform: "emergency",
    url: "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.atom",
  },
  // ── Muğla Büyükşehir & 13 İlçe Belediyesi Resmi Siteleri (14 Kaynak) ──
  // Büyükşehir: yurt dışı/sunucu IP engeli olabilir; tek başına zaman aşımı
  // uzatmak çözüm değil. Resmi RSS'e öncelik ver, HTML sayfasına düş.
  { ...resilientFeedSource("Muğla Büyükşehir Belediyesi", "news") },
  { name: "Bodrum Belediyesi", type: "html", platform: "news", url: "https://www.bodrum.bel.tr/haberler" },
  // DISABLED 2026-12-27: /haberler 404 and the candidate URL
  // https://www.fethiye.bel.tr/Fethiye-Belediyesi-Haberler returns 200 but parseHtmlTitles
  // extracts 0 items (no haber/duyuru/news anchors); not verified.
  // { name: "Fethiye Belediyesi", type: "html", platform: "news", url: "https://www.fethiye.bel.tr/haberler" },
  // DISABLED 2026-12-27: https://www.marmaris.bel.tr/haberler returns 403 (bot protection);
  // no verified alternative URL found.
  // { name: "Marmaris Belediyesi", type: "html", platform: "news", url: "https://www.marmaris.bel.tr/haberler" },
  { name: "Menteşe Belediyesi", type: "html", platform: "news", url: "https://www.mentese.bel.tr/haberler" },
  { name: "Milas Belediyesi", type: "html", platform: "news", url: "https://www.milas.bel.tr/haberler" },
  { name: "Datça Belediyesi", type: "html", platform: "news", url: "https://www.datca.bel.tr/haberler" },
  { name: "Dalaman Belediyesi", type: "html", platform: "news", url: "https://www.dalaman.bel.tr/haberler" },
  { name: "Ortaca Belediyesi", type: "html", platform: "news", url: "https://www.ortaca.bel.tr/haberler" },
  { name: "Köyceğiz Belediyesi", type: "html", platform: "news", url: "https://www.koycegiz.bel.tr/haberler" },
  { name: "Ula Belediyesi", type: "html", platform: "news", url: "https://www.ula.bel.tr/haberler" },
  // DISABLED 2026-12-27: /haberler 404; the candidate page https://yatagan.bel.tr/HOME/INDEX/GUNCEL/HABERLER
  // returns 200 but parseHtmlTitles extracts 0 items (news rendered via JS/other markup); not verified.
  // { name: "Yatağan Belediyesi", type: "html", platform: "news", url: "https://www.yatagan.bel.tr/haberler" },
  { name: "Seydikemer Belediyesi", type: "html", platform: "news", url: "https://www.seydikemer.bel.tr/AnaSayfa/Haberler" }, // verified 2026-12-27: 200, 18 anchors
  // DISABLED 2026-12-27: /haberler 404 (www and bare); the news page https://www.kavaklidere.bel.tr/Home/Haberler
  // returns 200 but parseHtmlTitles extracts 0 items (anchor text is empty/<10 chars); not verified.
  // { name: "Kavaklıdere Belediyesi", type: "html", platform: "news", url: "https://www.kavaklidere.bel.tr/haberler" },

  // ── Muğla Valiliği & 13 İlçe Kaymakamlığı Resmi Siteleri (14 Kaynak) ──
  { name: "Muğla Valiliği", type: "html", platform: "news", url: "http://www.mugla.gov.tr/haberler" },
  { name: "Bodrum Kaymakamlığı", type: "html", platform: "news", url: "http://www.bodrum.gov.tr/haberler" },
  { name: "Fethiye Kaymakamlığı", type: "html", platform: "news", url: "http://www.fethiye.gov.tr/haberler" },
  { name: "Marmaris Kaymakamlığı", type: "html", platform: "news", url: "http://www.marmaris.gov.tr/haberler" },
  { name: "Menteşe Kaymakamlığı", type: "html", platform: "news", url: "http://www.mentese.gov.tr/haberler" },
  { name: "Milas Kaymakamlığı", type: "html", platform: "news", url: "http://www.milas.gov.tr/haberler" },
  { name: "Datça Kaymakamlığı", type: "html", platform: "news", url: "http://www.datca.gov.tr/haberler" },
  { name: "Dalaman Kaymakamlığı", type: "html", platform: "news", url: "http://www.dalaman.gov.tr/haberler" },
  { name: "Ortaca Kaymakamlığı", type: "html", platform: "news", url: "http://www.ortaca.gov.tr/haberler" },
  { name: "Köyceğiz Kaymakamlığı", type: "html", platform: "news", url: "http://www.koycegiz.gov.tr/haberler" },
  { name: "Ula Kaymakamlığı", type: "html", platform: "news", url: "http://www.ula.gov.tr/haberler" },
  { name: "Yatağan Kaymakamlığı", type: "html", platform: "news", url: "http://www.yatagan.gov.tr/haberler" },
  { name: "Seydikemer Kaymakamlığı", type: "html", platform: "news", url: "http://www.seydikemer.gov.tr/haberler" },
  { name: "Kavaklıdere Kaymakamlığı", type: "html", platform: "news", url: "http://www.kavaklidere.gov.tr/haberler" },
  // ── İlçe bazlı yerel haber akışları (13 ilçe) ──
  { name: "Muğla Genel", type: "rss", platform: "news", url: GN("Mu%C4%9Fla") },
  { name: "Bodrum", type: "rss", platform: "news", url: GN("Bodrum+Mu%C4%9Fla") },
  { name: "Marmaris", type: "rss", platform: "news", url: GN("Marmaris") },
  { name: "Fethiye", type: "rss", platform: "news", url: GN("Fethiye") },
  { name: "Datça", type: "rss", platform: "news", url: GN("Dat%C3%A7a") },
  { name: "Menteşe", type: "rss", platform: "news", url: GN("Mente%C5%9Fe") },
  { name: "Milas", type: "rss", platform: "news", url: GN("Milas") },
  { name: "Dalaman", type: "rss", platform: "news", url: GN("Dalaman") },
  { name: "Ortaca", type: "rss", platform: "news", url: GN("Ortaca") },
  { name: "Seydikemer", type: "rss", platform: "news", url: GN("Seydikemer") },
  { name: "Köyceğiz", type: "rss", platform: "news", url: GN("K%C3%B6yce%C4%9Fiz") },
  { name: "Ula", type: "rss", platform: "news", url: GN("Ula+Mu%C4%9Fla") },
  { name: "Yatağan", type: "rss", platform: "news", url: GN("Yata%C4%9Fan") },
  { name: "Kavaklıdere", type: "rss", platform: "news", url: GN("Kavakl%C4%B1dere") },
];

// Toplu çalıştırma grupları — kaynaklar sırayla (round-robin) 4 gruba dağıtılır
const BATCH_IDS = ["A", "B", "C", "D"] as const;
type BatchId = typeof BATCH_IDS[number];

function sourcesForBatch(batch: BatchId | null): FeedSource[] {
  if (!batch) return SOURCES;
  return SOURCES.filter((_, i) => BATCH_IDS[i % BATCH_IDS.length] === batch);
}

function parseRssItems(xml: string, limit = 20): { title: string; link: string; pubDate: string | null; description: string }[] {
  // Atom feed'leri (USGS vb.) <entry> kullanır — ikisini de destekle
  const atom = xml.match(/<entry>([\s\S]*?)<\/entry>/g);
  if (atom) {
    return atom.slice(0, limit).map(e => ({
      title: stripCdata(e.match(/<title[^>]*>([\s\S]*?)<\/title>/)?.[1] ?? ""),
      link: e.match(/<link[^>]*href="([^"]+)"/)?.[1] ?? "",
      pubDate: e.match(/<updated>([\s\S]*?)<\/updated>/)?.[1] ?? e.match(/<published>([\s\S]*?)<\/published>/)?.[1] ?? null,
      description: stripCdata(e.match(/<summary[^>]*>([\s\S]*?)<\/summary>/)?.[1] ?? "").replace(/<[^>]+>/g, ""),
    })).filter(i => i.title.length > 5);
  }
  const items = xml.match(/<item>([\s\S]*?)<\/item>/g) ?? [];
  return items.slice(0, limit).map(item => ({
    title: stripCdata(item.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? ""),
    link: stripCdata(item.match(/<link>([\s\S]*?)<\/link>/)?.[1] ?? ""),
    pubDate: item.match(/<pubDate>([\s\S]*?)<\/pubDate>/)?.[1] ?? null,
    description: stripCdata(item.match(/<description>([\s\S]*?)<\/description>/)?.[1] ?? "").replace(/<[^>]+>/g, ""),
  })).filter(i => i.title.length > 5);
}

const stripCdata = (s: string) =>
  s.replace(/<!\[CDATA\[(.*?)\]\]>/g, "$1").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim();

// (HTML liste parsing ve tarih zenginleştirme supabase/functions/news-scrape/html.ts'de)

interface SourceStat {
  fetched: number;
  inserted: number;
  duplicates: number;
  skippedNoDate: number;
  skippedOld: number;
  status: "ok" | "error" | "skipped";
}

interface RawItem {
  title: string;
  link: string;
  text: string;
  description: string;
  publishedAt: string | null;
}

async function fetchDetailPage(url: string): Promise<string | null> {
  // Detay sayfaları yeniden denemez: istekleri düşük tutar.
  const outcome = await fetchWithRetry(url, {
    headers: { "User-Agent": nextUA(), Accept: "text/html,application/xhtml+xml" },
    timeoutMs: 8000,
    retries: 0,
  });
  return outcome.ok ? outcome.body : null;
}

interface SourcePayload {
  ok: boolean;
  url: string;
  type: "rss" | "html";
  rawItems: RawItem[];
  outcome: FetchOutcome;
}

/** Kaynağın ana adresini (varsa resmî RSS) dener; boş/başarısızsa HTML'e düşer. */
async function fetchSourcePayload(src: FeedSource): Promise<SourcePayload> {
  const endpoints: Array<{ url: string; type: "rss" | "html" }> = [
    { url: src.url, type: src.type },
    ...(src.fallback ? [src.fallback] : []),
  ];
  let last: FetchOutcome | null = null;
  let firstOkEmpty: SourcePayload | null = null;

  for (const ep of endpoints) {
    const outcome = await fetchWithRetry(ep.url, {
      headers: {
        "User-Agent": nextUA(),
        Accept: ep.type === "rss"
          ? "application/rss+xml,application/xml,text/xml"
          : "text/html,application/xhtml+xml",
      },
      timeoutMs: 12_000,
      retries: 1,
    });

    if (!outcome.ok) {
      last = outcome;
      continue;
    }

    const rawItems: RawItem[] = ep.type === "rss"
      ? parseRssItems(outcome.body).map((i) => ({
          title: i.title,
          link: i.link,
          text: `${i.title} ${i.description}`,
          description: i.description,
          publishedAt: i.pubDate,
        }))
      : parseHtmlListItems(outcome.body).map((i) => ({
          title: i.title,
          link: i.link,
          text: i.title,
          description: "",
          publishedAt: null,
        }));

    if (rawItems.length > 0) {
      return { ok: true, url: ep.url, type: ep.type, rawItems, outcome };
    }
    // HTTP 200 ama öğe yok: son uçuş değilse diğer adresi dene.
    firstOkEmpty ??= { ok: true, url: ep.url, type: ep.type, rawItems, outcome };
  }

  if (firstOkEmpty) return firstOkEmpty;
  return {
    ok: false,
    url: src.url,
    type: src.type,
    rawItems: [],
    outcome: last ?? {
      ok: false,
      status: 0,
      body: "",
      attempts: 0,
      latencyMs: 0,
      error: "no endpoint available",
    },
  };
}

Deno.serve(async (req) => {
  const preflight = handleCorsPreflight(req, false);
  if (preflight) return preflight;

  const authCheck = await authorizeRequest(req, {
    allowInternal: true,
    allowUser: false,
    allowCors: false,
  });
  if (!authCheck.ok) return authCheck.response;

  const sb = getServiceClient();
  if (!sb) {
    return new Response(JSON.stringify({ ok: false, error: "no service client" }),
      { status: 500, headers: { "Content-Type": "application/json" } });
  }

  // ── Batch çözümü (?batch=A|B|C|D; yoksa tümü) ──
  const reqUrl = new URL(req.url);
  const rawBatch = (reqUrl.searchParams.get("batch") ?? "").trim().toUpperCase();
  const batch: BatchId | null = (BATCH_IDS as readonly string[]).includes(rawBatch)
    ? (rawBatch as BatchId)
    : null;
  const sources = sourcesForBatch(batch);

  // ── Devre kesici: açık penceredeki kaynakları atla ──
  const openCircuits = await loadOpenCircuitNames(sb, sources.map(s => s.name));

  const stats: Record<string, SourceStat> = {};
  // Çalışma boyunca görülen kanonik URL'ler (kaynaklar arası tekrar önleme)
  const seenCanonical = new Set<string>();

  await mapWithConcurrency(sources, FETCH_CONCURRENCY, async (src) => {
    stats[src.name] = { fetched: 0, inserted: 0, duplicates: 0, skippedNoDate: 0, skippedOld: 0, status: "ok" };

    if (openCircuits.has(src.name)) {
      stats[src.name].status = "skipped";
      return;
    }

    const payload = await fetchSourcePayload(src);

    if (!payload.ok) {
      stats[src.name].status = "error";
      await recordSourceHealth(sb, {
        name: src.name,
        url: payload.url,
        ok: false,
        httpStatus: payload.outcome.status,
        error: describeSourceFailure(payload.outcome),
        latencyMs: payload.outcome.latencyMs,
      });
      return;
    }

    try {
      const now = new Date();
      const cutoff = now.getTime() - MAX_ITEM_AGE_DAYS * 86_400_000;

      const rawItems = payload.rawItems;
      stats[src.name].fetched = rawItems.length;

      // URL'leri çöz + kanonikleştir (sendikasyon/parametre tekrarlarını yakala)
      const resolved = rawItems.map(item => {
        const url = item.link.startsWith("http") ? item.link : new URL(item.link, payload.url).href;
        return { ...item, url, canonical: canonicalizeUrl(url) };
      });

      // Aynı kanonik URL daha önce kaydedilmiş mi? (tek toplu sorgu)
      const canonicalList = resolved.map(r => r.canonical).filter((c): c is string => !!c);
      const existing = new Set<string>();
      if (canonicalList.length > 0) {
        const { data } = await sb
          .from("social_posts")
          .select("url_canonical")
          .in("url_canonical", canonicalList);
        for (const row of data ?? []) {
          if (row.url_canonical) existing.add(row.url_canonical as string);
        }
      }

      const fresh = resolved.filter(r => !(r.canonical && (seenCanonical.has(r.canonical) || existing.has(r.canonical))));
      for (const r of fresh) if (r.canonical) seenCanonical.add(r.canonical);

      let candidates: Array<RawItem & { url: string; canonical: string | null; publishedAt: string }>;

      if (payload.type === "html") {
        // HTML: gerçek tarih yalnızca detay sayfasından gelir; tarih yoksa veya
        // 14 günden eskiyse öğe atlanır (collection_time as published_at asla).
        const enrichment = await enrichHtmlItems(
          fresh,
          fetchDetailPage,
          { now, maxFetches: MAX_DETAIL_FETCHES_PER_SOURCE, ttlDays: MAX_ITEM_AGE_DAYS },
        );
        stats[src.name].skippedNoDate += enrichment.skippedNoDate;
        stats[src.name].skippedOld += enrichment.skippedOld;
        candidates = enrichment.items;
      } else {
        candidates = fresh.flatMap(r => {
          if (!r.publishedAt) {
            stats[src.name].skippedNoDate++;
            return [];
          }
          const published = new Date(r.publishedAt);
          if (Number.isNaN(published.getTime())) {
            stats[src.name].skippedNoDate++;
            return [];
          }
          if (published.getTime() < cutoff) {
            stats[src.name].skippedOld++;
            return [];
          }
          return [{ ...r, publishedAt: r.publishedAt }];
        });
      }

      for (const item of candidates) {
        const nlp = analyzeText(item.text);
        if (src.platform === "emergency" && !isInEmergencyScope(item.text, nlp.district)) continue;
        const { error } = await sb.from("social_posts").upsert({
          platform: src.platform === "emergency" ? "emergency_feed" : "news",
          content: item.text.slice(0, 2000),
          author: src.name,
          url: item.url,
          url_canonical: item.canonical,
          published_at: new Date(item.publishedAt).toISOString(),
          keywords_matched: nlp.entities.map(e => e.name),
          region: nlp.district,
          district: nlp.district,
          category: nlp.category,
          sentiment: nlp.sentiment,
          sentiment_score: nlp.sentimentScore,
          sentiment_method: "keyword",
          analyzed_at: new Date().toISOString(),
          entities: nlp.entities,
          lat: nlp.lat,
          lon: nlp.lon,
        }, { onConflict: "content_hash", ignoreDuplicates: true });
        if (!error) {
          stats[src.name].inserted++;
          // Acil durum kaynağından gelen ve afet kategorisine düşen içerikler
          // canlı haritada kritik pin olarak görünsün
          if (src.platform === "emergency" && nlp.category === "fire_disaster") {
            await sb.from("alert_events").insert({
              type: "fire", severity: "high",
              title: item.title.slice(0, 180),
              body: (item.description || item.text || "").slice(0, 400),
              source: src.name,
              lat: nlp.lat, lon: nlp.lon,
              metadata: { url: item.url },
            }).then(() => {}, () => {});
          }
        }
      }

      await recordSourceHealth(sb, {
        name: src.name,
        url: payload.url,
        ok: true,
        httpStatus: payload.outcome.status,
        latencyMs: payload.outcome.latencyMs,
      });
    } catch (err) {
      stats[src.name].status = "error";
      await recordSourceHealth(sb, {
        name: src.name,
        url: payload.url,
        ok: false,
        httpStatus: payload.outcome.status,
        error: err instanceof Error ? err.message : String(err),
        latencyMs: payload.outcome.latencyMs,
      });
    }
  });

  const failedSources = Object.keys(stats)
    .filter((name) => stats[name].status === "error");
  if (failedSources.length > 0) {
    // 13+ kaynak için tek satırlık özet (kaynak başına ayrı log yok).
    logWarn("news-scrape", "source_errors", {
      count: failedSources.length,
      sources: failedSources.slice(0, 5).join(","),
    });
  }

  const summary = Object.values(stats).reduce(
    (acc, s) => {
      acc.sources++;
      acc.fetched += s.fetched;
      acc.inserted += s.inserted;
      acc.duplicates += s.duplicates;
      acc.skippedNoDate += s.skippedNoDate;
      acc.skippedOld += s.skippedOld;
      if (s.status === "error") acc.errors++;
      if (s.status === "skipped") acc.skipped++;
      return acc;
    },
    { sources: 0, fetched: 0, inserted: 0, duplicates: 0, skippedNoDate: 0, skippedOld: 0, errors: 0, skipped: 0 },
  );

  logCron("news-scrape", failedSources.length > 0 ? "partial" : "ok", {
    batch: batch ?? "ALL",
    written: summary.inserted,
    skipped: summary.skipped,
    sources: summary.sources,
    duplicates: summary.duplicates,
    failed_sources: failedSources.length,
  });

  return new Response(JSON.stringify({ ok: true, batch: batch ?? "ALL", summary, stats }),
    { headers: { "Content-Type": "application/json" } });
});
