// Muğla Monitor — AFAD/Kandilli Türk deprem beslemesi (ücretsiz, anahtarsız)
//
// USGS jeoJSON'u global körlemesine sinyal verir; AFAD/Kandilli ise Türkiye
// ölçeğinde M1.3+ artçı/lokális sarsıntıları daha kolay raporlar. Bu modül
// iki kaynağı da kabul eder, Muğla kutusuna filtreler ve "Turkey" yer adlarını
// "Türkiye" olarak normalize eder. İki kaynak da ulaşılamazsa hizmeti bozmaz:
// empty + explicit `available:false` döner; çağıran USGS'a düşer.
//
// NOT: AFAD/Kandilli shekilleri zamanla değişebilir. Bu modül yapılandırılmış
// endpoint'leri ve toleranslı JSON/HTML parser'lar kullanır; canlıya almadan
// önce bir kez elle doğrulanmalıdır (Supabase fonksiyonundan net/_http_response).

export const MUGLA_BBOX = {
  minLat: 36.0,
  maxLat: 38.5,
  minLon: 26.5,
  maxLon: 30.5,
} as const;

const denoEnv = (globalThis as { Deno?: { env?: { get(name: string): string | undefined } } }).Deno?.env;

export const AFAD_EVENTS_BASE_URL =
  denoEnv?.get("AFAD_EARTHQUAKE_URL") ??
  "https://servisnet.afad.gov.tr/apigateway/deprem/apiv2/event/filter";

// AFAD filtre parametreleri (Muğla merkezi dar kutu). Tam URL istek anında
// oluşturulur; başlangıç/bitiş UTC olarak son 7 günü kapsar.
const AFAD_MIN_LAT = "36.2";
const AFAD_MAX_LAT = "37.7";
const AFAD_MIN_LON = "27.0";
const AFAD_MAX_LON = "29.7";

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** YYYY-MM-DDTHH:mm:ss (UTC, zonasız) */
function formatUtcSeconds(d: Date): string {
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}T${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}:${pad2(d.getUTCSeconds())}`;
}

/** AFAD event/filter isteği için son-7-günlük URL (istek anında oluşturulur). */
function afadFilterUrl(base: string): string {
  const now = new Date();
  const end = formatUtcSeconds(now);
  const start = formatUtcSeconds(new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000));
  const sep = base.includes("?") ? "&" : "?";
  return (
    `${base}${sep}start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}` +
    `&minlat=${AFAD_MIN_LAT}&maxlat=${AFAD_MAX_LAT}&minlon=${AFAD_MIN_LON}&maxlon=${AFAD_MAX_LON}&orderby=timedesc`
  );
}
export const KANDILLI_EVENTS_URL =
  denoEnv?.get("KANDILLI_EARTHQUAKE_URL") ??
  "http://www.kandilli.org/kdeprem/english/kandilli_earthquake_data.php";

export type EarthquakeEvent = {
  id: string;
  magnitude: number | null;
  place: string;
  time: string; // ISO
  lat: number | null;
  lon: number | null;
  depth_km: number | null;
  url?: string;
  source: "AFAD" | "Kandilli" | "USGS";
  local: boolean;
};

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

function num(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(String(value).replace(",", ".").replace(/\s+/g, ""));
  return Number.isFinite(n) ? n : null;
}

function isoFromAfad(value: unknown): string | null {
  if (!value) return null;
  // AFAD: "2026-12-26 12:34:56" veya ISO. Zonasız değerler UTC olarak kabul edilir.
  const raw = String(value).trim().replace(" ", "T");
  let candidate = raw;
  if (!/[Zz]$/.test(candidate) && !/[+-]\d{2}:?\d{2}$/.test(candidate)) {
    // Zaman dilimi bilgisi yoksa UTC olarak ele al.
    candidate += "Z";
  }
  const ms = Date.parse(candidate);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function normalizePlace(place: unknown): string {
  let text = String(place ?? "").trim();
  if (!text) return "Türkiye";
  // AFAD/Kandilli bazen ülke adını "Turkey" olarak döner.
  text = text.replace(/\bTurkey\b/g, "Türkiye");
  return text.slice(0, 240);
}

export function isInMuglaBox(lat: number | null, lon: number | null): boolean {
  if (lat === null || lon === null) return false;
  return (
    lat >= MUGLA_BBOX.minLat &&
    lat <= MUGLA_BBOX.maxLat &&
    lon >= MUGLA_BBOX.minLon &&
    lon <= MUGLA_BBOX.maxLon
  );
}

export function normalizeEarthquakeEvent(raw: any, source: "AFAD" | "Kandilli" | "USGS"): EarthquakeEvent | null {
  if (!raw || typeof raw !== "object") return null;
  const lat = num(
    raw.latitude ?? raw.lat ?? raw.Latitude ?? raw.LAT ?? raw.coords?.latitude ?? raw.geometry?.coordinates?.[1],
  );
  const lon = num(
    raw.longitude ?? raw.lon ?? raw.Longitude ?? raw.LON ?? raw.coords?.longitude ?? raw.geometry?.coordinates?.[0],
  );
  const magnitude = num(
    raw.magnitude ?? raw.mag ?? raw.Magnitude ?? raw.MAG ?? raw.properties?.mag,
  );
  const time = isoFromAfad(
    raw.time ??
      raw.date ??
      raw.DateTime ??
      raw.datetime ??
      raw.dateTime ??
      raw.event_date ??
      raw.EventDate ??
      raw.published ??
      raw.properties?.time,
  );
  if (lat === null || lon === null || time === null) return null;
  if (!isInMuglaBox(lat, lon)) return null;
  // M1.3 altı kayıtlara girmez; 3.0 üstü de dahil (büyük sarsıntılar daha önemli).
  if (magnitude !== null && magnitude < 1.3) return null;
  const id = String(
    raw.id ?? raw.eventID ?? raw.EventID ?? raw.event_id ?? raw.hash ?? `${source}-${time}-${lat}-${lon}`,
  ).slice(0, 120);
  return {
    id,
    magnitude,
    place: normalizePlace(
      raw.place ?? raw.Place ?? raw.location ?? raw.region ?? raw.properties?.place ?? "Türkiye",
    ),
    time,
    lat,
    lon,
    depth_km: num(raw.depth_km ?? raw.depth ?? raw.Depth ?? raw.depthKm),
    url: typeof raw.url === "string" ? raw.url : undefined,
    source,
    local: true,
  };
}

/** AFAD v2 JSON: dizi veya {events}/{data} sarmalayıcı. */
export function parseAfadJson(payload: unknown): EarthquakeEvent[] {
  const list = Array.isArray(payload)
    ? payload
    : Array.isArray((payload as any)?.events)
      ? (payload as any).events
      : Array.isArray((payload as any)?.data)
        ? (payload as any).data
        : [];
  const out: EarthquakeEvent[] = [];
  for (const raw of list) {
    const event = normalizeEarthquakeEvent(raw, "AFAD");
    if (event) out.push(event);
  }
  return out;
}

/** Kandilli HTML: <tr> içinde en az 6 hücrelik satırları toleranslı eşleştir. */
export function parseKandilliHtml(html: string): EarthquakeEvent[] {
  const rows = html.match(/<tr[\s\S]*?<\/tr>/gi) ?? [];
  const out: EarthquakeEvent[] = [];
  for (const row of rows) {
    const cells = Array.from(row.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)).map((m) =>
      String(m[1] ?? "")
        .replace(/<[^>]+>/g, " ")
        .replace(/&nbsp;/g, " ")
        .replace(/&amp;/g, "&")
        .replace(/&#39;/g, "'")
        .replace(/&quot;/g, '"')
        .replace(/\s+/g, " ")
        .trim(),
    );
    if (cells.length < 6) continue;
    // Kandilli genelde: tarih, saat, enlem, boylam, büyüklük, derinlik, yer.
    // Sıra değişirse de "tarih+saat + 3 sayı + metin" desenini bulmaya çalış.
    const dateCell = cells.find((c) => /^\d{4}[-.]\d{1,2}[-.]\d{1,2}/.test(c)) ?? cells[0];
    const timeCell = cells.find((c) => /^\d{1,2}:\d{2}(:\d{2})?$/.test(c)) ?? cells[1];
    const latIndex = cells.findIndex((c, i) => i >= 2 && Number.isFinite(Number(c.replace(",", "."))) && Number(c.replace(",", ".")) > -90 && Number(c.replace(",", ".")) < 90);
    const lonIndex = cells.findIndex((c, i) => i >= 3 && Number.isFinite(Number(c.replace(",", "."))) && Math.abs(Number(c.replace(",", "."))) <= 180);
    const magIndex = cells.findIndex((c, i) => i >= 2 && Number.isFinite(Number(c.replace(",", "."))) && Number(c.replace(",", ".")) >= 0 && Number(c.replace(",", ".")) <= 10);
    const lat = latIndex >= 0 ? num(cells[latIndex]?.replace(",", ".")) : null;
    const lon = lonIndex >= 0 ? num(cells[lonIndex]?.replace(",", ".")) : null;
    const magnitude = magIndex >= 0 ? num(cells[magIndex]?.replace(",", ".")) : null;
    const time = (() => {
      let rawDate = String(dateCell ?? "").trim();
      // Kandilli Türkçe format: 26.12.2026 (GG.AA.YYYY) veya ISO.
      const dotted = /^(\d{1,2})[.](\d{1,2})[.](\d{4})$/.exec(rawDate);
      if (dotted) rawDate = `${dotted[3]}-${dotted[2]}-${dotted[1]}`;
      else rawDate = rawDate.replace(/\./g, "-");
      const raw = `${rawDate} ${timeCell ?? ""}`.trim();
      const ms = Date.parse(raw.includes("T") ? raw : raw.replace(" ", "T"));
      return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
    })();
    if (lat === null || lon === null || time === null) continue;
    const place = cells.find((c, i) => i > Math.max(latIndex, lonIndex, magIndex) && c.length > 3 && !/^\d/.test(c)) ?? "Türkiye";
    const event = normalizeEarthquakeEvent(
      {
        id: `kandilli-${time}-${lat}-${lon}`,
        latitude: lat,
        longitude: lon,
        magnitude,
        time,
        place,
        depth_km: cells.find((c, i) => i > Math.max(latIndex, lonIndex, magIndex) && /^\d+(\.\d+)?\s*km$/i.test(c)) ?? null,
        url: undefined,
      },
      "Kandilli",
    );
    if (event) out.push(event);
  }
  return out;
}

async function fetchJson(url: string, fetchImpl: FetchLike, timeoutMs: number): Promise<unknown | null> {
  try {
    const res = await fetchImpl(url, {
      headers: { Accept: "application/json, text/plain,*/*", "User-Agent": "MuglaMonitor/2.0" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

async function fetchText(url: string, fetchImpl: FetchLike, timeoutMs: number): Promise<string | null> {
  try {
    const res = await fetchImpl(url, {
      headers: { Accept: "text/html,application/xhtml+xml,*/*;q=0.8", "User-Agent": "MuglaMonitor/2.0" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

export interface TurkishEarthquakeResult {
  available: boolean;
  source: string;
  earthquakes: EarthquakeEvent[];
  fetched_at: string;
  error?: string;
}

/**
 * AFAD JSON'u dener; başarısızsa Kandilli HTML'sini dener. Hiçbiri yoksa
 * available:false + error döner (çağıran USGS fallback'ini kullanır).
 */
export async function fetchTurkishEarthquakes(
  fetchImpl: FetchLike = globalThis.fetch,
  timeoutMs = 8000,
): Promise<TurkishEarthquakeResult> {
  const fetchedAt = new Date().toISOString();
  const errors: string[] = [];

  const afadPayload = await fetchJson(afadFilterUrl(AFAD_EVENTS_BASE_URL), fetchImpl, timeoutMs);
  if (afadPayload !== null) {
    const events = parseAfadJson(afadPayload);
    if (events.length > 0) {
      return {
        available: true,
        source: "AFAD",
        earthquakes: events,
        fetched_at: fetchedAt,
      };
    }
    errors.push("AFAD: 0 geçerli Muğla bölgesi olayı");
  } else {
    errors.push("AFAD: istek başarısız/zaman aşımı");
  }

  const html = await fetchText(KANDILLI_EVENTS_URL, fetchImpl, timeoutMs);
  if (html !== null) {
    const events = parseKandilliHtml(html);
    if (events.length > 0) {
      return {
        available: true,
        source: "Kandilli",
        earthquakes: events,
        fetched_at: fetchedAt,
      };
    }
    errors.push("Kandilli: 0 geçerli Muğla bölgesi olayı");
  } else {
    errors.push("Kandilli: istek başarısız/zaman aşımı");
  }

  return {
    available: false,
    source: "AFAD/Kandilli",
    earthquakes: [],
    fetched_at: fetchedAt,
    error: errors.slice(0, 2).join("; "),
  };
}

/** USGS + AFAD/Kandilli kayıtlarını id/coğrafya/time ile birleştir. */
export function mergeEarthquakeEvents(
  primary: EarthquakeEvent[],
  secondary: EarthquakeEvent[],
): EarthquakeEvent[] {
  const seen = new Set<string>();
  const out: EarthquakeEvent[] = [];
  for (const event of [...primary, ...secondary]) {
    // Aynı deprem farklı kaynakta farklı id ile gelebilir; koordinat+zamana
    // göre birleştir (id'yi anahtar yapmak duplicate kayıtlara yol açar).
    const key = `${event.time}::${event.lat}::${event.lon}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(event);
  }
  return out.sort((a, b) => (a.time < b.time ? 1 : -1));
}