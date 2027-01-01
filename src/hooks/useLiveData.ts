import { useEffect, useRef } from "react";
import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase, isSupabaseClientConfigured } from "@/integrations/supabase/client";
import {
  isSupabaseRuntimeAvailable,
  markSupabaseUnavailableIfFatal,
} from "@/lib/supabase-runtime-guard";
import { subscribeToRealtimeTable } from "@/lib/supabase-realtime-singleton";
import {
  DEFAULT_AQI_SNAPSHOT,
  DEFAULT_TRAFFIC_SNAPSHOT,
  DEFAULT_WEATHER_SNAPSHOT,
  eaqiToTurkishLabel,
  weatherCodeToTurkish,
  type TrafficHotspotEntry,
} from "@/data/officialReferenceData";
import { getDistrictBySlug } from "@/data/districts";

export type DataType =
  | "weather" | "air_quality" | "dams" | "protocol" | "news"
  | "economy" | "real_estate" | "tourism" | "road_works" | "energy" | "trends"
  | "demographics" | "education" | "health" | "agriculture" | "traffic_density"
  | "gastronomy" | "budget" | "culture" | "life_quality"
  | "earthquakes" | "all";

export interface OpenMeteoCoords {
  lat: number;
  lng: number;
  districtName?: string;
}

export interface OpenMeteoWeatherSnapshot {
  temperature: number;
  humidity: number;
  windspeed: number;
  wind_speed: number;
  uv_index: number;
  sea_temp: number;
  sea_temp_estimated?: boolean;
  districtName?: string;
  condition: string;
  source: string;
  fetched_at: string;
  isReference: boolean;
}

export interface OpenMeteoAirQualitySnapshot {
  aqi: number;
  pm25: number;
  pm10: number;
  aqi_label: string;
  quality_label: string;
  districtName?: string;
  source: string;
  fetched_at: string;
  isReference: boolean;
}

export interface TrafficDensitySnapshot {
  hotspots?: TrafficHotspotEntry[];
  zones?: Array<TrafficHotspotEntry & { lng?: number }>;
  source?: string;
  status?: string;
  partial?: boolean;
  stale?: boolean;
  cache_hit?: boolean;
  isCached?: boolean;
  isReference?: boolean;
  fetched_at?: string;
  updated_at?: string;
  last_checked_at?: string;
}

// Map reference data types to their edge function
const REFERENCE_TYPES = new Set<DataType>([
  "demographics", "education", "health", "agriculture",
  "traffic_density", "gastronomy", "budget", "culture", "life_quality",
  "air_quality",
]);

const openMeteoCooldownByHost = new Map<string, number>();
const OPEN_METEO_CD_PREFIX = "mugla_openmeteo_cd:";

function readHostCooldown(host: string): number {
  const mem = openMeteoCooldownByHost.get(host) ?? 0;
  try {
    if (typeof sessionStorage !== "undefined") {
      const raw = Number(sessionStorage.getItem(`${OPEN_METEO_CD_PREFIX}${host}`) || 0);
      if (Number.isFinite(raw) && raw > mem) {
        openMeteoCooldownByHost.set(host, raw);
        return raw;
      }
    }
  } catch {
    // sessionStorage unavailable
  }
  return mem;
}

function writeHostCooldown(host: string, untilMs: number): void {
  openMeteoCooldownByHost.set(host, untilMs);
  try {
    if (typeof sessionStorage !== "undefined") {
      sessionStorage.setItem(`${OPEN_METEO_CD_PREFIX}${host}`, String(untilMs));
    }
  } catch {
    // sessionStorage unavailable
  }
}

export function resetOpenMeteoCooldownForTest(): void {
  openMeteoCooldownByHost.clear();
  try {
    if (typeof sessionStorage !== "undefined") {
      for (let i = sessionStorage.length - 1; i >= 0; i -= 1) {
        const key = sessionStorage.key(i);
        if (key?.startsWith(OPEN_METEO_CD_PREFIX)) {
          sessionStorage.removeItem(key);
        }
      }
    }
  } catch {
    // ignore
  }
}

function getOpenMeteoHost(url: string): string | null {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host.endsWith("open-meteo.com") ? host : null;
  } catch {
    return null;
  }
}

async function fetchWithTimeout(
  url: string,
  timeoutMs = 5500,
  externalSignal?: AbortSignal
): Promise<Response | null> {
  if (typeof fetch !== "function") return null;
  const openMeteoHost = getOpenMeteoHost(url);
  if (openMeteoHost && Date.now() < readHostCooldown(openMeteoHost)) {
    return null;
  }

  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  const onExternalAbort = () => controller?.abort();
  if (externalSignal && controller) {
    if (externalSignal.aborted) {
      if (timer) clearTimeout(timer);
      return null;
    }
    externalSignal.addEventListener("abort", onExternalAbort, { once: true });
  }
  try {
    const resp = await fetch(url, controller ? { signal: controller.signal } : undefined);
    if (openMeteoHost && resp?.status === 429) {
      // 429 Too Many Requests durumunda ilgili host için 60 sn geri çekil.
      writeHostCooldown(openMeteoHost, Date.now() + 60_000);
      return null;
    }
    if (!resp || !resp.ok) return null;
    return resp;
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener("abort", onExternalAbort);
    }
  }
}

export async function fetchOpenMeteoWeatherSnapshot(
  signal?: AbortSignal,
  coords?: OpenMeteoCoords
): Promise<OpenMeteoWeatherSnapshot> {
  const lat = coords?.lat ?? 37.2153;
  const lng = coords?.lng ?? 28.3636;
  const resp = await fetchWithTimeout(
    `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m,relative_humidity_2m,wind_speed_10m,weather_code&daily=uv_index_max&timezone=Europe%2FIstanbul&forecast_days=1`,
    5500,
    signal
  );
  if (resp) {
    try {
      const json = await resp.json();
      const cur = json?.current;
      if (cur && typeof cur.temperature_2m === "number") {
        const temp = Math.round(cur.temperature_2m);
        const wind = typeof cur.wind_speed_10m === "number" ? Math.round(cur.wind_speed_10m) : 12;
        const humidity =
          typeof cur.relative_humidity_2m === "number" ? Math.round(cur.relative_humidity_2m) : 60;
        const uvMax = Array.isArray(json?.daily?.uv_index_max)
          ? Math.round(Number(json.daily.uv_index_max[0] ?? 4))
          : 4;
        const code = typeof cur.weather_code === "number" ? cur.weather_code : 3;
        return {
          temperature: temp,
          humidity,
          windspeed: wind,
          wind_speed: wind,
          uv_index: Number.isFinite(uvMax) ? uvMax : 4,
          sea_temp: Math.max(15, Math.min(27, temp + 3)),
          sea_temp_estimated: true,
          districtName: coords?.districtName,
          condition: weatherCodeToTurkish(code),
          source: coords?.districtName
            ? `Open-Meteo Canlı (${coords.districtName})`
            : "Open-Meteo Canlı",
          fetched_at: new Date().toISOString(),
          isReference: false,
        };
      }
    } catch {
      // fallback below
    }
  }
  return DEFAULT_WEATHER_SNAPSHOT as OpenMeteoWeatherSnapshot;
}

export async function fetchOpenMeteoAirQualitySnapshot(
  signal?: AbortSignal,
  coords?: OpenMeteoCoords
): Promise<OpenMeteoAirQualitySnapshot> {
  const lat = coords?.lat ?? 37.2153;
  const lng = coords?.lng ?? 28.3636;
  const resp = await fetchWithTimeout(
    `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat}&longitude=${lng}&current=european_aqi,pm2_5,pm10&timezone=Europe%2FIstanbul`,
    5500,
    signal
  );
  if (resp) {
    try {
      const json = await resp.json();
      const cur = json?.current;
      if (cur && typeof cur.european_aqi === "number") {
        const aqi = Math.round(cur.european_aqi);
        const label = eaqiToTurkishLabel(aqi);
        return {
          aqi,
          pm25: typeof cur.pm2_5 === "number" ? Math.round(cur.pm2_5 * 10) / 10 : 10,
          pm10: typeof cur.pm10 === "number" ? Math.round(cur.pm10 * 10) / 10 : 18,
          aqi_label: label,
          quality_label: label,
          districtName: coords?.districtName,
          source: coords?.districtName
            ? `Open-Meteo EAQI Canlı (${coords.districtName})`
            : "Open-Meteo EAQI Canlı",
          fetched_at: new Date().toISOString(),
          isReference: false,
        };
      }
    } catch {
      // fallback below
    }
  }
  return DEFAULT_AQI_SNAPSHOT as OpenMeteoAirQualitySnapshot;
}

async function fetchDirectPublicFallback<T>(
  type: DataType,
  signal?: AbortSignal
): Promise<T | null> {
  if (type === "weather") {
    return (await fetchOpenMeteoWeatherSnapshot(signal)) as T;
  }

  if (type === "air_quality") {
    return (await fetchOpenMeteoAirQualitySnapshot(signal)) as T;
  }

  if (type === "earthquakes") {
    const resp = await fetchWithTimeout(
      "https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&latitude=37.1&longitude=28.4&maxradiuskm=180&minmagnitude=3.0&limit=10",
      5500,
      signal
    );
    if (resp) {
      try {
        const json = await resp.json();
        if (Array.isArray(json?.features) && json.features.length > 0) {
          const earthquakes = json.features
            .map((f: any) => {
              const mag = Number(f?.properties?.mag);
              if (!Number.isFinite(mag)) return null;
              const coords = Array.isArray(f?.geometry?.coordinates) ? f.geometry.coordinates : [];
              const depth = Number(coords[2]);
              const timeMs = Number(f?.properties?.time);
              return {
                id: String(f?.id ?? `usgs-${timeMs || Date.now()}`),
                magnitude: Math.round(mag * 10) / 10,
                place: String(f?.properties?.place ?? "Muğla Çevresi"),
                location: String(f?.properties?.place ?? "Muğla Çevresi"),
                depth_km: Number.isFinite(depth) ? Math.round(depth * 10) / 10 : null,
                time: Number.isFinite(timeMs) ? new Date(timeMs).toISOString() : new Date().toISOString(),
                url: typeof f?.properties?.url === "string" ? f.properties.url : undefined,
                source: "USGS",
              };
            })
            .filter(Boolean);
          if (earthquakes.length > 0) {
            return {
              earthquakes,
              source: "USGS Canlı",
              fetched_at: new Date().toISOString(),
            } as T;
          }
        }
      } catch {
        // return null if unavailable
      }
    }
    return null;
  }

  if (type === "traffic_density") {
    return DEFAULT_TRAFFIC_SNAPSHOT as T;
  }

  return null;
}

// Last-known-good value from the persistent live_data_cache table.
// Used when the edge function is unreachable, so the dashboard
// still renders the latest snapshot instead of going blank.
function parseTime(value: unknown): number {
  if (typeof value !== "string" || value.trim() === "") return Number.NaN;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : Number.NaN;
}

/**
 * Combine the live Edge Function response with the persistent cache row without
 * letting an older cache row overwrite a newer payload. Freshness is derived
 * from fetched_at/expires_at, never from a `stale:false` flag inside a payload
 * that may be old (the write-before bug that froze traffic_density at 2026-12-16).
 */
export function mergeLivePayload<T>(
  payload: T | null,
  cacheRow: {
    data?: unknown;
    fetched_at?: string | null;
    expires_at?: string | null;
    last_checked_at?: string | null;
    error?: string | null;
    stale?: boolean | null;
} | null,
  type: DataType,
): T | null {
  if (!payload) return null;
  const payloadObj = payload as Record<string, unknown>;
  const cacheData = (cacheRow?.data ?? {}) as Record<string, unknown>;
  const payloadFetchedAt =
    typeof payloadObj.fetched_at === "string" ? payloadObj.fetched_at : null;
  const cacheFetchedAt = cacheRow?.fetched_at ?? null;
  const cacheLastCheckedAt = cacheRow?.last_checked_at ?? null;
  const payloadMs = parseTime(payloadFetchedAt);
  const cacheMs = parseTime(cacheFetchedAt);
  const usePayloadFresh =
    Number.isFinite(payloadMs) && (!Number.isFinite(cacheMs) || payloadMs >= cacheMs);
  const chosenFetchedAt = usePayloadFresh ? payloadFetchedAt : cacheFetchedAt ?? payloadFetchedAt;

  // Cache supplies fields the live handler may omit; live fields always win.
  const merged: Record<string, unknown> = { ...cacheData, ...payloadObj };
  const ttlMs =
    type === "traffic_density"
      ? 10 * 60 * 1000
      : REFERENCE_TYPES.has(type)
        ? 30 * 60 * 1000
        : 5 * 60 * 1000;

  // Tazelik için last_checked_at (son başarılı poll) öncekidir; sütun henüz
  // yoksa (migration henüz uygulanmamışsa) fetched_at'e düşülür. Son kullanma
  // zamanı last_checked_at + TTL'dir; cacheRow.expires_at okunmaz.
  const checkedMs = parseTime(cacheLastCheckedAt ?? (usePayloadFresh ? payloadFetchedAt : cacheFetchedAt ?? payloadFetchedAt));
  const expiresMs = Number.isFinite(checkedMs) ? checkedMs + ttlMs : Number.NaN;
  const chosenExpiresAt = Number.isFinite(expiresMs) ? new Date(expiresMs).toISOString() : null;
  const ageMs = Number.isFinite(checkedMs) ? Date.now() - checkedMs : Number.POSITIVE_INFINITY;
  // Hata / stale bayrağı cacheRow üzerinden de gelir (data içeriğinde değil).
  const cacheError = (cacheRow as { error?: string | null })?.error;
  const cacheStaleFlag = (cacheRow as { stale?: boolean })?.stale;
  const stale =
    !Number.isFinite(checkedMs) ||
    ageMs > ttlMs ||
    (Number.isFinite(expiresMs) && Date.now() >= expiresMs) ||
    cacheStaleFlag === true ||
    merged.stale === true ||
    cacheError != null ||
    merged.error != null;
  const isRealTime =
    !stale && merged.is_real_time !== false && merged.isReference !== true && merged.is_reference !== true;

  // Kartlardaki ölçüm tarihi (fetched_at) değişmez: sadece tazelik hesaplaması
  // last_checked_at üzerinden yapılır.
  return {
    ...merged,
    fetched_at: chosenFetchedAt ?? null,
    expires_at: chosenExpiresAt ?? null,
    stale: stale,
    is_real_time: isRealTime,
  } as T;
}
function cacheTtlMs(type: DataType): number {
  if (type === "traffic_density") return 10 * 60 * 1000;
  return REFERENCE_TYPES.has(type) ? 30 * 60 * 1000 : 5 * 60 * 1000;
}

async function readPersistentCache<T>(type: DataType): Promise<T | null> {
  if (!isSupabaseRuntimeAvailable(isSupabaseClientConfigured)) return null;

  const cacheRow = await selectLiveCacheRow(type);
  if (cacheRow == null || !cacheRow.data) {
    markSupabaseUnavailableIfFatal(null, `live_data_cache:${type}`);
    return null;
  }

  // Tazelik: last_checked_at (son başarılı poll) öncekidir; yoksa fetched_at.
  const checkedMs = parseTime(cacheRow.last_checked_at ?? cacheRow.fetched_at);
  const ttlMs = cacheTtlMs(type);
  const expiresMs = Number.isFinite(checkedMs) ? checkedMs + ttlMs : Number.NaN;
  const ageMs = Number.isFinite(checkedMs) ? Date.now() - checkedMs : Number.POSITIVE_INFINITY;
  const cachedData = cacheRow.data as { error?: unknown; stale?: boolean; is_real_time?: boolean; isReference?: boolean; is_reference?: boolean } | null;
  const dataError = cachedData?.error;
  const dataStale = cachedData?.stale === true;
  const stale =
    !Number.isFinite(checkedMs) ||
    ageMs > ttlMs ||
    (Number.isFinite(expiresMs) && Date.now() >= expiresMs) ||
    cacheRow.error != null ||
    dataError != null ||
    dataStale;
  // Son kullanma zamanı last_checked_at + TTL; eski expires_at stale yapmaz.
  const chosenExpiresAt = Number.isFinite(expiresMs) ? new Date(expiresMs).toISOString() : null;
  const isReference = cachedData?.isReference === true || cachedData?.is_reference === true;
  const isRealTime = !stale && !isReference && cachedData?.is_real_time !== false;
  return {
    ...(cacheRow.data as object),
    stale,
    fetched_at: cacheRow.fetched_at,
    expires_at: chosenExpiresAt,
    is_real_time: isRealTime,
  } as T;
}

/**
 * `live_data_cache` tek satırını okur. `last_checked_at` sütunu migration
 * henüz uygulanmamışsa olmayabilir; bu durumda sütunsuz bir select'e düşülür
 * (sorgu kırılmaz).
 */
async function selectLiveCacheRow(type: DataType): Promise<{
  data?: unknown;
  fetched_at?: string | null;
  expires_at?: string | null;
  last_checked_at?: string | null;
  error?: string | null;
} | null> {
  let error: { message: string } | null = null;
  const { data: firstData, error: firstError } = await supabase
    .from("live_data_cache")
    .select("data, fetched_at, expires_at, last_checked_at, error")
    .eq("data_type", type)
    .maybeSingle();

  if (!firstError && firstData) {
    return firstData as {
      data?: unknown;
      fetched_at?: string | null;
      expires_at?: string | null;
      last_checked_at?: string | null;
      error?: string | null;
    };
  }

  error = firstError ?? null;
  if (error && String(error.message).includes("last_checked_at")) {
    const { data: secondData, error: secondError } = await supabase
      .from("live_data_cache")
      .select("data, fetched_at, expires_at, error")
      .eq("data_type", type)
      .maybeSingle();
    if (!secondError && secondData) {
      return secondData as {
        data?: unknown;
        fetched_at?: string | null;
        expires_at?: string | null;
        last_checked_at?: string | null;
        error?: string | null;
      };
    }
    error = secondError ?? error;
  }
  return null;
}

export function liveDataQueryKey(type: DataType, extraBody?: Record<string, unknown>) {
  return ["live-data", type, extraBody] as const;
}

export function liveDataQueryOptions<T = any>(
  type: DataType,
  options?: {
    refetchInterval?: number;
    enabled?: boolean;
    extraBody?: Record<string, any>;
    staleTime?: number;
  }
) {
  const functionName = REFERENCE_TYPES.has(type) ? "reference-data" : "data-scrape";
  const defaultStaleTime =
    type === "traffic_density"
      ? 10 * 60 * 1000
      : REFERENCE_TYPES.has(type)
        ? 30 * 60 * 1000
        : 5 * 60 * 1000;

  return queryOptions<T | null>({
    queryKey: liveDataQueryKey(type, options?.extraBody),
    queryFn: async ({ signal }) => {
      let resolved: T | null = null;

      if (isSupabaseRuntimeAvailable(isSupabaseClientConfigured)) {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session?.access_token) {
          resolved = await readPersistentCache<T>(type);
        } else {
          const { data, error } = await supabase.functions.invoke(functionName, {
            body: { type, ...options?.extraBody },
          });
          if (error) {
            if (!markSupabaseUnavailableIfFatal(error, `live-data:${type}`)) {
              console.warn(`Live data fallback (${type}):`, error);
              resolved = await readPersistentCache<T>(type);
            }
          } else {
            const payload = (data?.data as T) ?? null;
            if (payload) {
              // Merge the persistent row without letting an older fetched_at win.
              // The old code spread cache data over the live payload and forced
              // the old cache fetched_at, so an unchanged-write (frozen) row was
              // displayed as current even though the handler returned fresh data.
              const cacheRow = await selectLiveCacheRow(type);
              resolved = mergeLivePayload<T>(payload, cacheRow, type) ?? payload;
            } else {
              resolved = null;
            }
          }
        }
      }

      if (resolved !== null && resolved !== undefined) {
        return resolved;
      }

      // Open-Meteo (weather/air_quality), USGS (earthquakes) ve 13 ilçe trafik profili
      // doğrudan senkron kaynaklardan beslenir; böylece Genel Bakış ile sekmeler asla ayrışmaz.
      return fetchDirectPublicFallback<T>(type, signal);
    },
    refetchInterval:
      options?.refetchInterval ??
      (type === "traffic_density"
        ? 10 * 60 * 1000
        : REFERENCE_TYPES.has(type)
          // air_quality TTL'i (30 dk) ile cron yenileme aralığı (refresh-live-fast, 10 dk)
          // uyumlu: refetch, veri TTL'den dolayı expire olmadan önce çalışmalıdır.
          // Eski değer 60 dk idi → 30–60 dk arası veri expire olur ama refetch olmaz,
          // böylece taze AQI "REFERANS" gibi görünürdü.
          ? 30 * 60 * 1000
          : 10 * 60 * 1000),
    refetchIntervalInBackground: false,
    enabled: options?.enabled ?? true,
    retry: 1,
    staleTime: options?.staleTime ?? defaultStaleTime,
  });
}

export function useLiveData<T = any>(
  type: DataType,
  options?: {
    refetchInterval?: number;
    enabled?: boolean;
    extraBody?: Record<string, any>;
    staleTime?: number;
    districtSlug?: string | null;
  }
) {
  const queryClient = useQueryClient();
  const district =
    (type === "weather" || type === "air_quality") && options?.districtSlug
      ? getDistrictBySlug(options.districtSlug)
      : undefined;
  const isCustomDistrict = Boolean(district && district.slug !== "merkez");
  const isEnabled = options?.enabled !== false;
  const extraBodyRef = useRef(options?.extraBody);
  extraBodyRef.current = options?.extraBody;
  const queryClientRef = useRef(queryClient);
  queryClientRef.current = queryClient;

  // Tekil singleton Realtime kanalı üzerinden `live_data_cache` değişikliklerini dinle;
  // her kart için ayrı WebSocket kanalı açılmaz ve state değişiminde kanal yeniden kurulmaz.
  useEffect(() => {
    if (!isEnabled || isCustomDistrict || !isSupabaseClientConfigured) return;

    return subscribeToRealtimeTable("live_data_cache", (payload) => {
      const row = payload.new as {
        data_type?: string;
        data?: T;
        fetched_at?: string | null;
        last_checked_at?: string | null;
      } | undefined;
      if (!row || row.data_type !== type || row.data == null) return;
      // Realtime satırı live_data_cache tablosunun gerçek kaydını taşır;
      // fetched_at (ölçüm tarihi) değişmez; last_checked_at tazelik bayrağı olarak kullanılır.
      const merged = { ...(row.data as object) } as Record<string, unknown>;
      if (row.fetched_at) merged.fetched_at = row.fetched_at;
      if (row.last_checked_at) merged.last_checked_at = row.last_checked_at;
      queryClientRef.current.setQueryData(
        liveDataQueryKey(type, extraBodyRef.current),
        merged as T
      );
    });
  }, [type, isEnabled, isCustomDistrict]);

  const provinceQuery = useQuery(
    liveDataQueryOptions<T>(type, {
      ...options,
      enabled: isEnabled && !isCustomDistrict,
    })
  );

  const districtQuery = useQuery<T | null>({
    queryKey: ["live-data-district", type, district?.slug ?? "province"],
    enabled: isEnabled && isCustomDistrict,
    staleTime: options?.staleTime ?? (type === "air_quality" ? 30 * 60 * 1000 : 15 * 60 * 1000),
    refetchInterval: options?.refetchInterval ?? (type === "air_quality" ? 30 * 60 * 1000 : 15 * 60 * 1000),
    refetchIntervalInBackground: false,
    retry: 0,
    queryFn: async ({ signal }) => {
      if (!district) return null;
      const coords = { lat: district.lat, lng: district.lng, districtName: district.name };
      if (type === "weather") {
        return (await fetchOpenMeteoWeatherSnapshot(signal, coords)) as T;
      }
      if (type === "air_quality") {
        return (await fetchOpenMeteoAirQualitySnapshot(signal, coords)) as T;
      }
      return null;
    },
  });

  return isCustomDistrict ? districtQuery : provinceQuery;
}
