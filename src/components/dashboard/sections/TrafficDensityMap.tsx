import { useEffect, useRef, useState, useCallback } from "react";
import { DashboardPanel } from "../DashboardPanel";
import { StatCard } from "../StatCard";
import { Map, Loader2, AlertTriangle, X } from "lucide-react";
import { useLiveData } from "@/hooks/useLiveData";
import { useOptionalUnifiedIntelligence } from "@/contexts/UnifiedIntelligenceContext";
import { useTranslation } from "@/hooks/useTranslation";
import type { GroundTruthTrafficPatch } from "@/services/fieldArbitrationEngine";
import { DEFAULT_TRAFFIC_HOTSPOTS } from "@/data/officialReferenceData";
import { toIstanbul } from "@/lib/istanbulTime";
import { MapLibreMap, type MapMarker, type MapLibreMapRef } from "@/components/map/MapLibreMap";
import MapErrorBoundary from "@/components/map/MapErrorBoundary";
import { MUGLA_DISTRICTS_GEOJSON } from "@/data/muglaDistrictsGeoJSON";
import {
  getTrafficFreshness,
  isHotspotFresh,
} from "@/lib/trafficStaleness";
import { cn } from "@/lib/utils";

type DistrictZone = {
  key: string;
  name: string;
  lat: number;
  lng: number;
  density: number;
  speed?: number;
  freeFlow?: number;
  confidence?: number;
  stale?: boolean;
  fetched_at?: string;
};

const MUĞLA_MIN_LNG = 27.2;
const MUĞLA_MAX_LNG = 29.5;
const MUĞLA_MIN_LAT = 36.5;
const MUĞLA_MAX_LAT = 37.55;

// Lat/lng -> pixel within a projected Muğla box (used only for the lightweight
// warning-patch overlay markers, which stay DOM buttons so they remain
// clickable even when WebGL is unavailable, e.g. jsdom / locked-down browsers).
const projectLatLng = (lat: number, lng: number, w: number, h: number) => ({
  x: ((lng - MUĞLA_MIN_LNG) / (MUĞLA_MAX_LNG - MUĞLA_MIN_LNG)) * w,
  y: ((MUĞLA_MAX_LAT - lat) / (MUĞLA_MAX_LAT - MUĞLA_MIN_LAT)) * h,
});

const fallbackZones: DistrictZone[] = DEFAULT_TRAFFIC_HOTSPOTS.map((h) => ({
  key: h.name,
  name: h.name,
  lat: h.lat,
  lng: h.lon,
  density: h.density,
  speed: h.currentSpeed,
  freeFlow: h.freeFlowSpeed,
  confidence: h.confidence,
}));

const severityFor = (density: number, stale?: boolean): MapMarker["severity"] => {
  if (stale) return "slate";
  if (density > 50) return "rose";
  if (density >= 25) return "amber";
  return "emerald";
};

const densityLabel = (density: number, isEn: boolean) => {
  if (density >= 70) return isEn ? "Heavy" : "Yoğun";
  if (density >= 50) return isEn ? "Moderate" : "Orta";
  if (density >= 30) return isEn ? "Light" : "Hafif";
  return isEn ? "Clear" : "Akıcı";
};

/**
 * Arka plandaki çapraz doğrulama çıktısını teknik jargondan tamamen arındırıp
 * her yaş grubunun anlayacağı tek cümlelik günlük trafik uyarısına çevirir (TR/EN).
 */
export function formatPlainTrafficNotice(
  patch: GroundTruthTrafficPatch,
  lang: "tr" | "en" | "de" = "tr"
): string {
  const isEn = lang === "en";
  const place = (patch.location || patch.districtName || (isEn ? "Area" : "Bölgede")).trim();
  const reasonLow = `${patch.reason || ""} ${place}`.toLocaleLowerCase("tr-TR");
  if (reasonLow.includes("kaza")) {
    return isEn
      ? `Slowdown reported along ${place} due to a traffic accident.`
      : `${place} güzergahında trafik kazası nedeniyle yavaşlama bildirildi.`;
  }
  if (
    reasonLow.includes("çalışma") ||
    reasonLow.includes("asfalt") ||
    reasonLow.includes("kazı") ||
    reasonLow.includes("çukur")
  ) {
    return isEn
      ? `Congestion reported around ${place} due to roadworks.`
      : `${place} çevresinde yol çalışması nedeniyle yoğunluk bildirildi.`;
  }
  if (
    reasonLow.includes("kapalı") ||
    reasonLow.includes("kapan") ||
    reasonLow.includes("sel") ||
    reasonLow.includes("su")
  ) {
    return isEn
      ? `Water accumulation or lane closure reported along ${place}.`
      : `${place} hattında su baskını veya yol daralması bildirildi.`;
  }
  if (place.toLocaleLowerCase("tr-TR").includes("yol")) {
    return isEn
      ? `Traffic congestion reported around ${place}.`
      : `${place} çevresinde yoğunluk bildirildi.`;
  }
  if (
    !patch.districtName ||
    place.toLocaleLowerCase("tr-TR") === patch.districtName.toLocaleLowerCase("tr-TR")
  ) {
    return isEn
      ? `Traffic congestion reported toward ${place}.`
      : `${place} yönünde trafik yoğunluğu bildirildi.`;
  }
  return isEn
    ? `Traffic congestion reported toward ${place} (${patch.districtName}).`
    : `${place} (${patch.districtName}) yönünde trafik yoğunluğu bildirildi.`;
}

export const TrafficDensityMap = () => {
  const { lang, t } = useTranslation();
  const isEn = lang === "en";
  const dateLocale = isEn ? "en-US" : lang === "de" ? "de-DE" : "tr-TR";
  const [selectedZoneKey, setSelectedZoneKey] = useState<string | null>(null);
  const [selectedPatchId, setSelectedPatchId] = useState<string | null>(null);
  const { data: trafficData, isLoading } = useLiveData<any>("traffic_density", {
    refetchInterval: 10 * 60 * 1000,
  });

  const rawZones = trafficData?.hotspots ?? trafficData?.zones;
  const districtZones: DistrictZone[] =
    Array.isArray(rawZones) && rawZones.length
      ? rawZones.map((z: Record<string, unknown>) => ({
          key: String(z.key ?? z.name ?? ""),
          name: String(z.name ?? ""),
          lat: Number(z.lat ?? 0),
          lng: Number(z.lng ?? z.lon ?? 0),
          density: Math.min(100, Math.max(0, Math.round(Number(z.density ?? 0)))),
          speed: z.speed != null ? Number(z.speed) : z.currentSpeed != null ? Number(z.currentSpeed) : undefined,
          freeFlow: z.freeFlow != null ? Number(z.freeFlow) : z.freeFlowSpeed != null ? Number(z.freeFlowSpeed) : undefined,
          confidence: z.confidence != null ? Number(z.confidence) : undefined,
          stale: Boolean(z.stale),
          fetched_at: typeof z.fetched_at === "string" ? z.fetched_at : undefined,
        }))
      : fallbackZones;
  const hasTrafficPayload = Boolean(trafficData?.hotspots?.length || trafficData?.zones?.length);

  // Tazelik yalnızca hotspot fetched_at/updated_at tarihlerinden gelir:
  // 60 dakikadan eskiyse (veya zamanı yoksa) veri asla "canlı" gösterilmez.
  // Payload'ın status/stale bayraklarına güvenilmez.
  const trafficNow = Date.now();
  const trafficFreshness = getTrafficFreshness(trafficData, trafficNow);
  const isStaleTraffic = hasTrafficPayload && !trafficFreshness.live;
  const explicitPartial = trafficData?.status === "partial" || trafficData?.partial;
  const lastUpdate =
    trafficFreshness.newestFetchedAt ??
    (typeof trafficData?.fetched_at === "string" ? trafficData.fetched_at : null) ??
    (typeof trafficData?.updated_at === "string" ? trafficData.updated_at : null);
  const lastUpdateTime =
    lastUpdate && !Number.isNaN(new Date(lastUpdate).getTime())
      ? toIstanbul(lastUpdate).toLocaleString(dateLocale)
      : null;

  const trafficStatus = isStaleTraffic
    ? "stale"
    : trafficFreshness.live && !trafficData?.isReference && !explicitPartial
      ? "live"
      : explicitPartial
        ? "partial"
        : trafficData?.cache_hit || trafficData?.isCached
          ? "cached"
          : "reference";
  const trafficBadge = trafficStatus === "live"
    ? (isEn ? "LIVE" : "CANLI")
    : trafficStatus === "stale"
      ? (isEn ? "NOT UP TO DATE" : "GÜNCEL DEĞİL")
      : trafficStatus === "cached"
        ? (isEn ? "CACHED" : "ÖNBELLEK")
        : (isEn ? "REFERENCE" : "REFERANS");

  // Map ref for programmatic flyTo when a warning patch is focused.
  const mapRef = useRef<MapLibreMapRef | null>(null);

  // Measure the map container so overlay warning markers project correctly.
  // Falls back to a nominal Muğla-sized box when the container has no layout
  // (e.g. jsdom / SSR), which keeps markers spread and clickable.
  const wrapRef = useRef<HTMLDivElement>(null);
  const [mapSize, setMapSize] = useState({ w: 420, h: 300 });
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const update = () => {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) setMapSize({ w: Math.round(r.width), h: Math.round(r.height) });
    };
    update();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(update) : null;
    if (ro) ro.observe(el);
    window.addEventListener("resize", update);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", update);
    };
  }, []);

  const hub = useOptionalUnifiedIntelligence();
  const groundTruthPatches = hub?.groundTruthPatches ?? [];
  const selectedPatch = groundTruthPatches.find((p) => p.id === selectedPatchId) ?? null;
  const selectedZone = districtZones.find((z) => z.key === selectedZoneKey) ?? null;

  // Live severity-scaled district pins (replaces the static GeoJSON densities
  // that CityMap used to draw, so the map reflects the same data as the stats).
  const districtMarkers: MapMarker[] = districtZones.map((z) => ({
    id: `zone-${z.key}`,
    lat: z.lat,
    lon: z.lng,
    label: `${z.name} ${z.density}%`,
    severity: severityFor(z.density, !isHotspotFresh(z, trafficNow)),
  }));

  const avgDensity = Math.round(
    districtZones.reduce((a, z) => a + z.density, 0) / districtZones.length
  );
  const worstZone = districtZones.reduce(
    (a, z) => (z.density > a.density ? z : a),
    districtZones[0]
  );

  const handleDistrictMarker = useCallback((id: string) => {
    setSelectedZoneKey(id.startsWith("zone-") ? id.slice(5) : id);
  }, []);

  return (
    <DashboardPanel
      title="Trafik Yoğunluk Haritası"
      icon={<Map size={14} />}
      badge={trafficBadge}
      badgeVariant={trafficStatus === "live" ? "live" : trafficStatus === "partial" ? "warning" : "info"}
    >
      {isLoading && <Loader2 size={10} className="animate-spin text-muted-foreground mb-1" />}
      <div className="grid grid-cols-3 gap-2 mb-3">
        <StatCard
          label="Ort. Yoğunluk"
          value={`${avgDensity}`}
          unit="%"
          variant="primary"
          info={
            trafficStatus === "stale"
              ? (isEn ? "Traffic data is not up to date; last known values are shown" : "Trafik verisi güncel değil; son bilinen değerler gösteriliyor")
              : isEn ? "Live average traffic density across 13 districts" : "13 ilçenin anlık ortalama trafik yoğunluğu"
          }
        />
        <StatCard
          label="En Yoğun Bölge"
          value={worstZone?.name ?? "—"}
          unit={worstZone ? `%${worstZone.density}` : ""}
          info={isEn ? "District with highest congestion right now" : "Şu an en yoğun trafik görülen ilçe"}
        />
        <StatCard
          label="Yoğun Nokta"
          value={String(districtZones.filter((z) => z.density >= 70).length)}
          variant="destructive"
          info={isEn ? "Number of areas with 70%+ traffic density" : "Yoğunluğu %70 üzerindeki bölge sayısı"}
        />
      </div>

      <div ref={wrapRef} className="relative w-full">
        <MapErrorBoundary>
          <MapLibreMap
            ref={mapRef}
            className="h-[300px] w-full"
            height="300px"
            width="100%"
            initialCenter={[28.3636, 37.2153]}
            initialZoom={10}
            districts={MUGLA_DISTRICTS_GEOJSON.features}
            selectedDistrictId={selectedZoneKey ?? null}
            markers={districtMarkers}
            onMarkerClick={handleDistrictMarker}
            layerToggles={[
              { id: "trafik", label: isEn ? "Traffic" : "Trafik" },
            ]}
            activeLayers={selectedZoneKey ? new Set(["trafik"]) : new Set<string>()}
            onLayerToggle={(id) => {
              if (id === "trafik") setSelectedZoneKey(null);
            }}
          />
        </MapErrorBoundary>

        {/* Floating detail card: selected district pin (live metric, freshness, source). */}
        {selectedZone && (
          <div
            className="absolute top-2 left-2 z-30 w-56 bg-card/95 backdrop-blur border border-border rounded-md px-3 py-2 shadow-lg pointer-events-auto"
            data-testid="traffic-district-detail"
          >
            <div className="flex items-center justify-between mb-1">
              <span className="text-xs font-mono font-bold text-foreground">{selectedZone.name}</span>
              <button
                type="button"
                onClick={() => setSelectedZoneKey(null)}
                className="text-muted-foreground hover:text-foreground p-0.5 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                aria-label={isEn ? "Close details" : "Ayarları kapat"}
              >
                <X size={12} aria-hidden="true" />
              </button>
            </div>
            <div className="text-[10px] font-mono text-muted-foreground">
              {isEn ? "Congestion" : "Yoğunluk"}:{" "}
              <span className="font-bold" style={{ color: selectedZone.density > 50 ? "var(--destructive)" : selectedZone.density >= 25 ? "var(--warning)" : "var(--success)" }}>
                {selectedZone.density}% ({densityLabel(selectedZone.density, isEn)})
              </span>
            </div>
            {selectedZone.speed != null && (
              <div className="text-[10px] font-mono text-muted-foreground">
                {isEn ? "Live Speed" : "Anlık Hız"}:{" "}
                <span className="font-bold">{selectedZone.speed} {isEn ? "km/h" : "km/s"}</span>
                {selectedZone.freeFlow != null && (
                  <span className="text-muted-foreground"> / {selectedZone.freeFlow}</span>
                )}
              </div>
            )}
            <div className="mt-1 text-[9px] font-mono text-muted-foreground">
              {!isHotspotFresh(selectedZone, trafficNow)
                ? `${t("güncel değil")} · ${t("son güncelleme")}: ${
                    selectedZone.fetched_at && !Number.isNaN(new Date(selectedZone.fetched_at).getTime())
                      ? toIstanbul(selectedZone.fetched_at).toLocaleTimeString(dateLocale)
                      : "—"
                  }`
                : isEn ? "● Live" : "● Canlı"}
              {selectedZone.confidence != null && <> · {isEn ? "Conf." : "Güven."} {selectedZone.confidence}%</>}
            </div>
          </div>
        )}

        {/* Clickable warning-patch markers (plain overlay DOM buttons so they
            remain interactive even when WebGL is unavailable). */}
        {groundTruthPatches.map((patch) => {
          const p = projectLatLng(patch.lat, patch.lng, mapSize.w, mapSize.h);
          const x = Math.min(Math.max(p.x, 12), mapSize.w - 12);
          const y = Math.min(Math.max(p.y, 12), mapSize.h - 12);
          const isSelected = selectedPatchId === patch.id;
          return (
            <button
              key={patch.id}
              type="button"
              role="button"
              tabIndex={0}
              aria-label={formatPlainTrafficNotice(patch, lang)}
              data-testid={`traffic-warning-marker-${patch.id}`}
              onClick={() => setSelectedPatchId((prev) => (prev === patch.id ? null : patch.id))}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  setSelectedPatchId((prev) => (prev === patch.id ? null : patch.id));
                }
              }}
              className={cn(
                "absolute rounded-full border border-background/60 shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary z-20",
                isSelected
                  ? "bg-warning text-background border-warning w-6 h-6 text-[8px] font-bold"
                  : "bg-background/80 text-warning border-warning/60 w-5 h-5 text-[7px] font-bold"
              )}
              style={{ left: `${x}px`, top: `${y}px`, transform: "translate(-50%, -50%)" }}
            >
              !
            </button>
          );
        })}

        {selectedPatch && (
          <div
            data-testid="traffic-plain-notice"
            className="absolute bottom-2 left-2 right-2 bg-card/95 border border-warning/50 rounded-md px-3 py-2 shadow-lg flex items-center justify-between gap-2 pointer-events-auto"
          >
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle size={14} className="text-warning shrink-0" aria-hidden="true" />
              <p className="text-xs font-sans text-foreground leading-snug">
                {formatPlainTrafficNotice(selectedPatch, lang)}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setSelectedPatchId(null)}
              className="text-muted-foreground hover:text-foreground shrink-0 p-0.5 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              aria-label={isEn ? "Dismiss notice" : "Uyarıyı kapat"}
            >
              <X size={13} aria-hidden="true" />
            </button>
          </div>
        )}
      </div>

      <div className="flex items-center justify-center gap-3 mt-2.5 flex-wrap">
        <div className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-destructive" />
          <span className="text-[9px] font-mono text-muted-foreground">
            {isEn ? "Heavy (70%+)" : "Yoğun (%70+)"}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-warning" />
          <span className="text-[9px] font-mono text-muted-foreground">
            {isEn ? "Moderate (50-70%)" : "Orta (%50-70)"}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-accent" />
          <span className="text-[9px] font-mono text-muted-foreground">
            {isEn ? "Light (30-50%)" : "Hafif (%30-50)"}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-success" />
          <span className="text-[9px] font-mono text-muted-foreground">
            {isEn ? "Clear (<30%)" : "Akıcı (<%30)"}
          </span>
        </div>
      </div>

      <div className="tech-meta-only text-[9px] font-mono text-muted-foreground mt-2 text-center">
        {trafficStatus === "stale" ? (
          <>
            {t("güncel değil")} · {t("son güncelleme")}: {lastUpdateTime ?? "—"}
          </>
        ) : (
          <>
            {isEn ? "Source" : "Kaynak"}:{" "}
            {String(trafficData?.source ?? "").replace(/\s*\([^)]*tazeleme[^)]*\)/gi, "").trim() ||
              (trafficStatus === "reference" ? (isEn ? "District reference data" : "İlçe referans verisi") : "TomTom Traffic Flow")}
            {lastUpdateTime ? ` · ${isEn ? "Fetched" : "Alındı"}: ${lastUpdateTime}` : ""}
          </>
        )}
      </div>
    </DashboardPanel>
  );
};
