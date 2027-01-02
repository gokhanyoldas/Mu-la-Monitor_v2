import { queryOptions, useQuery } from "@tanstack/react-query";
import { supabase, isSupabaseClientConfigured } from "@/integrations/supabase/client";
import {
  fetchOpenMeteoAirQualitySnapshot,
  fetchOpenMeteoWeatherSnapshot,
  liveDataQueryOptions,
  type OpenMeteoAirQualitySnapshot,
  type OpenMeteoWeatherSnapshot,
  type TrafficDensitySnapshot,
} from "@/hooks/useLiveData";
import type { RawMonitorDataRow } from "@/lib/heatmapUtils";
import {
  isTrafficVerificationAlertSource,
  type RawTrafficVerificationAlert,
} from "@/utils/trafficVerification";
import type {
  MonitorAiSummaryRecord,
  MonitorDistrictRecord,
  MonitorProtocolMemberRecord,
} from "@/store/useMonitorStore";
import type { DataOrigin } from "@/components/dashboard/DataOriginBadge";

export const dashboardQueryKeys = {
  monitorData: (limit = 50) => ["monitor-data", limit] as const,
  monitorDataAll: ["monitor-data"] as const,
  districts: () => ["districts"] as const,
  alertEventsAll: ["alert-events"] as const,
  alertEvents: (limit = 20) => ["alert-events", "recent", limit] as const,
  trafficAlerts: (hours = 24, limit = 30) => ["alert-events", "traffic", hours, limit] as const,
  protocolMembersAll: ["protocol-members"] as const,
  protocolMembers: (limit = 100) => ["protocol-members", limit] as const,
  protocolChanges: (limit = 20) => ["protocol-changes", limit] as const,
  aiSummariesAll: ["ai-summaries"] as const,
  aiSummaries: (limit = 6) => ["ai-summaries", limit] as const,
  liveDataCacheBootstrap: (limit = 30) => ["live-data-cache", "bootstrap", limit] as const,
  socialPostsAll: ["social-posts"] as const,
  socialPosts: (limit = 120) => ["social-posts", limit] as const,
  openMeteoWeather: () => ["open-meteo", "weather", "mugla"] as const,
  openMeteoAirQuality: () => ["open-meteo", "air-quality", "mugla"] as const,
  openMeteoFireRisk: () => ["open-meteo", "fire-risk", "mugla"] as const,
  usgsEarthquakes: (radiusKm = 300, minMagnitude = 2.5) =>
    ["usgs", "earthquakes", radiusKm, minMagnitude] as const,
  flights: () => ["transport", "flights"] as const,
  busSchedule: () => ["transport", "bus-schedule"] as const,
};

type BootstrapTable =
  | "monitor_data"
  | "districts"
  | "protocol_members"
  | "protocol_changes"
  | "ai_summaries"
  | "live_data_cache"
  | "social_posts";

function hoursAgoIso(hours: number): string {
  return new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
}

async function safeOrderedSelect<T = Record<string, unknown>>(
  table: BootstrapTable,
  columns: string,
  orderCol: string,
  ascending: boolean,
  limitCount: number,
  dateWindow?: { col: string; since: string }
): Promise<T[]> {
  if (!isSupabaseClientConfigured || typeof supabase?.from !== "function") {
    return [];
  }
  try {
    const qb = supabase.from(table) as unknown as {
      select?: (cols: string) => {
        order?: (
          col: string,
          opts: { ascending: boolean }
        ) => {
          gte?: (col: string, since: string) => { limit?: (n: number) => Promise<{ data: unknown[] | null; error: unknown }> };
          limit?: (n: number) => Promise<{ data: unknown[] | null; error: unknown }>;
        };
      };
    };
    let ordered = qb?.select?.(columns)?.order?.(orderCol, { ascending });
    if (dateWindow && ordered && typeof ordered.gte === "function") {
      ordered = ordered.gte(dateWindow.col, dateWindow.since);
    }
    if (ordered && typeof ordered.limit === "function") {
      const res = await ordered.limit(limitCount);
      if (!res?.error && Array.isArray(res?.data)) {
        return res.data as T[];
      }
    }
    return [];
  } catch {
    return [];
  }
}

// ── 1. Supabase Core Tables ───────────────────────────────────────────────────

export function monitorDataQueryOptions(limit = 50) {
  return queryOptions<RawMonitorDataRow[]>({
    queryKey: dashboardQueryKeys.monitorData(limit),
    queryFn: () =>
      safeOrderedSelect<RawMonitorDataRow>(
        "monitor_data",
        "source, district_name, content, sentiment, category, created_at",
        "created_at",
        false,
        limit,
        { col: "created_at", since: hoursAgoIso(24 * 7) }
      ),
  });
}

export function useMonitorDataQuery(options?: { limit?: number; enabled?: boolean }) {
  const limit = options?.limit ?? 50;
  return useQuery({
    ...monitorDataQueryOptions(limit),
    enabled: (options?.enabled ?? true) && isSupabaseClientConfigured,
  });
}

export function districtsQueryOptions(limit = 20) {
  return queryOptions<MonitorDistrictRecord[]>({
    queryKey: dashboardQueryKeys.districts(),
    staleTime: 10 * 60 * 1000,
    queryFn: async () => {
      const rows = await safeOrderedSelect<Record<string, unknown>>(
        "districts",
        "id, name, lat, lng",
        "name",
        true,
        limit
      );
      return rows
        .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === "object"))
        .map((r) => {
          const numericId = Number(r.id);
          const lat = Number(r.lat ?? 0);
          const lng = Number(r.lng ?? r.lon ?? 0);
          return {
            id:
              Number.isInteger(numericId) && numericId > 0
                ? numericId
                : String(r.id ?? ""),
            name: String(r.name || "").trim(),
            lat: Number.isFinite(lat) ? lat : 0,
            lng: Number.isFinite(lng) ? lng : 0,
          };
        })
        .filter((r) => Boolean(r.id !== "" && r.name));
    },
  });
}

export function useDistrictsQuery(options?: { enabled?: boolean }) {
  return useQuery({
    ...districtsQueryOptions(),
    enabled: (options?.enabled ?? true) && isSupabaseClientConfigured,
  });
}

export function alertEventsQueryOptions(limit = 20) {
  return queryOptions<Array<Record<string, unknown>>>({
    queryKey: dashboardQueryKeys.alertEvents(limit),
    queryFn: async () => {
      if (!isSupabaseClientConfigured || typeof supabase?.from !== "function") {
        return [];
      }
      try {
        const res = await Promise.resolve(
          supabase
            .from("alert_events")
            .select("*")
            .neq("source", "Demo Veri")
            .gte("created_at", hoursAgoIso(24))
            .order("created_at", { ascending: false })
            .limit(limit)
        );
        if (!res?.error && Array.isArray(res?.data)) {
          return res.data as Array<Record<string, unknown>>;
        }
        return [];
      } catch {
        return [];
      }
    },
  });
}

export function useAlertEventsQuery(options?: { limit?: number; enabled?: boolean }) {
  const limit = options?.limit ?? 20;
  return useQuery({
    ...alertEventsQueryOptions(limit),
    enabled: (options?.enabled ?? true) && isSupabaseClientConfigured,
  });
}

export function trafficAlertsQueryOptions(hours = 24, limit = 30) {
  return queryOptions<RawTrafficVerificationAlert[]>({
    queryKey: dashboardQueryKeys.trafficAlerts(hours, limit),
    refetchInterval: 5 * 60 * 1000,
    queryFn: async () => {
      if (!isSupabaseClientConfigured || typeof supabase?.from !== "function") {
        return [];
      }
      try {
        const since = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
        const res = await Promise.resolve(
          supabase
            .from("alert_events")
            .select("id, title, body, severity, source, created_at, metadata")
            .eq("type", "traffic")
            .gte("created_at", since)
            .order("created_at", { ascending: false })
            .limit(limit)
        );
        if (res?.error || !Array.isArray(res?.data)) {
          return [];
        }
        return (res.data as unknown as RawTrafficVerificationAlert[]).filter(
          (alert) =>
            isTrafficVerificationAlertSource(alert.source) ||
            alert.metadata?.verified === true ||
            Boolean(alert.metadata?.verified_sources?.length)
        );
      } catch {
        return [];
      }
    },
  });
}

export function useTrafficAlertsQuery(options?: {
  hours?: number;
  limit?: number;
  enabled?: boolean;
}) {
  return useQuery({
    ...trafficAlertsQueryOptions(options?.hours ?? 24, options?.limit ?? 30),
    enabled: (options?.enabled ?? true) && isSupabaseClientConfigured,
  });
}

export function protocolMembersQueryOptions(limit = 100) {
  return queryOptions<MonitorProtocolMemberRecord[]>({
    queryKey: dashboardQueryKeys.protocolMembers(limit),
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      const rows = await safeOrderedSelect<Record<string, unknown>>(
        "protocol_members",
        "id, isim, unvan, kategori, telefon, faks, district, updated_at",
        "updated_at",
        false,
        limit
      );
      return rows
        .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === "object"))
        .map((r) => ({
          id: String(r.id ?? ""),
          isim: String(r.isim ?? "").trim(),
          unvan: String(r.unvan ?? "").trim(),
          kategori: String(r.kategori ?? "").trim(),
          telefon: String(r.telefon ?? ""),
          faks: String(r.faks ?? ""),
          district: typeof r.district === "string" ? r.district : null,
          updatedAt:
            typeof r.updated_at === "string" ? r.updated_at : new Date().toISOString(),
        }))
        .filter((r) => Boolean(r.isim && r.unvan));
    },
  });
}

export interface RawProtocolChangeRow {
  unvan?: string | null;
  isim_new?: string | null;
  scraped_at?: string | null;
}

export function protocolChangesQueryOptions(limit = 20) {
  return queryOptions<RawProtocolChangeRow[]>({
    queryKey: dashboardQueryKeys.protocolChanges(limit),
    staleTime: 5 * 60 * 1000,
    queryFn: () =>
      safeOrderedSelect<RawProtocolChangeRow>(
        "protocol_changes",
        "unvan, isim_new, scraped_at",
        "scraped_at",
        false,
        limit
      ),
  });
}

export function aiSummariesQueryOptions(limit = 6) {
  return queryOptions<MonitorAiSummaryRecord[]>({
    queryKey: dashboardQueryKeys.aiSummaries(limit),
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      const rows = await safeOrderedSelect<Record<string, unknown>>(
        "ai_summaries",
        "type, date, summary, generated_at",
        "generated_at",
        false,
        limit,
        { col: "generated_at", since: hoursAgoIso(24 * 7) }
      );
      const parsed: MonitorAiSummaryRecord[] = [];
      for (const row of rows) {
        if (!row || typeof row !== "object") continue;
        const type = String(row.type || "").trim();
        const summary = String(row.summary || "").trim();
        if (!type || !summary) continue;
        parsed.push({
          type,
          date: String(row.date || ""),
          summary,
          generatedAt:
            typeof row.generated_at === "string"
              ? row.generated_at
              : new Date().toISOString(),
        });
      }
      return parsed;
    },
  });
}

export interface LiveDataCacheRow {
  data_type?: string;
  data?: unknown;
  fetched_at?: string;
}

export function liveDataCacheBootstrapQueryOptions(limit = 30) {
  return queryOptions<LiveDataCacheRow[]>({
    queryKey: dashboardQueryKeys.liveDataCacheBootstrap(limit),
    queryFn: () =>
      safeOrderedSelect<LiveDataCacheRow>(
        "live_data_cache",
        "data_type, data, fetched_at",
        "fetched_at",
        false,
        limit
      ),
  });
}

export interface RawSocialPostRow {
  id?: string | number | null;
  platform?: string | null;
  content?: string | null;
  sentiment?: string | null;
  district?: string | null;
  region?: string | null;
  author?: string | null;
  url?: string | null;
  published_at?: string | null;
  keywords_matched?: string[] | null;
}

export function socialPostsQueryOptions(limit = 120) {
  return queryOptions<RawSocialPostRow[]>({
    queryKey: dashboardQueryKeys.socialPosts(limit),
    queryFn: () =>
      safeOrderedSelect<RawSocialPostRow>(
        "social_posts",
        "id, platform, content, sentiment, district, region, author, url, published_at, keywords_matched",
        "published_at",
        false,
        limit,
        { col: "published_at", since: hoursAgoIso(24 * 7) }
      ),
  });
}

export function useSocialPostsQuery(options?: { limit?: number; enabled?: boolean }) {
  const limit = options?.limit ?? 120;
  return useQuery({
    ...socialPostsQueryOptions(limit),
    enabled: (options?.enabled ?? true) && isSupabaseClientConfigured,
  });
}

// ── 2. Open-Meteo & TomTom Client Fetches ─────────────────────────────────────

export function openMeteoWeatherQueryOptions() {
  return queryOptions<OpenMeteoWeatherSnapshot>({
    queryKey: dashboardQueryKeys.openMeteoWeather(),
    staleTime: 10 * 60 * 1000,
    refetchInterval: 15 * 60 * 1000,
    queryFn: ({ signal }) => fetchOpenMeteoWeatherSnapshot(signal),
  });
}

export function useOpenMeteoWeatherQuery(options?: { enabled?: boolean }) {
  return useQuery({
    ...openMeteoWeatherQueryOptions(),
    enabled: options?.enabled ?? true,
  });
}

export function openMeteoAirQualityQueryOptions() {
  return queryOptions<OpenMeteoAirQualitySnapshot>({
    queryKey: dashboardQueryKeys.openMeteoAirQuality(),
    staleTime: 15 * 60 * 1000,
    refetchInterval: 30 * 60 * 1000,
    queryFn: ({ signal }) => fetchOpenMeteoAirQualitySnapshot(signal),
  });
}

export function useOpenMeteoAirQualityQuery(options?: { enabled?: boolean }) {
  return useQuery({
    ...openMeteoAirQualityQueryOptions(),
    enabled: options?.enabled ?? true,
  });
}

export interface FireRiskData {
  fwi_score: number;
  danger_level: "çok düşük" | "düşük" | "orta" | "yüksek" | "çok yüksek" | "aşırı";
  temperature: number;
  relative_humidity: number;
  wind_speed: number;
  precipitation: number;
  lastUpdated: string;
  source: string;
}

function calculateFWI(temp: number, rh: number, wind: number, precip: number): number {
  const ffmc = Math.max(0, Math.min(100, temp * 0.65 + (100 - rh) * 0.35 - precip * 8));
  const isi = wind * 0.4 + Math.max(0, ffmc - 50) * 0.2;
  const month = new Date().getMonth();
  const seasonFactor = [0.3, 0.3, 0.4, 0.5, 0.7, 0.85, 1.0, 1.0, 0.9, 0.6, 0.4, 0.3][month];
  const bui = seasonFactor * 100 * Math.max(0, 1 - rh / 100);
  const fwi = (isi * 0.4 + bui * 0.6) * seasonFactor;
  return Math.round(Math.min(fwi, 100));
}

function fwiToLevel(score: number): FireRiskData["danger_level"] {
  if (score >= 80) return "aşırı";
  if (score >= 65) return "çok yüksek";
  if (score >= 45) return "yüksek";
  if (score >= 25) return "orta";
  if (score >= 10) return "düşük";
  return "çok düşük";
}

export function openMeteoFireRiskQueryOptions() {
  return queryOptions<FireRiskData | null>({
    queryKey: dashboardQueryKeys.openMeteoFireRisk(),
    staleTime: 15 * 60 * 1000,
    refetchInterval: 30 * 60 * 1000,
    queryFn: async ({ signal }) => {
      if (typeof fetch !== "function") return null;
      const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), 8000) : null;
      const onAbort = () => controller?.abort();
      signal?.addEventListener("abort", onAbort, { once: true });
      try {
        const res = await fetch(
          "https://api.open-meteo.com/v1/forecast?latitude=37.2153&longitude=28.3636" +
            "&current=temperature_2m,relative_humidity_2m,wind_speed_10m,precipitation" +
            "&daily=precipitation_sum&timezone=Europe%2FIstanbul&forecast_days=1",
          controller ? { signal: controller.signal } : undefined
        );
        if (!res || !res.ok) return null;
        const d = await res.json();
        const cur = d?.current ?? {};
        const temp = cur.temperature_2m ?? 25;
        const rh = cur.relative_humidity_2m ?? 40;
        const wind = cur.wind_speed_10m ?? 10;
        const precip = cur.precipitation ?? 0;
        const score = calculateFWI(temp, rh, wind, precip);
        return {
          fwi_score: score,
          danger_level: fwiToLevel(score),
          temperature: temp,
          relative_humidity: rh,
          wind_speed: wind,
          precipitation: precip,
          lastUpdated: new Date().toISOString(),
          source: "Open-Meteo + FWI Modeli",
        };
      } catch {
        return null;
      } finally {
        if (timer) clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
      }
    },
  });
}

export function useOpenMeteoFireRiskQuery(options?: { enabled?: boolean }) {
  return useQuery({
    ...openMeteoFireRiskQueryOptions(),
    enabled: options?.enabled ?? true,
  });
}

export function tomtomTrafficQueryOptions(options?: {
  refetchInterval?: number;
  enabled?: boolean;
}) {
  return liveDataQueryOptions<TrafficDensitySnapshot>("traffic_density", {
    refetchInterval: options?.refetchInterval ?? 5 * 60 * 1000,
    enabled: options?.enabled ?? true,
    staleTime: 60_000,
  });
}

export function useTomtomTrafficQuery(options?: {
  refetchInterval?: number;
  enabled?: boolean;
}) {
  return useQuery(tomtomTrafficQueryOptions(options));
}

// ── 3. USGS Earthquakes Feed ──────────────────────────────────────────────────

export interface UsgsQuakeEvent {
  id: string;
  mag: number;
  place: string;
  time: number;
  depth_km: number;
  lat: number;
  lng: number;
  url: string;
}

export interface UsgsEarthquakesResult {
  quakes: UsgsQuakeEvent[];
  fetchedAt: string;
}

const MUGLA_LAT = 37.2153;
const MUGLA_LNG = 28.3636;

export function usgsEarthquakesQueryOptions(radiusKm = 300, minMagnitude = 2.5) {
  return queryOptions<UsgsEarthquakesResult>({
    queryKey: dashboardQueryKeys.usgsEarthquakes(radiusKm, minMagnitude),
    staleTime: 2 * 60 * 1000,
    refetchInterval: 5 * 60 * 1000,
    queryFn: async ({ signal }) => {
      const nowIso = new Date().toISOString();
      if (typeof fetch !== "function") {
        return { quakes: [], fetchedAt: nowIso };
      }
      const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), 10000) : null;
      const onAbort = () => controller?.abort();
      signal?.addEventListener("abort", onAbort, { once: true });
      try {
        const startTime = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
        const res = await fetch(
          `https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&starttime=${startTime}&endtime=${nowIso}&minmagnitude=${minMagnitude}&maxradiuskm=${radiusKm}&latitude=${MUGLA_LAT}&longitude=${MUGLA_LNG}&orderby=time`,
          controller ? { signal: controller.signal } : undefined
        );
        if (!res || !res.ok) {
          return { quakes: [], fetchedAt: nowIso };
        }
        const data = await res.json();
        const features: UsgsQuakeEvent[] = (data?.features ?? [])
          .map((f: any) => ({
            id: String(f?.id ?? `eq-${Date.now()}`),
            mag: Number(f?.properties?.mag ?? 0),
            place: String(f?.properties?.place ?? ""),
            time: Number(f?.properties?.time ?? 0),
            depth_km: Number(f?.geometry?.coordinates?.[2] ?? 0),
            lat: Number(f?.geometry?.coordinates?.[1] ?? 0),
            lng: Number(f?.geometry?.coordinates?.[0] ?? 0),
            url: String(f?.properties?.url ?? "#"),
          }))
          .filter((q: UsgsQuakeEvent) => q.mag >= minMagnitude);

        return { quakes: features, fetchedAt: new Date().toISOString() };
      } catch {
        return { quakes: [], fetchedAt: nowIso };
      } finally {
        if (timer) clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
      }
    },
  });
}

export function useUsgsEarthquakesQuery(options?: {
  radiusKm?: number;
  minMagnitude?: number;
  enabled?: boolean;
}) {
  return useQuery({
    ...usgsEarthquakesQueryOptions(options?.radiusKm ?? 300, options?.minMagnitude ?? 2.5),
    enabled: options?.enabled ?? true,
  });
}

// ── 4. Deduplicated Transport Queries (Flights & Bus Schedule) ────────────────

export interface FlightItem {
  flightNo: string;
  airline: string;
  destination: string;
  scheduled: string;
  estimated: string;
  status:
    | "on_time"
    | "delayed"
    | "landed"
    | "boarding"
    | "departed"
    | "cancelled"
    | "en_route"
    | "approach"
    | "transit";
  gate?: string;
  terminal?: string;
  altitude?: number;
  velocity?: number;
  distance_km?: number;
  aircraft_type?: string;
  origin_country?: string;
  is_transit?: boolean;
}

export interface AirportFlightsData {
  code: string;
  name: string;
  departures: FlightItem[];
  arrivals: FlightItem[];
}

export interface FlightsQueryPayload {
  airports: AirportFlightsData[];
  summary: {
    dlm: number;
    bjv: number;
    isLive: boolean;
  };
  isLive: boolean;
  fetchedAt: string | null;
}

export const REFERENCE_AIRPORTS: AirportFlightsData[] = [
  {
    code: "DLM",
    name: "Dalaman Havalimanı",
    departures: [
      { flightNo: "TK 2559", airline: "Türk Hava Yolları", destination: "İstanbul (IST)", scheduled: "10:15", estimated: "10:15", status: "on_time", gate: "D2" },
      { flightNo: "PC 2293", airline: "Pegasus", destination: "Sabiha Gökçen (SAW)", scheduled: "11:40", estimated: "11:40", status: "on_time", gate: "D4" },
      { flightNo: "VF 4136", airline: "AJet", destination: "Ankara (ESB)", scheduled: "13:20", estimated: "13:20", status: "on_time", gate: "D1" },
      { flightNo: "XQ 513", airline: "SunExpress", destination: "Londra (LGW)", scheduled: "15:05", estimated: "15:05", status: "on_time", gate: "I3" },
    ],
    arrivals: [
      { flightNo: "TK 2558", airline: "Türk Hava Yolları", destination: "İstanbul (IST)", scheduled: "09:30", estimated: "09:30", status: "on_time", gate: "D2" },
      { flightNo: "PC 2292", airline: "Pegasus", destination: "Sabiha Gökçen (SAW)", scheduled: "10:55", estimated: "10:55", status: "on_time", gate: "D4" },
      { flightNo: "XQ 512", airline: "SunExpress", destination: "Londra (LGW)", scheduled: "14:15", estimated: "14:15", status: "on_time", gate: "I3" },
      { flightNo: "VF 4135", airline: "AJet", destination: "Ankara (ESB)", scheduled: "12:35", estimated: "12:35", status: "on_time", gate: "D1" },
    ],
  },
  {
    code: "BJV",
    name: "Milas-Bodrum Havalimanı",
    departures: [
      { flightNo: "TK 2515", airline: "Türk Hava Yolları", destination: "İstanbul (IST)", scheduled: "10:45", estimated: "10:45", status: "on_time", gate: "A1" },
      { flightNo: "PC 2244", airline: "Pegasus", destination: "Sabiha Gökçen (SAW)", scheduled: "12:10", estimated: "12:10", status: "on_time", gate: "A3" },
      { flightNo: "VF 4123", airline: "AJet", destination: "Ankara (ESB)", scheduled: "14:00", estimated: "14:00", status: "on_time", gate: "A2" },
      { flightNo: "U2 8841", airline: "easyJet", destination: "Londra (LGW)", scheduled: "16:25", estimated: "16:25", status: "on_time", gate: "B2" },
    ],
    arrivals: [
      { flightNo: "TK 2514", airline: "Türk Hava Yolları", destination: "İstanbul (IST)", scheduled: "09:55", estimated: "09:55", status: "on_time", gate: "A1" },
      { flightNo: "PC 2243", airline: "Pegasus", destination: "Sabiha Gökçen (SAW)", scheduled: "11:25", estimated: "11:25", status: "on_time", gate: "A3" },
      { flightNo: "VF 4122", airline: "AJet", destination: "Ankara (ESB)", scheduled: "13:15", estimated: "13:15", status: "on_time", gate: "A2" },
      { flightNo: "U2 8840", airline: "easyJet", destination: "Londra (LGW)", scheduled: "15:40", estimated: "15:40", status: "on_time", gate: "B2" },
    ],
  },
];

function normalizeFlightStatus(raw: unknown): FlightItem["status"] {
  const s = String(raw || "").toLowerCase();
  if (s === "delayed" || s.includes("gecik")) return "delayed";
  if (s === "landed" || s.includes("alanda") || s.includes("indi")) return "landed";
  if (s === "boarding" || s.includes("biniş")) return "boarding";
  if (s === "departed" || s.includes("tırman") || s.includes("kalk")) return "departed";
  if (s === "cancelled" || s.includes("iptal")) return "cancelled";
  if (s === "approach" || s.includes("iniş") || s.includes("yaklaş")) return "approach";
  if (s === "en_route" || s.includes("havada") || s.includes("bölge")) return "en_route";
  return "on_time";
}

function normalizeFlightsPayload(json: any): FlightsQueryPayload | null {
  if (!json || typeof json !== "object" || !json.airports) return null;

  if (!Array.isArray(json.airports) && (json.airports.DLM || json.airports.BJV)) {
    const isLive = json.source === "adsb";
    const list: AirportFlightsData[] = (["DLM", "BJV"] as const).map((code) => {
      const entry = json.airports[code];
      const rawFlights: any[] = Array.isArray(entry?.flights) ? entry.flights : [];
      const mapped: FlightItem[] = rawFlights.map((f) => ({
        flightNo: String(f.flight_no ?? f.callsign ?? ""),
        airline: String(f.airline ?? "Ticari Uçuş"),
        destination: String(f.origin_or_dest ?? code),
        scheduled: f.is_reference ? "Planlı" : "Canlı",
        estimated: f.is_reference ? "Planlı" : "Canlı",
        status: normalizeFlightStatus(f.status),
        altitude: typeof f.altitude_ft === "number" ? f.altitude_ft : undefined,
        velocity: typeof f.speed_kts === "number" ? Math.round(f.speed_kts * 1.852) : undefined,
        distance_km: typeof f.distance_km === "number" ? f.distance_km : undefined,
        aircraft_type: typeof f.aircraft_type === "string" ? f.aircraft_type : undefined,
        is_transit: typeof f.distance_km === "number" ? f.distance_km > 60 : false,
      }));
      const departures = mapped.filter(
        (_, i) => rawFlights[i]?.direction === "departure" || rawFlights[i]?.direction === "approach"
      );
      const arrivals = mapped.filter((_, i) => rawFlights[i]?.direction === "arrival");
      return {
        code,
        name: String(
          entry?.name ?? (code === "DLM" ? "Dalaman Havalimanı" : "Milas-Bodrum Havalimanı")
        ),
        departures: departures.length > 0 ? departures : mapped,
        arrivals: arrivals.length > 0 ? arrivals : mapped,
      };
    });

    const dlmCount = isLive
      ? Number(json.airports.DLM?.active_count ?? 0)
      : Number(json.airports.DLM?.daily_reference_flights ?? 118);
    const bjvCount = isLive
      ? Number(json.airports.BJV?.active_count ?? 0)
      : Number(json.airports.BJV?.daily_reference_flights ?? 104);

    return {
      airports: list,
      summary: { dlm: dlmCount, bjv: bjvCount, isLive },
      isLive,
      fetchedAt: new Date().toISOString(),
    };
  }

  if (Array.isArray(json.airports) && json.airports.length > 0) {
    const normalized: AirportFlightsData[] = json.airports.map((ap: Record<string, unknown>) => ({
      code: String(ap.code ?? ""),
      name: String(ap.name ?? ""),
      departures: ((ap.departures as Record<string, unknown>[]) ?? []).map((f) => ({
        flightNo: String(f.flightNo ?? f.flight_no ?? f.callsign ?? ""),
        airline: String(f.airline ?? f.carrier ?? f.origin_country ?? ""),
        destination: String(f.destination ?? f.to ?? ""),
        scheduled: String(f.scheduled ?? f.std ?? ""),
        estimated: String(f.estimated ?? f.etd ?? f.scheduled ?? ""),
        status: normalizeFlightStatus(f.status ?? (f.on_ground === false ? "en_route" : "on_time")),
        gate: f.gate ? String(f.gate) : undefined,
        terminal: f.terminal ? String(f.terminal) : undefined,
        altitude: typeof f.altitude === "number" ? f.altitude : undefined,
        velocity: typeof f.velocity === "number" ? f.velocity : undefined,
        distance_km: typeof f.distance_km === "number" ? f.distance_km : undefined,
        aircraft_type: typeof f.aircraft_type === "string" ? f.aircraft_type : undefined,
        origin_country: typeof f.origin_country === "string" ? f.origin_country : undefined,
        is_transit: typeof f.distance_km === "number" ? f.distance_km > 60 : false,
      })),
      arrivals: ((ap.arrivals as Record<string, unknown>[]) ?? []).map((f) => ({
        flightNo: String(f.flightNo ?? f.flight_no ?? f.callsign ?? ""),
        airline: String(f.airline ?? f.carrier ?? f.origin_country ?? ""),
        destination: String(f.origin ?? f.from ?? ""),
        scheduled: String(f.scheduled ?? f.sta ?? ""),
        estimated: String(f.estimated ?? f.eta ?? f.scheduled ?? ""),
        status: normalizeFlightStatus(f.status ?? (f.on_ground === false ? "en_route" : "on_time")),
        gate: f.gate ? String(f.gate) : undefined,
        terminal: f.terminal ? String(f.terminal) : undefined,
        altitude: typeof f.altitude === "number" ? f.altitude : undefined,
        velocity: typeof f.velocity === "number" ? f.velocity : undefined,
        distance_km: typeof f.distance_km === "number" ? f.distance_km : undefined,
        aircraft_type: typeof f.aircraft_type === "string" ? f.aircraft_type : undefined,
        origin_country: typeof f.origin_country === "string" ? f.origin_country : undefined,
        is_transit: typeof f.distance_km === "number" ? f.distance_km > 60 : false,
      })),
    }));
    const dlm = normalized.find((a) => a.code === "DLM");
    const bjv = normalized.find((a) => a.code === "BJV");
    return {
      airports: normalized,
      summary: {
        dlm: dlm?.departures.length ?? 0,
        bjv: bjv?.departures.length ?? 0,
        isLive: true,
      },
      isLive: true,
      fetchedAt: new Date().toISOString(),
    };
  }

  return null;
}

const REFERENCE_FLIGHTS_PAYLOAD: FlightsQueryPayload = {
  airports: REFERENCE_AIRPORTS,
  summary: { dlm: 118, bjv: 104, isLive: false },
  isLive: false,
  fetchedAt: null,
};

export function flightsQueryOptions() {
  return queryOptions<FlightsQueryPayload>({
    queryKey: dashboardQueryKeys.flights(),
    staleTime: 2 * 60 * 1000,
    refetchInterval: 5 * 60 * 1000,
    queryFn: async ({ signal }) => {
      if (typeof fetch === "function") {
        try {
          const resp = await fetch("/api/flights", { signal });
          if (resp && resp.ok) {
            const json = await resp.json();
            const parsed = normalizeFlightsPayload(json);
            if (parsed && parsed.airports.length > 0) {
              return parsed;
            }
          }
        } catch {
          // fallback to Supabase below
        }
      }

      if (isSupabaseClientConfigured) {
        try {
          const {
            data: { session },
          } = await supabase.auth.getSession();
          let payload: any = null;
          if (session?.access_token) {
            const { data, error } = await supabase.functions.invoke("transport-scrape", {
              body: { type: "flights", source: "adsb" },
            });
            if (!error && data?.airports?.length) payload = data;
          } else {
            const { data: cache } = await supabase
              .from("live_data_cache")
              .select("data")
              .eq("data_type", "flights")
              .maybeSingle();
            if ((cache?.data as any)?.airports?.length) payload = cache!.data;
          }
          const parsed = normalizeFlightsPayload(payload);
          if (parsed && parsed.airports.length > 0) {
            return parsed;
          }
        } catch {
          // fallback to reference schedule below
        }
      }

      return REFERENCE_FLIGHTS_PAYLOAD;
    },
  });
}

export function useFlightsQuery(options?: { enabled?: boolean }) {
  return useQuery({
    ...flightsQueryOptions(),
    enabled: options?.enabled ?? true,
  });
}

export interface BusRoute {
  carrier: string;
  from: string;
  to: string;
  departures: string[];
  duration: string;
  price: string;
  type: "şehirlerarası" | "ilçe";
  line?: string;
  weekday?: string[];
  saturday?: string[];
  sunday?: string[];
  outbound_weekday?: string[];
  outbound_saturday?: string[];
  outbound_sunday?: string[];
  return_weekday?: string[];
  return_saturday?: string[];
  return_sunday?: string[];
  return_price?: string;
  source?: string;
  dataMode?: DataOrigin | "partial";
}

export const REFERENCE_BUS_ROUTES: BusRoute[] = [
  { carrier: "Muğla Koop.", from: "Muğla", to: "Bodrum", departures: ["06:00","07:30","09:00","10:30","12:00","13:30","15:00","16:30","18:00","19:30"], duration: "2s 45dk", price: "₺180", type: "ilçe", source: "Referans sefer planı", dataMode: "reference" },
  { carrier: "Muğla Koop.", from: "Muğla", to: "Fethiye", departures: ["06:30","08:00","09:30","11:00","13:00","15:00","17:00","19:00"], duration: "2s 15dk", price: "₺150", type: "ilçe", source: "Referans sefer planı", dataMode: "reference" },
  { carrier: "Muğla Koop.", from: "Muğla", to: "Marmaris", departures: ["07:00","08:30","10:00","12:00","14:00","16:00","18:00","20:00"], duration: "1s 30dk", price: "₺120", type: "ilçe", source: "Referans sefer planı", dataMode: "reference" },
  { carrier: "Muğla Koop.", from: "Muğla", to: "Dalaman", departures: ["07:00","09:00","11:00","14:00","16:30","19:00"], duration: "1s 45dk", price: "₺130", type: "ilçe", source: "Referans sefer planı", dataMode: "reference" },
  { carrier: "Muğla Koop.", from: "Muğla", to: "Milas", departures: ["06:30","07:30","08:30","09:30","10:30","11:30","13:00","14:30","16:00","17:30","19:00"], duration: "45dk", price: "₺70", type: "ilçe", source: "Referans sefer planı", dataMode: "reference" },
  { carrier: "Pamukkale, Kamil Koç, Metro", from: "Muğla", to: "İstanbul", departures: ["09:30","10:45","12:29","16:30","18:45","21:29","22:45"], duration: "11s", price: "₺1599", type: "şehirlerarası", source: "Referans sefer planı", dataMode: "reference" },
  { carrier: "Kamil Koç, Pamukkale, Metro", from: "Muğla", to: "Ankara", departures: ["05:00","07:20","09:00","12:15","17:00","21:00"], duration: "9s 30dk", price: "₺1050", type: "şehirlerarası", source: "Referans sefer planı", dataMode: "reference" },
  { carrier: "Metro, Kamil Koç, Pamukkale", from: "Muğla", to: "İzmir", departures: ["06:00","08:00","10:00","12:00","14:00","16:00","18:00","20:00"], duration: "3s 30dk", price: "₺420", type: "şehirlerarası", source: "Referans sefer planı", dataMode: "reference" },
  { carrier: "Pamukkale, Kamil Koç, Metro", from: "Muğla", to: "Antalya", departures: ["05:30","07:30","10:00","13:00","16:00","19:00"], duration: "5s", price: "₺850", type: "şehirlerarası", source: "Referans sefer planı", dataMode: "reference" },
  { carrier: "Kamil Koç, Pamukkale, Metro", from: "Muğla", to: "Denizli", departures: ["07:00","09:00","10:00","12:00","15:00","18:00"], duration: "3s", price: "₺420", type: "şehirlerarası", source: "Referans sefer planı", dataMode: "reference" },
  { carrier: "Balıkesir Uludağ, Kamil Koç, Metro", from: "Muğla", to: "Bursa", departures: ["05:00","07:30","10:00","13:00","16:00","19:00"], duration: "7s", price: "₺1120", type: "şehirlerarası", source: "Referans sefer planı", dataMode: "reference" },
];

export interface BusSchedulePayload {
  routes: BusRoute[];
  dataMode: DataOrigin | "partial";
  lastFetchedAt: string | null;
}

function normalizeBusRoutes(
  rawRoutes: Record<string, unknown>[],
  mode: DataOrigin | "partial",
  fallbackSource: string
): BusRoute[] {
  return rawRoutes.map((r) => {
    const weekday = (r.weekday as string[]) ?? (r.departures as string[]) ?? [];
    return {
      carrier: String(r.carrier ?? "MUTTAŞ"),
      from: String(r.from ?? "Muğla"),
      to: String(r.to ?? ""),
      departures: weekday.length > 0 ? weekday : ["—"],
      duration: String(r.duration ?? "—"),
      price: String(r.price ?? "—"),
      type: (String(r.type ?? "ilçe") === "şehirlerarası"
        ? "şehirlerarası"
        : "ilçe") as BusRoute["type"],
      line: r.line ? String(r.line) : undefined,
      weekday,
      saturday: (r.saturday as string[]) ?? [],
      sunday: (r.sunday as string[]) ?? [],
      outbound_weekday: (r.outbound_weekday as string[]) ?? weekday,
      outbound_saturday: (r.outbound_saturday as string[]) ?? weekday,
      outbound_sunday: (r.outbound_sunday as string[]) ?? weekday,
      return_weekday: (r.return_weekday as string[]) ?? [],
      return_saturday: (r.return_saturday as string[]) ?? [],
      return_sunday: (r.return_sunday as string[]) ?? [],
      return_price: r.return_price ? String(r.return_price) : undefined,
      source: r.source ? String(r.source) : fallbackSource,
      dataMode: mode,
    };
  });
}

interface StructuredBusScheduleRow {
  line_code?: string | null;
  route_name?: string | null;
  operator?: string | null;
  direction?: number | null;
  day_type?: string | null;
  departures?: unknown;
  source_url?: string | null;
  fetched_at?: string | null;
}

function parseRouteEndpoints(routeName: string): { from: string; to: string } {
  const cleaned = routeName.replace(/\s+/g, " ").trim();
  const parts = cleaned.split(/\s*(?:→|->|–|—|-)\s*/).filter(Boolean);
  if (parts.length >= 2) {
    return { from: parts[0], to: parts[parts.length - 1] };
  }
  return { from: "Menteşe", to: cleaned || "Muğla" };
}

export function mapStructuredBusScheduleRows(
  rows: StructuredBusScheduleRow[],
  mode: DataOrigin | "partial" = "cached"
): { routes: BusRoute[]; latestFetchedAt: string | null } {
  const grouped = new Map<string, StructuredBusScheduleRow[]>();
  let latestFetchedAt: string | null = null;
  let latestMs = Number.NEGATIVE_INFINITY;

  for (const row of rows) {
    const code = String(row.line_code ?? "").trim();
    const routeName = String(row.route_name ?? "").trim();
    if (!code && !routeName) continue;
    const key = code || routeName;
    const list = grouped.get(key) ?? [];
    list.push(row);
    grouped.set(key, list);

    if (row.fetched_at) {
      const ms = Date.parse(row.fetched_at);
      if (Number.isFinite(ms) && ms > latestMs) {
        latestMs = ms;
        latestFetchedAt = row.fetched_at;
      }
    }
  }

  const routes: BusRoute[] = [];
  for (const [key, lineRows] of grouped.entries()) {
    const first = lineRows[0];
    const routeName = String(first.route_name ?? key).trim();
    const { from, to } = parseRouteEndpoints(routeName);
    const extractTimes = (dir: number, dayType: "weekday" | "weekend"): string[] => {
      const match = lineRows.find(
        (r) => Number(r.direction ?? 0) === dir && String(r.day_type ?? "weekday") === dayType
      );
      if (!match || !Array.isArray(match.departures)) return [];
      return match.departures
        .map((item) => (typeof item === "string" ? item.trim() : ""))
        .filter(Boolean);
    };

    const outboundWeekday = extractTimes(0, "weekday");
    const outboundWeekend = extractTimes(0, "weekend");
    const returnWeekday = extractTimes(1, "weekday");
    const returnWeekend = extractTimes(1, "weekend");
    const primaryDepartures =
      outboundWeekday.length > 0
        ? outboundWeekday
        : outboundWeekend.length > 0
          ? outboundWeekend
          : returnWeekday.length > 0
            ? returnWeekday
            : ["—"];

    routes.push({
      carrier: String(first.operator ?? "MUTTAŞ"),
      from,
      to,
      departures: primaryDepartures,
      duration: "—",
      price: "—",
      type: "ilçe",
      line: String(first.line_code ?? "").trim() || undefined,
      weekday: outboundWeekday,
      saturday: outboundWeekend,
      sunday: outboundWeekend,
      outbound_weekday: outboundWeekday.length > 0 ? outboundWeekday : primaryDepartures,
      outbound_saturday: outboundWeekend.length > 0 ? outboundWeekend : primaryDepartures,
      outbound_sunday: outboundWeekend.length > 0 ? outboundWeekend : primaryDepartures,
      return_weekday: returnWeekday,
      return_saturday: returnWeekend,
      return_sunday: returnWeekend,
      source: String(first.source_url ?? "https://ulasim.muttas.com.tr"),
      dataMode: mode,
    });
  }

  return { routes, latestFetchedAt };
}

function ensureBothBusTypes(routes: BusRoute[]): BusRoute[] {
  const hasDistrict = routes.some((r) => r.type === "ilçe");
  const hasIntercity = routes.some((r) => r.type === "şehirlerarası");
  const merged = [...routes];
  if (!hasDistrict) {
    merged.unshift(...REFERENCE_BUS_ROUTES.filter((r) => r.type === "ilçe"));
  }
  if (!hasIntercity) {
    merged.push(...REFERENCE_BUS_ROUTES.filter((r) => r.type === "şehirlerarası"));
  }
  return merged;
}

export function busScheduleQueryOptions() {
  return queryOptions<BusSchedulePayload>({
    queryKey: dashboardQueryKeys.busSchedule(),
    staleTime: 10 * 60 * 1000,
    refetchInterval: 15 * 60 * 1000,
    queryFn: async () => {
      if (!isSupabaseClientConfigured) {
        return { routes: REFERENCE_BUS_ROUTES, dataMode: "reference", lastFetchedAt: null };
      }
      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();
        const { data, error } = session?.access_token
          ? await supabase.functions.invoke("transport-scrape", {
              body: { type: "bus" },
            })
          : { data: null, error: null };

        if (!error && data?.routes?.length) {
          const mode: DataOrigin | "partial" =
            data.partial || data.stale || data.status === "partial" ? "partial" : "live";
          const normalized = normalizeBusRoutes(
            data.routes as Record<string, unknown>[],
            mode,
            "MUTTAŞ canlı veri"
          );
          return {
            routes: ensureBothBusTypes(normalized),
            dataMode: mode,
            lastFetchedAt:
              typeof data.fetched_at === "string"
                ? data.fetched_at
                : typeof data.updated_at === "string"
                  ? data.updated_at
                  : null,
          };
        }

        const [structuredRes, cacheRes] = await Promise.all([
          supabase
            .from("bus_schedule" as never)
            .select("line_code, route_name, operator, direction, day_type, departures, source_url, fetched_at")
            .limit(1200),
          supabase
            .from("live_data_cache")
            .select("data, fetched_at")
            .eq("data_type", "bus_schedule")
            .maybeSingle(),
        ]);

        const structuredRows = Array.isArray(structuredRes.data)
          ? (structuredRes.data as StructuredBusScheduleRow[])
          : [];
        const structured = mapStructuredBusScheduleRows(structuredRows, "cached");

        const cache = cacheRes.data;
        const cached = cache?.data as { routes?: Record<string, unknown>[] } | null;
        const cachedNormalized = cached?.routes?.length
          ? normalizeBusRoutes(cached.routes, "cached", "Önbellekteki son sefer verisi")
          : [];

        // Yapılandırılmış MUTTAŞ ilçe satırları varsa önbellekteki şehirlerarası hatlarla birleştir
        const combined: BusRoute[] =
          structured.routes.length > 0
            ? [
                ...structured.routes,
                ...cachedNormalized.filter((r) => r.type === "şehirlerarası"),
              ]
            : cachedNormalized;

        if (combined.length > 0) {
          const lastFetchedAt = structured.latestFetchedAt ?? cache?.fetched_at ?? null;
          return {
            routes: ensureBothBusTypes(combined),
            dataMode: "cached",
            lastFetchedAt,
          };
        }
      } catch {
        // Fallback to reference routes
      }

      return { routes: REFERENCE_BUS_ROUTES, dataMode: "reference", lastFetchedAt: null };
    },
  });
}

export function useBusScheduleQuery(options?: { enabled?: boolean }) {
  return useQuery({
    ...busScheduleQueryOptions(),
    enabled: options?.enabled ?? true,
  });
}
