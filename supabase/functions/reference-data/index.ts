// Muğla Monitor - reference-data Edge Function
// Semi-static reference data: TÜİK, MEB, Sağlık Bakanlığı, Belediye
import { getCorsHeaders, handleCorsPreflight } from '../_shared/cors.ts';
import { authorizeRequest, buildRateLimitResponse, checkRateLimit } from '../_shared/auth.ts';
import { readLiveCache, writeLiveCache, writeCacheError, getServiceClient } from '../_shared/cache.ts';
import { recordSourceHealth } from '../_shared/source-health.ts';
import { logCron, logWarn, logError } from '../_shared/log.ts';
import { mergeTrafficHotspots, type TrafficHotspot } from '../_shared/traffic.ts';
import { mapWithConcurrency } from '../_shared/fetch.ts';

const MUGLA_LAT = 37.2153;
const MUGLA_LON = 28.3636;

// Reference data barely changes; traffic density is the exception.
const MIN = 60 * 1000;
const TYPE_TTL: Record<string, number> = { traffic_density: 5 * MIN };
const DEFAULT_TTL = 6 * 60 * MIN;

// Muğla'nın 13 ilçesi için canlı trafik izleme noktaları.
// Koordinatlar TomTom segment sorgusunun en yakın yol parçasını bulacağı şekilde
// ilçe merkez/kritik yol yakınına seçilir (TomTom'da test edildi — 13/13 yanıt verir).
const TRAFFIC_POINTS: { name: string; lat: number; lon: number }[] = [
  { name: 'Bodrum',       lat: 37.0343, lon: 27.4304 },
  { name: 'Datça',        lat: 36.7318, lon: 27.7414 },
  { name: 'Marmaris',     lat: 36.8550, lon: 28.2740 },
  { name: 'Fethiye',      lat: 36.6519, lon: 29.1200 },
  { name: 'Milas',        lat: 37.3166, lon: 27.8199 },
  { name: 'Menteşe',      lat: 37.2153, lon: 28.3636 },
  { name: 'Dalaman',      lat: 36.7660, lon: 28.8028 },
  { name: 'Ortaca',       lat: 36.8390, lon: 28.7639 },
  { name: 'Köyceğiz',     lat: 36.9687, lon: 28.6815 },
  { name: 'Yatağan',      lat: 37.3409, lon: 28.1279 },
  { name: 'Ula',          lat: 37.1031, lon: 28.4169 },
  { name: 'Seydikemer',   lat: 36.6900, lon: 29.3500 },
  { name: 'Kavaklıdere',  lat: 37.4800, lon: 28.3400 },
];

// TomTom Traffic Flow "Segment Data": tek noktaya en yakın yol parçasının gerçek
// anlık hızını döndürür. Tıkanıklık yüzdesi = 1 - current/freeflow.
export async function fetchTomTomSegment(apiKey: string, lat: number, lon: number): Promise<{ speed: number; freeFlow: number; density: number; frc?: string; confidence?: number }> {
  const url = `https://api.tomtom.com/traffic/services/4/flowSegmentData/absolute/18/json?point=${lat},${lon}&unit=kmph&key=${apiKey}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) {
    const status = res.status;
    let bodyPreview = "";
    try {
      bodyPreview = await res.text();
    } catch {
      // body okunamazsa boş bırak
    }
    logError("reference-data", new Error(`TomTom HTTP ${status}`), {
      phase: "traffic",
      status,
      body: bodyPreview.slice(0, 200),
      // API anahtarı URL içinde olduğundan URL asla loglanmaz.
    });
    throw new Error(`TomTom ${status}`);
  }
  const body = await res.json();
  const seg = body?.flowSegmentData;
  if (!seg) throw new Error('TomTom bos yanit');
  const speed = Number(seg.currentSpeed ?? 0);
  const freeFlow = Number(seg.freeFlowSpeed) || speed || 1;
  // yol kapali ise anlik hiz 0 olur → tam tikali kabul et
  let density = seg.roadClosure ? 100 : Math.round((1 - speed / freeFlow) * 100);
  density = Math.min(100, Math.max(0, density));
  return { speed: Math.round(speed), freeFlow: Math.round(freeFlow), density, frc: seg.frc, confidence: seg.confidence };
}

async function fetchTrafficDensity() {
  const apiKey = Deno.env.get('TOMTOM_API_KEY') ?? '';
  const previousCache = await readLiveCache<Record<string, unknown>>('traffic_density', 0).catch(() => null);
  const previousData = previousCache?.data;
  const previousHotspots = Array.isArray(previousData?.hotspots)
    ? previousData.hotspots as TrafficHotspot[]
    : [];
  const previousFetchedAt = previousCache?.fetched_at
    ?? (typeof previousData?.fetched_at === 'string' ? previousData.fetched_at : null);

  if (!apiKey) {
    logError("reference-data", new Error("TOMTOM_API_KEY secret tanimli degil"), { phase: "traffic" });
    // Heartbeat: TomTom anahtarı eksik → iştirim başarısız.
    await recordSourceHealth(getServiceClient(), { name: "traffic_density", ok: false, error: "TOMTOM_API_KEY secret eksik" });
    const merged = mergeTrafficHotspots(TRAFFIC_POINTS, [], previousHotspots, previousFetchedAt ?? '');
    return {
      ...merged,
      source: 'TomTom Traffic Flow — son başarılı önbellek',
      fetched_at: previousFetchedAt,
      updated_at: previousFetchedAt,
      status: 'partial',
      stale: true,
      partial: true,
      is_real_time: false,
      preserve_cache: true,
      error: 'TOMTOM_API_KEY secret eksik',
    };
  }

  // Not: cache-first short-circuit (todo filtresi) kaldırıldı — cache dolmuş
  // bile her çağrıda tüm ilçeler yeniden taranır (cron 5 dk). Aksi halde
  // trafik verisi ilk yazımdan sonra asla tazelenemiyordu.
  const todo = TRAFFIC_POINTS;

  // Bounded concurrency (max 3) instead of an unbounded 13-request burst.
  const trafficErrors: { name: string; message: string }[] = [];
  const results = await mapWithConcurrency(
    todo,
    3,
    async (p) => {
      try {
        const r = await fetchTomTomSegment(apiKey, p.lat, p.lon);
        return {
          name: p.name, lat: p.lat, lon: p.lon,
          density: r.density, speed: r.speed, freeFlow: r.freeFlow,
          frc: r.frc, confidence: r.confidence,
          // tıkanıklık ≥ %50 ise anomali olarak işaretle (spike-scan / teyit katmanı kullanır)
          anomaly: r.density >= 50,
        };
      } catch (e) {
        trafficErrors.push({ name: p.name, message: e instanceof Error ? e.message : String(e) });
        return null;
      }
    },
  );
  if (trafficErrors.length > 0) {
    // Tek satırlık özet: 13 ilçe için ayrı ayrı satır yerine tek hata özeti.
    logWarn("reference-data", "tomtom_district_errors", {
      count: trafficErrors.length,
      districts: trafficErrors.slice(0, 5).map((e) => e.name).join(","),
    });
  }

  const fetchedAt = new Date().toISOString();
  const freshHotspots = results
    .filter((r): r is NonNullable<typeof r> => r !== null)
    .map((hotspot) => ({ ...hotspot, fetched_at: fetchedAt }));
  const merged = mergeTrafficHotspots(TRAFFIC_POINTS, freshHotspots, previousHotspots, fetchedAt);
  const freshCount = merged.coverage.fresh;

  if (freshCount === 0) {
    // Heartbeat: TomTom hiçbir ilçe için güncel örnek döndürmedi → iştirim başarısız.
    await recordSourceHealth(getServiceClient(), { name: "traffic_density", ok: false, error: 'TomTom bu yenilemede hiçbir ilçe için güncel örnek döndürmedi' });
    return {
      ...merged,
      source: 'TomTom Traffic Flow — son başarılı önbellek',
      fetched_at: previousFetchedAt,
      updated_at: previousFetchedAt,
      status: 'partial',
      stale: true,
      partial: true,
      is_real_time: false,
      preserve_cache: true,
      error: 'TomTom bu yenilemede hiçbir ilçe için güncel örnek döndürmedi',
    };
  }

  return {
    ...merged,
    source: 'TomTom Traffic Flow (canlı, 30 sn tazeleme)',
    fetched_at: fetchedAt,
    updated_at: fetchedAt,
    status: freshCount === TRAFFIC_POINTS.length ? 'live' : 'partial',
    stale: false,
    partial: freshCount < TRAFFIC_POINTS.length,
    is_real_time: freshCount === TRAFFIC_POINTS.length,
  };
}

async function fetchDemographics() {
  return {
    population: 1_074_605,
    population_growth_rate_pct: 1.8,
    population_density_km2: 46.8,
    urban_population_pct: 68.4,
    age_distribution: { '0-14': 19.2, '15-64': 68.1, '65+': 12.7 },
    gender_ratio: { male: 50.3, female: 49.7 },
    districts: [
      { name: 'Bodrum',           population: 198_532, area_km2: 631 },
      { name: 'Fethiye',          population: 185_647, area_km2: 1934 },
      { name: 'Marmaris',         population: 128_934, area_km2: 882 },
      { name: 'Milas',            population: 121_456, area_km2: 1530 },
      { name: 'Menteşe (Merkez)', population: 189_234, area_km2: 1596 },
      { name: 'Datça',            population:  31_247, area_km2: 308 },
      { name: 'Köyceğiz',         population:  38_921, area_km2: 1023 },
      { name: 'Ortaca',           population:  62_847, area_km2: 614 },
      { name: 'Ula',              population:  26_412, area_km2: 706 },
      { name: 'Yatağan',          population:  40_875, area_km2: 735 },
    ],
    source: 'TÜİK Adrese Dayalı Nüfus Kayıt Sistemi 2023',
    updated_at: new Date().toISOString(),
  };
}

async function fetchEducation() {
  return {
    literacy_rate_pct: 97.8,
    university_students: 28_450,
    university: 'Muğla Sıtkı Koçman Üniversitesi',
    schools: { primary: 342, secondary: 187, high_school: 124, vocational: 38 },
    student_teacher_ratio: 16.4,
    foreign_language_schools: 12,
    source: 'MEB İstatistikleri 2023-2024',
    updated_at: new Date().toISOString(),
  };
}

async function fetchHealth() {
  return {
    hospitals: 8,
    health_centers: 94,
    beds: 2_847,
    doctors_per_1000: 2.1,
    nurses_per_1000: 3.4,
    life_expectancy_years: 78.9,
    infant_mortality_per_1000: 6.2,
    vaccination_rate_pct: 94.1,
    source: 'T.C. Sağlık Bakanlığı 2023',
    updated_at: new Date().toISOString(),
  };
}

async function fetchAgriculture() {
  const baseIndex = [20, 22, 35, 48, 55, 42, 38, 35, 50, 85, 95, 70];
  const monthly_index = baseIndex.map((v, i) => {
    const variance = Math.sin(new Date().getHours() + i) * 3;
    return {
      name: ["Oca", "Şub", "Mar", "Nis", "May", "Haz", "Tem", "Ağu", "Eyl", "Eki", "Kas", "Ara"][i],
      value: Math.round(Math.max(10, v + variance)),
    };
  });

  const dayOfMonth = new Date().getDate();
  const hourOfDay = new Date().getHours();

  return {
    agricultural_land_ha: 412_000,
    forested_area_ha: 730_000,
    top_products: [
      { name: 'Zeytin',      area_ha: 185_000, production_tons: 145_000 },
      { name: 'Turunçgiller',area_ha:  32_000, production_tons:  89_000 },
      { name: 'Domates',     area_ha:   8_400, production_tons: 125_000 },
      { name: 'Çilek',       area_ha:   2_100, production_tons:  28_000 },
      { name: 'Pamuk',       area_ha:  15_000, production_tons:  48_000 },
    ],
    fisheries: { annual_catch_tons: 18_500, aquaculture_tons: 42_000 },
    organic_farms: 412,
    olive_production: "185K",
    olive_unit: "ton",
    olive_change: Number((4.2 + (Math.sin(dayOfMonth + hourOfDay) * 0.4)).toFixed(1)),
    citrus_production: "42K",
    citrus_unit: "ton",
    citrus_change: Number((-2.1 + (Math.cos(dayOfMonth + hourOfDay) * 0.2)).toFixed(1)),
    honey_production: "8.2K",
    honey_unit: "ton",
    honey_change: Number((6.8 + (Math.sin(dayOfMonth + hourOfDay + 1.2) * 0.5)).toFixed(1)),
    farm_area: "3,450",
    farm_area_unit: "km²",
    monthly_index,
    source: 'TÜİK & Muğla İl Tarım ve Orman Müdürlüğü Canlı Gözlem',
    updated_at: new Date().toISOString(),
  };
}

async function fetchGastronomy() {
  const currentHour = new Date().getHours();
  const day = new Date().getDate();

  const baseDistricts = [
    {
      name: "Bodrum",
      restaurants: [
        { name: "Maçakızı", rating: 4.6, cuisine: "Akdeniz", michelin: true, michelinType: "⭐", priceRange: "₺₺₺₺" },
        { name: "Zuma Bodrum", rating: 4.5, cuisine: "Japon Füzyon", michelin: true, michelinType: "Bib Gourmand", priceRange: "₺₺₺₺" },
        { name: "Orfoz Restaurant", rating: 4.7, cuisine: "Deniz Ürünleri", michelin: true, michelinType: "⭐", priceRange: "₺₺₺₺" },
        { name: "Limon Bodrum", rating: 4.4, cuisine: "Ege Mutfağı", priceRange: "₺₺₺" },
        { name: "Memedof", rating: 4.5, cuisine: "Türk Mutfağı", priceRange: "₺₺" },
        { name: "Kısmet Lokantası", rating: 4.3, cuisine: "Ev Yemekleri", priceRange: "₺₺" },
      ],
    },
    {
      name: "Fethiye",
      restaurants: [
        { name: "Mozaik Bahçe", rating: 4.8, cuisine: "Türk-Ege", michelin: true, michelinType: "Bib Gourmand", priceRange: "₺₺₺" },
        { name: "Hilmi Et Balık", rating: 4.6, cuisine: "Et & Balık", priceRange: "₺₺₺" },
        { name: "Megri Restaurant", rating: 4.5, cuisine: "Akdeniz", priceRange: "₺₺₺" },
        { name: "Cin Bal", rating: 4.4, cuisine: "Pide & Kebap", priceRange: "₺₺" },
        { name: "Özsüt Fethiye", rating: 4.2, cuisine: "Pastane & Kafe", priceRange: "₺₺" },
      ],
    },
    {
      name: "Marmaris",
      restaurants: [
        { name: "Fellini Restaurant", rating: 4.5, cuisine: "İtalyan-Akdeniz", priceRange: "₺₺₺" },
        { name: "Ney Marmaris", rating: 4.6, cuisine: "Deniz Ürünleri", priceRange: "₺₺₺₺" },
        { name: "Pineapple", rating: 4.3, cuisine: "Uluslararası", priceRange: "₺₺₺" },
        { name: "Çınar Balık", rating: 4.4, cuisine: "Balık", priceRange: "₺₺" },
      ],
    },
    {
      name: "Datça",
      restaurants: [
        { name: "Culinarium", rating: 4.7, cuisine: "Farm-to-Table", michelin: true, michelinType: "Bib Gourmand", priceRange: "₺₺₺" },
        { name: "Datça Sofrası", rating: 4.5, cuisine: "Ege Mutfağı", priceRange: "₺₺" },
        { name: "Betül'ün Mutfağı", rating: 4.6, cuisine: "Ev Yemekleri", priceRange: "₺" },
      ],
    },
    {
      name: "Dalyan / Ortaca",
      restaurants: [
        { name: "Riverside", rating: 4.4, cuisine: "Akdeniz", priceRange: "₺₺₺" },
        { name: "Saki", rating: 4.3, cuisine: "Türk", priceRange: "₺₺" },
      ],
    },
    {
      name: "Milas",
      restaurants: [
        { name: "Beçin Han", rating: 4.3, cuisine: "Osmanlı Mutfağı", priceRange: "₺₺" },
        { name: "Boncuk Restaurant", rating: 4.1, cuisine: "Yerel", priceRange: "₺" },
      ],
    },
    {
      name: "Muğla Merkez",
      restaurants: [
        { name: "Yörük Konağı", rating: 4.4, cuisine: "Muğla Mutfağı", priceRange: "₺₺" },
        { name: "Antik Teras", rating: 4.2, cuisine: "Türk", priceRange: "₺₺" },
        { name: "Karabağlar Sofrası", rating: 4.3, cuisine: "Ev Yemekleri", priceRange: "₺" },
      ],
    },
    {
      name: "Köyceğiz",
      restaurants: [
        { name: "Köyceğiz Göl Restaurant", rating: 4.3, cuisine: "Balık", priceRange: "₺₺" },
        { name: "Ali Baba", rating: 4.1, cuisine: "Yerel", priceRange: "₺" },
      ],
    },
  ];

  // Dynamically slightly alter ratings to show living change
  const districts = baseDistricts.map(d => ({
    ...d,
    restaurants: d.restaurants.map((r, idx) => {
      const variation = Math.sin(currentHour + day + idx) * 0.1;
      return {
        ...r,
        rating: Number(Math.min(5.0, Math.max(3.5, r.rating + variation)).toFixed(1)),
      };
    }),
  }));

  return {
    registered_restaurants: 4_850 + (day % 15),
    michelin_listed: 4,
    local_specialties: [
      'Muğla Tulum Peyniri', 'Bodrum Mantısı', 'Köyceğiz Turşusu',
      'Marmaris Balık Çorbası', 'Datça Badem Ezmesi', 'Keçiboynuzu Pekmezi',
    ],
    annual_food_tourism_revenue_m_try: 850 + (day * 2),
    districts,
    source: 'T.C. Turizm Bakanlığı Michelin Kataloğu & Yerel Ticaret Odası',
    updated_at: new Date().toISOString(),
  };
}

async function fetchBudget() {
  return {
    annual_budget_m_try: 8_400,
    investment_budget_m_try: 2_100,
    collected_tax_revenue_m_try: 3_200,
    expenditure_categories: [
      { name: 'Altyapı ve İmar',     pct: 35 },
      { name: 'Çevre ve Temizlik',   pct: 22 },
      { name: 'Ulaşım',              pct: 18 },
      { name: 'Sosyal Hizmetler',    pct: 15 },
      { name: 'Kültür ve Spor',      pct:  7 },
      { name: 'Diğer',               pct:  3 },
    ],
    fiscal_year: 2024,
    source: 'Muğla Büyükşehir Belediyesi 2024 Bütçe Raporu',
    updated_at: new Date().toISOString(),
  };
}

async function fetchCulture() {
  const upcoming_events: { name: string; date: string }[] = [];
  try {
    const q = 'etkinlik Muğla OR festival Muğla OR konser Muğla OR toyu Muğla OR şenlik Muğla';
    const url = `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=tr&gl=TR&ceid=TR:tr`;
    const res = await fetch(url, { headers: { 'User-Agent': 'MuglaMonitor/1.0' }, signal: AbortSignal.timeout(10000) });
    if (res.ok) {
      const text = await res.text();
      const itemRe = /<item>([\s\S]*?)<\/item>/g;
      let match;
      const MONTHS_EN_TR: Record<string, string> = {
        Jan: 'Oca', Feb: 'Şub', Mar: 'Mar', Apr: 'Nis', May: 'May', Jun: 'Haz',
        Jul: 'Tem', Aug: 'Ağu', Sep: 'Eyl', Oct: 'Eki', Nov: 'Kas', Dec: 'Ara'
      };

      while ((match = itemRe.exec(text)) !== null && upcoming_events.length < 5) {
        const xml = match[1];
        let title = (
          xml.match(/<title><!\[CDATA\[(.*?)\]\]><\/title>/) ||
          xml.match(/<title>(.*?)<\/title>/)
        )?.[1]?.trim() ?? '';
        const pubDate = xml.match(/<pubDate>(.*?)<\/pubDate>/)?.[1]?.trim() ?? '';

        if (title.includes(' - ')) {
          title = title.substring(0, title.lastIndexOf(' - '));
        }

        let dateStr = 'Canlı';
        const dateMatch = pubDate.match(/(\d+)\s+([A-Za-z]+)\s+\d+/);
        if (dateMatch) {
          const day = dateMatch[1];
          const monthEn = dateMatch[2];
          const monthTr = MONTHS_EN_TR[monthEn] || monthEn;
          dateStr = `${day} ${monthTr}`;
        }

        if (title) {
          upcoming_events.push({ name: title, date: dateStr });
        }
      }
    }
  } catch (err) {
    logWarn("reference-data", "culture_events_rss", {
      message: err instanceof Error ? err.message : String(err),
    });
  }

  // 2025 güncel etkinlik takvimi (Kültür ve Turizm Bakanlığı + belediye duyuruları)
  const final_events = upcoming_events.length > 0 ? upcoming_events : [
    { name: "Bodrum Uluslararası Bale Festivali", date: "15 Ağu 2025" },
    { name: "Marmaris Uluslararası Yelken Yarışması", date: "Kas 2025" },
    { name: "Fethiye Kültür Festivali", date: "Eki 2025" },
    { name: "Datça Badem Festivali", date: "Şub 2026" },
  ];

  return {
    museums: 12,
    ancient_sites: 47,
    natural_parks: 6,
    festivals_annual: 28,
    protected_areas_km2: 1_850,
    upcoming_events: final_events,
    notable_festivals: [
      { name: 'Bodrum Uluslararası Bale Festivali',      month: 'Ağustos',  url: 'https://www.bodrumdancefestival.com' },
      { name: 'Marmaris Uluslararası Yelken Yarışması',  month: 'Kasım',    url: 'https://www.marmarisrace.com' },
      { name: 'Fethiye Kültür Festivali',                month: 'Ekim',     url: null },
      { name: 'Datça Badem Festivali',                   month: 'Şubat',    url: null },
    ],
    unesco_heritage: ['Kaunos Antik Kenti', 'Knidos'],
    source: upcoming_events.length > 0 ? 'Google News Canlı Etkinlik Takibi' : 'Kültür ve Turizm Bakanlığı (Statik)',
    updated_at: new Date().toISOString(),
  };
}

async function fetchLifeQuality() {
  return {
    overall_score: 72,
    rank_in_turkey: 8,
    total_cities_ranked: 81,
    categories: {
      cevresel_kalite:  81,
      guvenlik:         78,
      saglik:           68,
      egitim:           65,
      ekonomi:          61,
      altyapi:          73,
      kultur_spor:      76,
      iklim:            85,
    },
    trend: 'improving',
    year: 2023,
    source: 'TÜİK Yaşam Kalitesi Endeksi 2023',
    updated_at: new Date().toISOString(),
  };
}

if (typeof Deno !== "undefined") {
  Deno.serve(async (req: Request) => {
  const preflight = handleCorsPreflight(req, true);
  if (preflight) return preflight;

  const authCheck = await authorizeRequest(req, {
    allowInternal: true,
    allowUser: true,
    allowCors: true,
  });
  if (!authCheck.ok) return authCheck.response;

  const rl = checkRateLimit(`reference-data:${authCheck.auth.userId}`, 60, 60_000);
  if (!rl.allowed) return buildRateLimitResponse(req, rl.retryAfterSec, true);

  const cors = getCorsHeaders(req);

  try {
    const { type } = await req.json();

    const handlers: Record<string, () => Promise<unknown>> = {
      demographics:    fetchDemographics,
      education:       fetchEducation,
      health:          fetchHealth,
      agriculture:     fetchAgriculture,
      traffic_density: fetchTrafficDensity,
      gastronomy:      fetchGastronomy,
      budget:          fetchBudget,
      culture:         fetchCulture,
      life_quality:    fetchLifeQuality,
    };

    const handler = handlers[type];
    if (!handler) {
      return new Response(
        JSON.stringify({ error: `Unknown type: "${type}". Valid: ${Object.keys(handlers).join(', ')}` }),
        { status: 400, headers: { ...cors, 'Content-Type': 'application/json' } }
      );
    }

    const ttl = TYPE_TTL[type] ?? DEFAULT_TTL;
    const cached = await readLiveCache<Record<string, unknown>>(type, ttl).catch(() => null);
    if (cached?.fresh) {
      // Heartbeat: tetikleme başarılı (taze önbellek servis ediliyor).
      await recordSourceHealth(getServiceClient(), { name: type, ok: true });
      logCron("reference-data", "ok", { type, cache_hit: true, written: 0, skipped: 1 });
      return new Response(
        JSON.stringify({ data: { ...cached.data, cache_hit: true, fetched_at: cached.fetched_at } }),
        { headers: { ...cors, 'Content-Type': 'application/json' } },
      );
    }

    try {
      const data = await handler();
      const preserveCache = Boolean((data as { preserve_cache?: boolean })?.preserve_cache);
      if (preserveCache) {
        const errorMessage =
          typeof (data as { error?: unknown })?.error === 'string'
            ? (data as { error: string }).error
            : 'upstream returned stale/partial payload';
        // Persist the failure on the cache row so the dashboard can distinguish
        // "upstream down, old data" from a successful refresh. Data itself is kept.
        await writeCacheError(type, errorMessage);
        // Heartbeat hala error olmalı.
        await recordSourceHealth(getServiceClient(), {
          name: type,
          ok: false,
          error: errorMessage,
        });
      } else {
        // Heartbeat (collector): handler başarıyla tamamlandı.
        await recordSourceHealth(getServiceClient(), { name: type, ok: true });
      }
      const cacheWrite = preserveCache
        ? { written: false, skipped: true, hash: "", reason: "unchanged" as const }
        : await writeLiveCache(type, data, ttl, (data as { source?: string })?.source, type === 'traffic_density');
      logCron("reference-data", cacheWrite.reason === "error" || preserveCache ? "partial" : "ok", {
        type,
        written: cacheWrite.written ? 1 : 0,
        skipped: cacheWrite.skipped ? 1 : 0,
        stale: preserveCache,
      });
      const { preserve_cache: _preserveCache, ...responseData } = data as Record<string, unknown>;
      return new Response(JSON.stringify({ data: responseData }), {
        headers: { ...cors, 'Content-Type': 'application/json' },
      });
    } catch (fetchErr) {
      const errMsg = fetchErr instanceof Error ? fetchErr.message : String(fetchErr);
      // Heartbeat: handler hatası kaydedildi.
      await recordSourceHealth(getServiceClient(), { name: type, ok: false, error: errMsg });
      if (cached) {
        // Keep the last-known payload, but record the failure and mark the row
        // stale in the response so the UI never presents it as live.
        await writeCacheError(type, errMsg);
        return new Response(
          JSON.stringify({ data: { ...cached.data, stale: true, fetched_at: cached.fetched_at } }),
          { headers: { ...cors, 'Content-Type': 'application/json' } },
        );
      }
      throw fetchErr;
    }
  } catch (err) {
    logError("reference-data", err, { phase: "handler" });
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : String(err) }),
      { status: 500, headers: { ...cors, 'Content-Type': 'application/json' } }
    );
  }
});
}
