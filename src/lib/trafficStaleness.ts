/**
 * Trafik tazelik (staleness) yardımcıları.
 *
 * Kural: bir trafik verisi yalnızca "canlı" gösterilebilir HER ZAMAN tüm
 * hotspot'ların fetched_at (veya yoksa updated_at) değeri son 60 dakikadır.
 * Payload içindeki stale/status bayrakları yanıltıcı olabilir (eski cache
 * satırları "live" + stale:false taşır); bu yüzden tazelik yalnızca
 * hotspot zamandan türetilir.
 */

export const TRAFFIC_MAX_AGE_MS = 60 * 60 * 1000;

export interface TrafficHotspotLike {
  name?: string | null;
  density?: number | string | null;
  fetched_at?: string | null;
  updated_at?: string | null;
  stale?: boolean | null;
}

export interface TrafficSnapshotLike {
  hotspots?: TrafficHotspotLike[] | null;
  zones?: TrafficHotspotLike[] | null;
  fetched_at?: string | null;
  updated_at?: string | null;
  status?: string | null;
  stale?: boolean | null;
  is_real_time?: boolean | null;
  isReference?: boolean | null;
}

/** Safe ISO timestamp parse: invalid/missing → NaN. */
export function parseTrafficTimestamp(value: unknown): number {
  if (typeof value !== "string" || value.trim() === "") return Number.NaN;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : Number.NaN;
}

/** Hotspot'ın son ölçüm zamanı: fetched_at öncelikli, yedek updated_at. */
export function getHotspotTimestamp(hotspot: TrafficHotspotLike): number {
  return parseTrafficTimestamp(hotspot.fetched_at ?? hotspot.updated_at);
}

export function getTrafficHotspots(
  snapshot: TrafficSnapshotLike | null | undefined
): TrafficHotspotLike[] {
  if (!snapshot) return [];
  if (Array.isArray(snapshot.hotspots)) return snapshot.hotspots;
  if (Array.isArray(snapshot.zones)) return snapshot.zones;
  return [];
}

/**
 * Bir hotspot 60 dakikadan eskiyse (veya zamanı yok/geçersizse) taze sayılmaz.
 * Tam 60 dakika sınırında hâlâ taze kabul edilir ("older than 60 minutes").
 */
export function isHotspotFresh(
  hotspot: TrafficHotspotLike | null | undefined,
  now: number = Date.now(),
  maxAgeMs: number = TRAFFIC_MAX_AGE_MS
): boolean {
  if (!hotspot) return false;
  const ts = getHotspotTimestamp(hotspot);
  if (!Number.isFinite(ts)) return false;
  return now - ts <= maxAgeMs;
}

export function filterFreshTrafficHotspots(
  snapshot: TrafficSnapshotLike | null | undefined,
  now: number = Date.now(),
  maxAgeMs: number = TRAFFIC_MAX_AGE_MS
): TrafficHotspotLike[] {
  return getTrafficHotspots(snapshot).filter((h) => isHotspotFresh(h, now, maxAgeMs));
}

export interface TrafficFreshnessInfo {
  /** true yalnızca en az bir hotspot varsa VE HEPSİ 60 dakikadır. */
  live: boolean;
  total: number;
  freshCount: number;
  staleCount: number;
  /** En yeni hotspot zamanı (ISO) — "son güncelleme" metni için. */
  newestFetchedAt: string | null;
}

/**
 * Snapshot tazelik durumunu hotspot fetched_at'lardan hesaplar.
 * Payload'ın `status: "live"` / `stale: false` bayraklarına DİKKAT DİNMEZ.
 */
export function getTrafficFreshness(
  snapshot: TrafficSnapshotLike | null | undefined,
  now: number = Date.now(),
  maxAgeMs: number = TRAFFIC_MAX_AGE_MS
): TrafficFreshnessInfo {
  const hotspots = getTrafficHotspots(snapshot);
  const freshHotspots = hotspots.filter((h) => isHotspotFresh(h, now, maxAgeMs));

  let newestMs = Number.NEGATIVE_INFINITY;
  for (const h of hotspots) {
    const ts = getHotspotTimestamp(h);
    if (Number.isFinite(ts) && ts > newestMs) newestMs = ts;
  }

  return {
    live: hotspots.length > 0 && freshHotspots.length === hotspots.length,
    total: hotspots.length,
    freshCount: freshHotspots.length,
    staleCount: hotspots.length - freshHotspots.length,
    newestFetchedAt: Number.isFinite(newestMs) ? new Date(newestMs).toISOString() : null,
  };
}