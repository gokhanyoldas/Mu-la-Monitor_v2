import { useEffect, useRef, useState, useCallback } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { cn } from "@/lib/utils";
import { formatNumber } from "@/lib/format";
import { useTranslation } from "@/hooks/useTranslation";
import { useMonitorStore } from "@/store/useMonitorStore";
import { MUGLA_DISTRICTS_GEOJSON, type DistrictsGeoJSON } from "@/data/muglaDistrictsGeoJSON";
import { MUGLA_DISTRICTS } from "@/data/muglaDistricts";
import { ResponsiveSheet } from "@/components/common/ResponsiveSheet";

export type MapVariant = "public" | "institutional";

export interface CityMapProps {
  variant?: MapVariant;
  className?: string;
  height?: string;
  /** Optional initial district slug to select/highlight */
  initialDistrict?: string | null;
  /** When true, district clicks update `useMonitorStore.setActiveDistrict` */
  syncStore?: boolean;
  /** Optional heatmap points [[lat, lng, intensity], ...] */
  heatPoints?: Array<[number, number, number]>;
  /** Whether the traffic heatmap layer is enabled */
  trafficHeatEnabled?: boolean;
}

// Keyless OpenStreetMap basemap — no API key, $0/month.
// https://tile.openstreetmap.org/{z}/{x}/{y}.png
export const OSM_TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
export const OSM_ATTRIBUTION =
  '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>';

// Free, no-API-key basemap tile layers. Both variants use OSM tiles; the
// institutional (dark) theme is produced by a CSS filter on the tile pane,
// never by Carto DarkMatter (which requires an API key today).
const BASEMAPS: Record<MapVariant, { url: string; attribution: string; name: string }> = {
  public: {
    url: OSM_TILE_URL,
    attribution: OSM_ATTRIBUTION,
    name: "Hafif (Vatandaş)",
  },
  institutional: {
    url: OSM_TILE_URL,
    attribution: OSM_ATTRIBUTION,
    name: "Karanlık (Kurumsal)",
  },
};

// Muğla center bounds for the map
const MUĞLA_CENTER: [number, number] = [37.2153, 28.3636];
const MUĞLA_ZOOM = 8;
const MUĞLA_BOUNDS: L.LatLngBoundsExpression = [
  [36.5, 27.2],
  [37.55, 29.5],
];

// District layer colors by variant
const DISTRICT_STYLES: Record<MapVariant, L.PathOptions> = {
  public: {
    color: "#3b82f6",
    weight: 1.5,
    opacity: 0.6,
    fillOpacity: 0.12,
    dashArray: "5, 5",
  },
  institutional: {
    color: "#818cf8",
    weight: 2,
    opacity: 0.8,
    fillOpacity: 0.08,
    dashArray: "6, 6",
  },
};

// Layer toggle definitions (citizen-facing, no internal telemetry)
const MAP_LAYERS: Array<{ id: string; label: string; icon: React.ReactNode; variant?: MapVariant }> = [
  {
    id: "deprem",
    label: "Deprem",
    icon: null as unknown as React.ReactNode,
    variant: "public",
  },
  {
    id: "yangin",
    label: "Yangın Riski",
    icon: null as unknown as React.ReactNode,
    variant: "public",
  },
  {
    id: "trafik",
    label: "Trafik",
    icon: null as unknown as React.ReactNode,
    variant: "public",
  },
  {
    id: "kesintiler",
    label: "Kesintiler",
    icon: null as unknown as React.ReactNode,
    variant: "public",
  },
];

/**
 * Unified Leaflet `CityMap` core with dual theme support.
 *
 * - `variant="public"`: light OSM basemap for citizen view.
 * - `variant="institutional"`: dark-filtered OSM basemap for /yonetim.
 *
 * Free-tier only: keyless OpenStreetMap tiles (`tile.openstreetmap.org`), no
 * paid map providers, no new external API keys, no new npm packages (uses
 * existing `leaflet` / `react-leaflet` setup).
 *
 * Renders Muğla's 13 districts as GeoJSON polygons, syncs district selection
 * with `useMonitorStore`, and provides on-demand layer toggles (Deprem, Yangın
 * Riski, Trafik, Kesintiler) that activate overlays only when toggled on.
 */
export function CityMap({
  variant = "public",
  className = "",
  height = "420px",
  initialDistrict = null,
  syncStore = true,
  heatPoints = [],
  trafficHeatEnabled = false,
}: CityMapProps) {
  const { lang, t } = useTranslation();
  const setActiveDistrict = useMonitorStore((s) => s.setActiveDistrict);
  const activeDistrict = useMonitorStore((s) => s.activeDistrict);

  const mapRef = useRef<L.Map | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const districtLayerRef = useRef<L.LayerGroup | null>(null);
  const markersRef = useRef<L.LayerGroup | null>(null);
  const heatLayerRef = useRef<L.Layer | null>(null);
  const [isInitialized, setIsInitialized] = useState(false);
  // Set when the environment cannot host a Leaflet map (e.g. no canvas 2d
  // support in jsdom). Distinguishes "map unsupported" from "still loading".
  const [mapUnsupported, setMapUnsupported] = useState(false);
  const [activeLayerIds, setActiveLayerIds] = useState<Set<string>>(new Set());
  const [selectedDistrict, setSelectedDistrict] = useState<string | null>(initialDistrict ?? null);
  const [districtSheetOpen, setDistrictSheetOpen] = useState(false);

  const basemap = BASEMAPS[variant];
  const districtStyle = DISTRICT_STYLES[variant];

  // Toggle an on-demand layer
  const toggleLayer = useCallback((id: string) => {
    setActiveLayerIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const handleDistrictClick = useCallback(
    (slug: string, name: string) => {
      setSelectedDistrict(slug);
      setDistrictSheetOpen(true);
      if (syncStore) {
        setActiveDistrict(slug);
      }
    },
    [syncStore, setActiveDistrict]
  );

  // Initialize the Leaflet map once the container is mounted
  useEffect(() => {
    const container = containerRef.current;
    if (!container || mapRef.current) return;

    // Guard: Leaflet needs a canvas 2d context. In environments without
    // canvas support (e.g. jsdom without the canvas npm package) show a
    // clear "map unavailable" state instead of crashing.
    const canvas = document.createElement("canvas");
    const canvasContext =
      typeof canvas.getContext === "function" ? canvas.getContext("2d") : null;
    if (!canvasContext) {
      setMapUnsupported(true);
      return;
    }

    try {
      const map = L.map(container, {
        center: MUĞLA_CENTER,
        zoom: MUĞLA_ZOOM,
        zoomControl: true,
        attributionControl: true,
        preferCanvas: true,
      });

      L.tileLayer(basemap.url, {
        attribution: basemap.attribution,
        maxZoom: 19,
        detectRetina: false,
      }).addTo(map);

      // Institutional (dark) theme: clean CSS dark filter on the Leaflet tile
      // pane instead of Carto DarkMatter — zero API key ever needed.
      if (variant === "institutional") {
        const tilePane = map.getPane("tilePane");
        if (tilePane) {
          tilePane.style.filter = "invert(100%) hue-rotate(180deg) brightness(95%) contrast(90%)";
        }
      }

      map.fitBounds(MUĞLA_BOUNDS);

      mapRef.current = map;
      setIsInitialized(true);

      return () => {
        try {
          map.remove();
        } catch {
          // ignore teardown errors
        }
        mapRef.current = null;
        setIsInitialized(false);
      };
    } catch {
      // Leaflet may fail in environments without a real DOM (e.g. jsdom without
      // proper CSS layout). Render gracefully without a map instance.
      setIsInitialized(false);
      setMapUnsupported(true);
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Draw district polygons when map + GeoJSON are ready
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isInitialized) return;

    // Remove previous district layer
    if (districtLayerRef.current) {
      map.removeLayer(districtLayerRef.current);
      districtLayerRef.current = null;
    }

    const layerGroup = L.layerGroup().addTo(map);

    const geoJson = MUGLA_DISTRICTS_GEOJSON as DistrictsGeoJSON;
    for (const feature of geoJson.features) {
      // Skip malformed features instead of crashing the whole layer.
      if (!feature?.geometry?.coordinates?.[0]?.length) continue;
      const rawRing = feature.geometry.coordinates[0] as number[][];
      if (!Array.isArray(rawRing) || rawRing.length === 0) continue;
      const coords: [number, number][][] = [rawRing.map((c: [number, number]) => [c[1], c[0]])];

      const polygon = L.polygon(coords, {
        ...districtStyle,
        fill: true,
      }).addTo(layerGroup);

      const districtName = feature.properties.name;
      const isActive = activeDistrict === feature.id || selectedDistrict === feature.id;
      const popupContent = `
        <div class="text-[10px] font-mono leading-snug">
          <div class="font-bold text-foreground">${districtName}</div>
          <div class="text-muted-foreground/80 mt-0.5">${t("İlçe seç")}</div>
        </div>
      `;
      polygon.bindPopup(popupContent);

      polygon.on("click", () => {
        handleDistrictClick(feature.id, districtName);
        map.closePopup();
      });

      if (isActive) {
        polygon.setStyle({ fillOpacity: 0.28, weight: 3 });
        try {
          map.fitBounds(polygon.getBounds(), { padding: [40, 40] });
        } catch {
          // ignore fitBounds errors
        }
      }
    }

    districtLayerRef.current = layerGroup;
  }, [isInitialized, variant, districtStyle, activeDistrict, selectedDistrict, handleDistrictClick, t]);

  // Draw district markers (clickable pins)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isInitialized) return;

    if (markersRef.current) {
      map.removeLayer(markersRef.current);
      markersRef.current = null;
    }

    const markerGroup = L.layerGroup().addTo(map);

    for (const district of MUGLA_DISTRICTS) {
      const marker = L.circleMarker(
        [district.lat, district.lon] as [number, number],
        {
          radius: 6,
          color: variant === "institutional" ? "#818cf8" : "#3b82f6",
          fillColor: variant === "institutional" ? "#c7d2fe" : "#dbeafe",
          fillOpacity: 0.9,
          weight: 2,
        }
      ).addTo(markerGroup);

      marker.bindPopup(
        `<div class="text-[10px] font-mono leading-snug"><div class="font-bold text-foreground">${district.name}</div></div>`,
        { className: "custom-popup" }
      );

      marker.on("click", () => {
        handleDistrictClick(district.id, district.name);
        map.closePopup();
      });
    }

    markersRef.current = markerGroup;
  }, [isInitialized, variant, handleDistrictClick]);

  // Heatmap / traffic overlay (on-demand, simple circle markers for demo data)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isInitialized || !trafficHeatEnabled) {
      if (heatLayerRef.current) {
        try {
          map?.removeLayer(heatLayerRef.current);
        } catch {
          // ignore
        }
        heatLayerRef.current = null;
      }
      return;
    }

    if (heatLayerRef.current) {
      try {
        map.removeLayer(heatLayerRef.current);
      } catch {
        // ignore
      }
      heatLayerRef.current = null;
    }

    const layerGroup = L.layerGroup().addTo(map);

    for (const [lat, lng, intensity] of heatPoints) {
      // Skip invalid coordinates so a bad data point cannot crash the loop.
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(intensity)) continue;
      const color =
        intensity >= 0.8 ? "#ef4444" : intensity >= 0.55 ? "#f59e0b" : intensity >= 0.35 ? "#fbbf24" : "#22c55e";
      L.circleMarker([lat, lng], {
        radius: 5 + intensity * 8,
        color,
        fillColor: color,
        fillOpacity: 0.6,
        weight: 2,
      }).addTo(layerGroup);
    }

    heatLayerRef.current = layerGroup;
  }, [isInitialized, trafficHeatEnabled, heatPoints, variant]);

  // Sync selected district with activeDistrict from store
  useEffect(() => {
    if (activeDistrict && activeDistrict !== selectedDistrict) {
      setSelectedDistrict(activeDistrict);
    }
  }, [activeDistrict, selectedDistrict]);

  const layerButtons = MAP_LAYERS.map((layer) => {
    const isActive = activeLayerIds.has(layer.id);
    return (
      <button
        key={layer.id}
        type="button"
        onClick={() => toggleLayer(layer.id)}
        aria-pressed={isActive}
        data-testid={`map-layer-toggle-${layer.id}`}
        className={cn(
          "inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-[9px] font-mono transition-colors shadow-sm backdrop-blur focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
          isActive
            ? "border-primary/60 bg-primary/20 text-primary hover:bg-primary/30"
            : "border-border/70 bg-background/80 text-muted-foreground hover:text-foreground hover:bg-background",
          layer.variant && layer.variant !== variant && "opacity-50 pointer-events-none"
        )}
        title={t(layer.label)}
      >
        {layer.icon}
        <span>{t(layer.label)}</span>
      </button>
    );
  });

  // Selected district data for the details sheet (computed outside JSX)
  const selectedDistrictData =
    selectedDistrict && MUGLA_DISTRICTS.find((d) => d.id === selectedDistrict);

  return (
    <>
      <div
        ref={containerRef}
      className={cn(
        "relative rounded-lg border border-border overflow-hidden h-full w-full",
        variant === "institutional" ? "bg-[#0f172a]" : "bg-background",
        className
      )}
      style={{ height }}
      data-testid="city-map-container"
    >
      <div className="absolute top-2 left-2 z-10 flex flex-col gap-1 pointer-events-none">
        <span
          className={cn(
            "text-[9px] font-mono font-semibold px-1.5 py-0.5 rounded border uppercase tracking-tighter",
            variant === "institutional"
              ? "bg-slate-900/80 border-slate-500/40 text-slate-300"
              : "bg-background border-border/50 text-muted-foreground"
          )}
          data-testid="city-map-variant-badge"
        >
          {basemap.name}
        </span>
      </div>

      {/* Layer toggle bar (bottom-left, on top of map/placeholder) */}
      <div className="absolute bottom-2 left-2 z-20 flex items-center gap-1.5 bg-background/80 backdrop-blur-sm p-1 rounded-lg border border-border/60 shadow-lg pointer-events-auto">
        {layerButtons}
      </div>

      {/* Active layer pills (top-right) */}
      {activeLayerIds.size > 0 && (
        <div className="absolute top-2 right-2 z-20 flex flex-wrap gap-1 pointer-events-none">
          {Array.from(activeLayerIds).map((id) => {
            const layer = MAP_LAYERS.find((l) => l.id === id);
            if (!layer) return null;
            return (
              <span
                key={id}
                className="text-[9px] font-mono font-bold px-1.5 py-0.5 rounded border bg-primary/10 text-primary border-primary/30"
                data-testid={`map-layer-active-${id}`}
              >
                {t(layer.label)}
              </span>
            );
          })}
        </div>
      )}

      {selectedDistrict && (
        <div className="absolute bottom-2 right-2 z-20 bg-background/90 backdrop-blur p-2 rounded-lg border border-border/60 shadow-lg pointer-events-none">
          <div className="text-[9px] font-mono font-semibold text-foreground mb-0.5">
            {t("Seçili İlçe")}
          </div>
          <div className="text-[10px] font-mono text-muted-foreground">
            {MUGLA_DISTRICTS.find((d) => d.id === selectedDistrict)?.name ?? selectedDistrict}
          </div>
        </div>
      )}

      {/* Leaflet map, or a clear empty state while initializing / when the
          environment cannot host a map. */}
      {isInitialized ? null : mapUnsupported ? (
        <div
          className="absolute inset-0 flex items-center justify-center bg-muted/40"
          data-testid="city-map-unavailable"
        >
          <span className="text-[10px] font-mono text-muted-foreground">{t("Harita bulunamadı")}</span>
        </div>
      ) : (
        <div
          className="absolute inset-0 flex items-center justify-center bg-muted/40"
          data-testid="city-map-placeholder"
        >
          <span className="text-[10px] font-mono text-muted-foreground">{t("Harita yükleniyor...")}</span>
        </div>
      )}
    </div>

    {/* District details sheet: bottom sheet on mobile, centered dialog on desktop.
       Always renders an accessible Title + Description. Opened on district tap,
       closed via the built-in Escape / close button. Desktop pill behavior is preserved. */}
    {selectedDistrict && (
      <ResponsiveSheet
        open={districtSheetOpen}
        onOpenChange={setDistrictSheetOpen}
        title={t("İlçe Detayları")}
        description={t("Haritada seçili ilçe bilgileri")}
        mobileSide="bottom"
      >
        <div className="space-y-3 text-[11px] font-mono">
          {selectedDistrictData ? (
            <>
              <div className="text-foreground">
                {selectedDistrictData.name} ·
                {formatNumber(selectedDistrictData.population, "tr") ?? "—"}
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">{t("Koordinat")}</span>
                <span className="text-muted-foreground">
                  {selectedDistrictData.lat.toFixed(4)}, {selectedDistrictData.lon.toFixed(4)}
                </span>
              </div>
            </>
          ) : null}
        </div>
      </ResponsiveSheet>
    )}
  </>
  );
}

export default CityMap;
