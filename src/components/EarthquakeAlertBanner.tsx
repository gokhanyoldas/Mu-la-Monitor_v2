import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, X, ChevronDown, ChevronUp } from "lucide-react";
import { useTranslation } from "@/hooks/useTranslation";
import { formatQuakeLocation } from "@/hooks/useAISummary";
import { formatRelativeTime } from "@/lib/time-utils";
import { useMonitorStore } from "@/store/useMonitorStore";
import { calculateDistanceKm } from "@/lib/geoUtils";
import { formatMagnitude } from "@/lib/format";
import { decodeHtmlEntities } from "@/lib/muglaRelevance";
import { useUsgsEarthquakesQuery } from "@/queries/dashboardQueries";

// Muğla merkez koordinatları
const MUGLA_LAT = 37.2153;
const MUGLA_LNG = 28.3636;
const RADIUS_KM = 300; // 300km yarıçap (Ege + yakın çevre)
const QUAKE_WINDOW_MS = 24 * 60 * 60 * 1000; // son 24 saat

// Muğla ili ve yakın çevre (Ege + Akdeniz kıyısı) içinStrict coğrafi kutu filtresi.
// USGS maxradiuskm=300 yeterince kesin değil; İskoçya/Alaska/Peru/Rusya/Tonga/Portekiz
// gibi uzak coğrafyaların sızımasını engeller.
const MUGLA_BBOX = {
  minLat: 36.3,
  maxLat: 37.8,
  minLng: 27.0,
  maxLng: 29.9,
};

function inMuglaBBox(lat: number, lng: number): boolean {
  return (
    lat >= MUGLA_BBOX.minLat &&
    lat <= MUGLA_BBOX.maxLat &&
    lng >= MUGLA_BBOX.minLng &&
    lng <= MUGLA_BBOX.maxLng
  );
}

function distanceKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  return calculateDistanceKm({ lat: lat1, lng: lng1 }, { lat: lat2, lng: lng2 });
}

function severityClass(mag: number): string {
  if (mag >= 5.0) return "border-red-500 bg-red-950/60 text-red-300";
  if (mag >= 4.0) return "border-orange-500 bg-orange-950/50 text-orange-300";
  if (mag >= 3.0) return "border-yellow-500 bg-yellow-950/40 text-yellow-200";
  return "border-blue-500/40 bg-blue-950/20 text-blue-200";
}

function magnitudeEmoji(mag: number): string {
  if (mag >= 5.0) return "🔴";
  if (mag >= 4.0) return "🟠";
  if (mag >= 3.0) return "🟡";
  return "🔵";
}

export const EarthquakeAlertBanner = () => {
  const { lang, t } = useTranslation();
  const isEn = lang === "en";
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState(false);

  const { data } = useUsgsEarthquakesQuery({ radiusKm: RADIUS_KM, minMagnitude: 2.5 });
  const quakes = useMemo(() => {
    const cutoff = Date.now() - QUAKE_WINDOW_MS;
    return (data?.quakes ?? [])
      .filter((q) => {
        const t = new Date(q.time).getTime();
        if (!Number.isFinite(t) || t < cutoff) return false;
        // Strict Muğla bounding-box filter: exclude remote earthquakes
        // (e.g. Chignik Alaska, Lluta Peru, Aktash Russia, Atka Alaska,
        // Neiafu Tonga, Quebradillas Puerto Rico, Guaymate Dominican Republic)
        if (!inMuglaBBox(q.lat, q.lng)) return false;
        return true;
      })
      .map((q) => ({
        ...q,
        sourceName: "USGS",
        place: decodeHtmlEntities(q.place || (isEn ? "Unknown" : "Bilinmiyor")),
      }));
  }, [data?.quakes, isEn]);
  const lastFetch = useMemo(
    () => (data?.fetchedAt ? new Date(data.fetchedAt) : null),
    [data?.fetchedAt]
  );

  useEffect(() => {
    if (!data?.quakes?.length) return;
    const quakeItems = data.quakes.map((f) => ({
      id: f.id,
      magnitude: f.mag,
      location: f.place || (isEn ? "Unknown" : "Bilinmiyor"),
      depthKm: f.depth_km,
      occurredAt: new Date(f.time).toISOString(),
      lat: f.lat,
      lng: f.lng,
      url: f.url,
      sourceName: "USGS",
    }));
    useMonitorStore.getState().setEarthquakes(quakeItems, data.fetchedAt);

    // Bildirim Merkezi ile deprem banner'ı aynı USGS kaynağını ve aynı kayıtları kullanır:
    // kritik (M4+) son 24 saatlik depremler bir kez olarak merkezimize yazılır.
    // Aynı Strict Muğla bounding-box filtresi uygulanır: uzak coğrafyalar (Carahue, Tonga,
    // New Mexico, Perryville, Adak, Atka, Elfin Cove, Indonesia, Izu Islands vb.)
    // bildirim merkezi'ne sızıp gelmez.
    const cutoff = Date.now() - QUAKE_WINDOW_MS;
    for (const q of data.quakes) {
      if (!inMuglaBBox(q.lat, q.lng)) continue;
      const occurredAt = new Date(q.time).getTime();
      if (!Number.isFinite(occurredAt) || occurredAt < cutoff || occurredAt > Date.now()) continue;
      if (q.mag < 4.0) continue;
      useMonitorStore.getState().addCitizenAlert({
        message: `Deprem: ${formatMagnitude(q.mag, "tr")} - ${decodeHtmlEntities(q.place || "Bilinmiyor")}`,
        severity: q.mag >= 5 ? "critical" : "warning",
        timestamp: occurredAt,
        sourceUrl: q.url,
        sourceLabel: "USGS",
        refId: `quake:${q.id}`,
      });
    }
  }, [data, isEn]);

  const visible = quakes.filter((q) => !dismissed.has(q.id));
  if (visible.length === 0) return null;

  const topQuake = visible[0];
  const criticalCount = visible.filter((q) => q.mag >= 4.0).length;
  const showCount = expanded ? visible.length : 1;

  const headerTitle =
    criticalCount > 0
      ? isEn
        ? `⚠️ ${criticalCount} CRITICAL EARTHQUAKE${criticalCount > 1 ? "S" : ""} IN LAST 24H`
        : `⚠️ SON 24 SAATTE ${criticalCount} KRİTİK DEPREM`
      : isEn
      ? `${visible.length} EARTHQUAKE EVENT${visible.length > 1 ? "S" : ""} IN LAST 24H`
      : `SON 24 SAATTE ${visible.length} DEPREM AKTİVİTESİ`;

  const moreCount = visible.length - 1;
  const showMoreLabel = isEn
    ? `+ Show ${moreCount} more earthquake${moreCount > 1 ? "s" : ""}`
    : `+ ${moreCount} deprem daha göster`;

  return (
    <div
      role="region"
      aria-label={isEn ? "Earthquake alerts" : "Deprem uyarıları"}
      className={`mx-3 mb-2 rounded-lg border overflow-hidden ${severityClass(topQuake.mag)}`}
    >
      {/* Header */}
      <div className="flex items-center gap-2 px-3 py-2">
        <AlertTriangle size={14} className="flex-shrink-0 animate-pulse" aria-hidden="true" />
        <div className="flex-1 min-w-0">
          <span className="text-[11px] font-mono font-bold">{headerTitle}</span>
          <span className="ml-2 text-[9px] opacity-75">
            {lastFetch ? `${t("updated")}: ${formatRelativeTime(lastFetch, lang)}` : ""}
          </span>
        </div>
        <div className="flex items-center gap-1">
          {visible.length > 1 && (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              aria-expanded={expanded}
              aria-label={
                isEn
                  ? expanded
                    ? "Collapse earthquake list"
                    : "Expand earthquake list"
                  : expanded
                  ? "Deprem listesini daralt"
                  : "Deprem listesini genişlet"
              }
              className="p-1 rounded hover:bg-white/10 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-current"
            >
              {expanded ? <ChevronUp size={12} aria-hidden="true" /> : <ChevronDown size={12} aria-hidden="true" />}
            </button>
          )}
          <button
            type="button"
            onClick={() => setDismissed((prev) => new Set([...prev, ...visible.map((q) => q.id)]))}
            aria-label={isEn ? "Dismiss earthquake alert" : "Deprem uyarısını kapat"}
            className="p-1 rounded hover:bg-white/10 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-current"
          >
            <X size={12} aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Earthquake list */}
      <div className="border-t border-current/20 divide-y divide-current/10">
        {visible.slice(0, showCount).map((q) => {
          const dist = Math.round(distanceKm(MUGLA_LAT, MUGLA_LNG, q.lat, q.lng));
          const ageLabel = formatRelativeTime(q.time, lang);
          const formattedPlace = formatQuakeLocation(q.place, isEn ? "en" : "tr");
          return (
            <div key={q.id} className="flex items-center gap-3 px-3 py-1.5">
              <span className="text-base" aria-hidden="true">
                {magnitudeEmoji(q.mag)}
              </span>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-[12px] font-mono font-bold tabular-nums-stat">{formatMagnitude(q.mag, lang)}</span>
                  <span className="text-[10px] font-mono opacity-85 truncate">{formattedPlace}</span>
                  <span className="text-[9px] font-mono px-1 py-0.5 rounded border border-current/30 text-current/80">
                    {q.sourceName || "USGS"}
                  </span>
                </div>
                <div className="flex gap-2 text-[9px] font-mono opacity-70">
                  <span>
                    {t("quake.depth")}: {q.depth_km.toFixed(0)} km
                  </span>
                  <span>·</span>
                  <span>Muğla: ~{dist} km</span>
                  <span>·</span>
                  <span>{ageLabel}</span>
                </div>
              </div>
              <a
                href={q.url}
                target="_blank"
                rel="noopener noreferrer"
                className="text-[9px] font-mono underline opacity-75 hover:opacity-100 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-current"
              >
                USGS →
              </a>
            </div>
          );
        })}
        {!expanded && visible.length > 1 && (
          <button
            type="button"
            onClick={() => setExpanded(true)}
            className="w-full text-center text-[9px] font-mono py-1.5 opacity-75 hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-current"
          >
            {showMoreLabel}
          </button>
        )}
      </div>
    </div>
  );
};
