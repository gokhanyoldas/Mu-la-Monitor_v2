import { DEFAULT_TRAFFIC_HOTSPOTS, type TrafficHotspotEntry } from "@/data/officialReferenceData";
import type { MonitorDistrictRecord, MonitorTabRecord } from "@/store/useMonitorStore";
import type { RealtimeAlert } from "@/hooks/useRealtimeAlerts";

export type HeatmapPoint = [number, number, number];

export interface RawMonitorDataRow {
  source?: string | null;
  district_name?: string | null;
  content?: string | null;
  sentiment?: string | null;
  category?: string | null;
  created_at?: string | null;
  metrics?: Record<string, unknown> | null;
}

export interface RawAlertEventRow {
  id?: string | number;
  type?: string | null;
  category?: string | null;
  severity?: string | null;
  title?: string | null;
  body?: string | null;
  description?: string | null;
  source?: string | null;
  district?: string | null;
  lat?: number | string | null;
  lon?: number | string | null;
  lng?: number | string | null;
  metadata?: Record<string, unknown> | null;
  dismissed?: boolean;
}

export interface HeatmapSourceInput {
  monitorRows?: RawMonitorDataRow[];
  monitorTabs?: Record<string, MonitorTabRecord> | MonitorTabRecord[];
  trafficHotspots?: Array<
    Partial<TrafficHotspotEntry> & {
      lng?: number;
      district?: string;
      district_name?: string;
      congestion?: number;
      intensity?: number;
      isReference?: boolean;
    }
  >;
  alerts?: RealtimeAlert[];
  rawAlertRows?: RawAlertEventRow[];
  extraPoints?: HeatmapPoint[];
  districtsRegistry?: MonitorDistrictRecord[];
  districtFilter?: string | null;
}

export function normalizeDistrictKey(raw: unknown): string {
  return String(raw ?? "")
    .trim()
    .toLocaleLowerCase("tr-TR")
    .replace(/ı/g, "i")
    .replace(/ğ/g, "g")
    .replace(/ü/g, "u")
    .replace(/ş/g, "s")
    .replace(/ö/g, "o")
    .replace(/ç/g, "c")
    .replace(/\s+/g, " ");
}

export const MUGLA_VERIFIED_DISTRICT_COORDS: Record<string, { name: string; lat: number; lng: number }> =
  Object.fromEntries(
    DEFAULT_TRAFFIC_HOTSPOTS.map((entry) => [
      normalizeDistrictKey(entry.name),
      { name: entry.name, lat: entry.lat, lng: entry.lon },
    ])
  );

export function isValidCoordinate(lat: unknown, lng: unknown): boolean {
  const nLat = typeof lat === "number" ? lat : Number(lat);
  const nLng = typeof lng === "number" ? lng : Number(lng);
  if (!Number.isFinite(nLat) || !Number.isFinite(nLng)) return false;
  if (nLat === 0 && nLng === 0) return false;
  return nLat >= -90 && nLat <= 90 && nLng >= -180 && nLng <= 180;
}

/**
 * Normalizes a raw traffic density (0..100 or 0..1) or alert intensity into [0, 1].
 */
export function normalizeIntensity(raw: unknown, scaleMax?: number): number {
  const value = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(value) || value <= 0) return 0;

  let normalized = value;
  if (scaleMax && scaleMax > 0) {
    normalized = value / scaleMax;
  } else if (value > 1) {
    normalized = value / 100;
  }

  return Math.round(Math.min(1, Math.max(0, normalized)) * 1000) / 1000;
}

export function resolveDistrictCoords(
  districtName: unknown,
  districtsRegistry?: MonitorDistrictRecord[]
): { lat: number; lng: number } | null {
  const key = normalizeDistrictKey(districtName);
  if (!key) return null;

  if (Array.isArray(districtsRegistry)) {
    for (const d of districtsRegistry) {
      if (normalizeDistrictKey(d.name) === key && isValidCoordinate(d.lat, d.lng)) {
        return { lat: d.lat, lng: d.lng };
      }
    }
  }

  const verified = MUGLA_VERIFIED_DISTRICT_COORDS[key];
  if (verified) return { lat: verified.lat, lng: verified.lng };

  for (const [dKey, coords] of Object.entries(MUGLA_VERIFIED_DISTRICT_COORDS)) {
    if (key.includes(dKey)) {
      return { lat: coords.lat, lng: coords.lng };
    }
  }
  return null;
}

function matchesDistrictFilter(districtName: unknown, districtFilter?: string | null): boolean {
  if (!districtFilter) return true;
  const filterKey = normalizeDistrictKey(districtFilter);
  if (!filterKey) return true;
  const targetKey = normalizeDistrictKey(districtName);
  if (!targetKey) return false;
  return targetKey === filterKey || targetKey.includes(filterKey) || filterKey.includes(targetKey);
}

function isDemoSource(source: unknown): boolean {
  const low = normalizeDistrictKey(source);
  return low === "demo veri" || low === "demo" || low.includes("mock");
}

function parseJsonObject(raw: unknown): Record<string, unknown> | null {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) return null;
  try {
    const parsed = JSON.parse(trimmed);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function isTrafficRelatedCategory(category: unknown): boolean {
  const key = normalizeDistrictKey(category);
  return (
    key.includes("ulasim") ||
    key.includes("trafik") ||
    key.includes("traffic") ||
    key.includes("transport") ||
    key.includes("yol")
  );
}

function extractPercentFromText(text: unknown): number | null {
  if (typeof text !== "string" || !text.trim()) return null;
  const match = /%(\d{1,3})|(\d{1,3})\s*%/.exec(text);
  if (!match) return null;
  const num = Number(match[1] ?? match[2]);
  return Number.isFinite(num) && num > 0 && num <= 100 ? num : null;
}

function addPointToBucket(
  buckets: Map<string, HeatmapPoint>,
  lat: number,
  lng: number,
  intensity: number
): void {
  if (!isValidCoordinate(lat, lng)) return;
  const clamped = normalizeIntensity(intensity, 1);
  if (clamped <= 0) return;

  const key = `${lat.toFixed(4)}:${lng.toFixed(4)}`;
  const existing = buckets.get(key);
  if (!existing || clamped > existing[2]) {
    buckets.set(key, [lat, lng, clamped]);
  }
}

function extractNestedTrafficEntries(
  metrics: Record<string, unknown>,
  districtsRegistry: MonitorDistrictRecord[] | undefined,
  districtFilter: string | null | undefined,
  buckets: Map<string, HeatmapPoint>
): number {
  let extracted = 0;
  const listCandidates = [
    metrics.hotspots,
    metrics.zones,
    metrics.districtTraffic,
    metrics.trafficHotspots,
    metrics.districts,
  ];

  for (const list of listCandidates) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const districtLabel = rec.name ?? rec.district ?? rec.district_name;
      if (!matchesDistrictFilter(districtLabel, districtFilter)) continue;

      const directLat = rec.lat;
      const directLng = rec.lng ?? rec.lon;
      const coords = isValidCoordinate(directLat, directLng)
        ? { lat: Number(directLat), lng: Number(directLng) }
        : resolveDistrictCoords(districtLabel, districtsRegistry);
      if (!coords) continue;

      const rawIntensity =
        rec.density ?? rec.congestion ?? rec.congestionPct ?? rec.trafficDensity ?? rec.intensity ?? rec.score;
      const normalized = normalizeIntensity(rawIntensity);
      if (normalized > 0) {
        addPointToBucket(buckets, coords.lat, coords.lng, normalized);
        extracted += 1;
      }
    }
  }

  return extracted;
}

export function extractMonitorTrafficHeatPoints(
  input: Pick<
    HeatmapSourceInput,
    "monitorRows" | "monitorTabs" | "trafficHotspots" | "districtsRegistry" | "districtFilter"
  >
): HeatmapPoint[] {
  const { monitorRows = [], monitorTabs, trafficHotspots = [], districtsRegistry, districtFilter } = input;
  const buckets = new Map<string, HeatmapPoint>();

  const normalizedTabs: MonitorTabRecord[] = Array.isArray(monitorTabs)
    ? monitorTabs
    : monitorTabs && typeof monitorTabs === "object"
      ? Object.values(monitorTabs)
      : [];

  // 1. Structured monitor_data tabs from Zustand store
  for (const tab of normalizedTabs) {
    if (!tab || isDemoSource(tab.source)) continue;
    const metrics = tab.metrics ?? {};
    const nestedCount = extractNestedTrafficEntries(
      metrics,
      districtsRegistry,
      districtFilter,
      buckets
    );

    if (nestedCount === 0 && isTrafficRelatedCategory(tab.tabKey)) {
      const districtLabel = tab.districtName;
      if (districtLabel && matchesDistrictFilter(districtLabel, districtFilter)) {
        const coords = resolveDistrictCoords(districtLabel, districtsRegistry);
        if (coords) {
          const rawMetric =
            metrics.density ??
            metrics.trafficDensity ??
            metrics.congestionPct ??
            metrics.avgDensity ??
            metrics.intensity ??
            extractPercentFromText(tab.summary);
          let intensity = normalizeIntensity(rawMetric);
          if (intensity === 0 && typeof metrics.activeIncidentsCount === "number" && metrics.activeIncidentsCount > 0) {
            intensity = normalizeIntensity(Math.min(100, 35 + metrics.activeIncidentsCount * 15), 100);
          }
          if (intensity === 0 && normalizeDistrictKey(tab.sentiment) === "negative") {
            intensity = 0.65;
          }
          if (intensity > 0) {
            addPointToBucket(buckets, coords.lat, coords.lng, intensity);
          }
        }
      }
    }
  }

  // 2. Raw monitor_data rows fetched directly from Supabase
  for (const row of monitorRows) {
    if (!row || isDemoSource(row.source)) continue;
    const parsedContent = parseJsonObject(row.content);
    const metrics =
      parseJsonObject(parsedContent?.metrics) ?? parseJsonObject(row.metrics) ?? {};
    const nestedCount = extractNestedTrafficEntries(
      metrics,
      districtsRegistry,
      districtFilter,
      buckets
    );

    const category = row.category ?? parsedContent?.tabKey;
    const districtLabel = row.district_name ?? parsedContent?.districtName;
    if (nestedCount === 0 && isTrafficRelatedCategory(category) && districtLabel) {
      if (!matchesDistrictFilter(districtLabel, districtFilter)) continue;
      const coords = resolveDistrictCoords(districtLabel, districtsRegistry);
      if (!coords) continue;

      const summaryText =
        typeof parsedContent?.summary === "string"
          ? parsedContent.summary
          : typeof row.content === "string"
            ? row.content
            : "";

      const rawMetric =
        metrics.density ??
        metrics.trafficDensity ??
        metrics.congestionPct ??
        metrics.avgDensity ??
        metrics.intensity ??
        extractPercentFromText(summaryText);

      let intensity = normalizeIntensity(rawMetric);
      if (intensity === 0 && typeof metrics.activeIncidentsCount === "number" && metrics.activeIncidentsCount > 0) {
        intensity = normalizeIntensity(Math.min(100, 35 + metrics.activeIncidentsCount * 15), 100);
      }
      if (intensity === 0 && normalizeDistrictKey(row.sentiment) === "negative") {
        intensity = 0.65;
      }
      if (intensity > 0) {
        addPointToBucket(buckets, coords.lat, coords.lng, intensity);
      }
    }
  }

  // 3. Verified district traffic hotspots (e.g. live_data_cache traffic_density)
  for (const hotspot of trafficHotspots) {
    if (!hotspot) continue;
    const districtLabel = hotspot.name ?? hotspot.district ?? hotspot.district_name;
    if (districtLabel && !matchesDistrictFilter(districtLabel, districtFilter)) continue;

    const rawLat = hotspot.lat;
    const rawLng = hotspot.lng ?? hotspot.lon;
    const coords = isValidCoordinate(rawLat, rawLng)
      ? { lat: Number(rawLat), lng: Number(rawLng) }
      : resolveDistrictCoords(districtLabel, districtsRegistry);
    if (!coords) continue;

    const rawVal = hotspot.density ?? hotspot.congestion ?? hotspot.intensity;
    const intensity = normalizeIntensity(rawVal);
    if (intensity > 0) {
      addPointToBucket(buckets, coords.lat, coords.lng, intensity);
    }
  }

  return Array.from(buckets.values());
}

export function severityToIntensity(severity: unknown): number {
  const key = normalizeDistrictKey(severity);
  if (key === "critical" || key === "kritik" || key === "urgent" || key === "acil" || key === "extreme") {
    return 1.0;
  }
  if (key === "high" || key === "yuksek" || key === "severe" || key === "error") {
    return 0.8;
  }
  if (key === "medium" || key === "orta" || key === "warning" || key === "warn" || key === "moderate") {
    return 0.55;
  }
  return 0.35;
}

export function extractAlertHeatPoints(
  input: Pick<
    HeatmapSourceInput,
    "alerts" | "rawAlertRows" | "districtsRegistry" | "districtFilter"
  >
): HeatmapPoint[] {
  const { alerts = [], rawAlertRows = [], districtsRegistry, districtFilter } = input;
  const points: HeatmapPoint[] = [];

  for (const alert of alerts) {
    if (!alert || alert.dismissed || isDemoSource(alert.source)) continue;
    if (districtFilter && !matchesDistrictFilter(alert.district ?? `${alert.title} ${alert.body}`, districtFilter)) {
      continue;
    }

    const coords = isValidCoordinate(alert.lat, alert.lon)
      ? { lat: Number(alert.lat), lng: Number(alert.lon) }
      : resolveDistrictCoords(alert.district ?? alert.title, districtsRegistry);
    if (!coords) continue;

    const intensity = severityToIntensity(alert.severity);
    points.push([coords.lat, coords.lng, intensity]);
  }

  for (const row of rawAlertRows) {
    if (!row || row.dismissed || isDemoSource(row.source)) continue;
    const meta = parseJsonObject(row.metadata) ?? {};
    const districtLabel =
      row.district ?? meta.district ?? `${String(row.title ?? "")} ${String(row.body ?? row.description ?? "")}`;
    if (districtFilter && !matchesDistrictFilter(districtLabel, districtFilter)) continue;

    const directLat = row.lat ?? meta.lat;
    const directLng = row.lon ?? row.lng ?? meta.lon ?? meta.lng;
    const coords = isValidCoordinate(directLat, directLng)
      ? { lat: Number(directLat), lng: Number(directLng) }
      : resolveDistrictCoords(row.district ?? meta.district ?? row.title, districtsRegistry);
    if (!coords) continue;

    const explicitIntensity = normalizeIntensity(meta.intensity ?? meta.density);
    const intensity =
      explicitIntensity > 0 ? explicitIntensity : severityToIntensity(row.severity);
    points.push([coords.lat, coords.lng, intensity]);
  }

  return points;
}

/**
 * Combines normalized verified district traffic points (`monitor_data`),
 * OSINT alert coordinates (`alert_events`), and optional extra map points
 * into a deduplicated array of `[lat, lng, intensity]` tuples clamped to `[0, 1]`.
 */
export function buildNormalizedHeatmapPoints(input: HeatmapSourceInput): HeatmapPoint[] {
  const buckets = new Map<string, HeatmapPoint>();

  const trafficPoints = extractMonitorTrafficHeatPoints(input);
  for (const [lat, lng, intensity] of trafficPoints) {
    addPointToBucket(buckets, lat, lng, intensity);
  }

  const alertPoints = extractAlertHeatPoints(input);
  for (const [lat, lng, intensity] of alertPoints) {
    addPointToBucket(buckets, lat, lng, intensity);
  }

  if (Array.isArray(input.extraPoints)) {
    for (const pt of input.extraPoints) {
      if (!Array.isArray(pt) || pt.length < 2) continue;
      const [lat, lng, rawIntensity = 0.5] = pt;
      addPointToBucket(buckets, lat, lng, normalizeIntensity(rawIntensity));
    }
  }

  return Array.from(buckets.values());
}
