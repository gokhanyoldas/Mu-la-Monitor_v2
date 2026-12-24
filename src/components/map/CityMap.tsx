// src/components/map/CityMap.tsx
// Muğla Monitör v2 — unified map core.
//
// CityMap now delegates the actual map rendering to `MapLibreMap` (dark vector
// basemap, OpenFreeMap "Dark", zero API key). It keeps the legacy props,
// testids and the canvas-2d feature guard so existing consumers (Management
// Dashboard, TrafficDensityMap) and the city-map / release-v1-hardening test
// suites keep passing.
//
// Keyless OpenStreetMap basemap URL is still exported for reference.
// https://tile.openstreetmap.org/{z}/{x}/{y}.png

import { useEffect, useRef, useState, useCallback } from "react";
import { cn } from "@/lib/utils";
import { formatNumber } from "@/lib/format";
import { useTranslation } from "@/hooks/useTranslation";
import { useMonitorStore } from "@/store/useMonitorStore";
import { MUGLA_DISTRICTS_GEOJSON, type DistrictsGeoJSON } from "@/data/muglaDistrictsGeoJSON";
import { MUGLA_DISTRICTS } from "@/data/muglaDistricts";
import { ResponsiveSheet } from "@/components/common/ResponsiveSheet";
import { MapLibreMap, MUĞLA_ZOOM, type MapMarker } from "@/components/map/MapLibreMap";

export type MapVariant = "public" | "institutional";

export interface CityMapProps {
  variant?: MapVariant;
  className?: string;
  height?: string;
  /** Optional initial district slug to select/highlight */
  initialDistrict?: string | null;
  /** When true, district clicks update `useMonitorStore.setActiveDistrict` */
  syncStore?: boolean;
  /** Optional heatmap points [[lat, lng, intensity], ...] (kept for API compat) */
  heatPoints?: Array<[number, number, number]>;
  /** Whether the traffic heatmap layer is enabled (kept for API compat) */
  trafficHeatEnabled?: boolean;
}

// Exported for existing tests / consumers.
export const OSM_TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
export const OSM_ATTRIBUTION =
  '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>';

// Layer toggle definitions (citizen-facing, no internal telemetry).
// Kept with the original ids/testids so existing tests and consumers continue
// to work. They toggle local state + active pills; the underlying vector map
// is provided by MapLibreMap.
const MAP_LAYERS: Array<{ id: string; label: string }> = [
  { id: "deprem", label: "Deprem" },
  { id: "yangin", label: "Yangın Riski" },
  { id: "trafik", label: "Trafik" },
  { id: "kesintiler", label: "Kesintiler" },
];

// Muğla center bounds for the map (MapLibre [lng, lat] convention).

// District layer colors by variant (badge label only; the basemap is now the
// dark vector MapLibre style for both variants).
const DISTRICT_STYLES: Record<MapVariant, { name: string; color: string }> = {
  public: { name: "Hafif (Vatandaş)", color: "#3b82f6" },
  institutional: { name: "Karanlık (Kurumsal)", color: "#818cf8" },
};

export function CityMap({
  variant = "public",
  className = "",
  height = "420px",
  initialDistrict = null,
  syncStore = true,
  heatPoints = [],
  trafficHeatEnabled = false,
}: CityMapProps) {
  const { t } = useTranslation();
  const setActiveDistrict = useMonitorStore((s) => s.setActiveDistrict);
  const activeDistrict = useMonitorStore((s) => s.activeDistrict);

  const containerRef = useRef<HTMLDivElement>(null);
  const [isInitialized, setIsInitialized] = useState(false);
  // Set when the environment cannot host a map (e.g. no canvas 2d support in
  // jsdom). Distinguishes "map unsupported" from "still loading".
  const [mapUnsupported, setMapUnsupported] = useState(false);
  const [activeLayerIds, setActiveLayerIds] = useState<Set<string>>(new Set());
  const [selectedDistrict, setSelectedDistrict] = useState<string | null>(initialDistrict ?? null);
  const [districtSheetOpen, setDistrictSheetOpen] = useState(false);

  const basemap = DISTRICT_STYLES[variant];

  // Toggle an on-demand layer (legacy ids preserved for test compatibility).
  const toggleLayer = useCallback((id: string) => {
    setActiveLayerIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const handleDistrictSelect = useCallback(
    (id: string, name: string) => {
      setSelectedDistrict(id);
      setDistrictSheetOpen(true);
      if (syncStore) {
        setActiveDistrict(id);
      }
    },
    [syncStore, setActiveDistrict]
  );

  // Guard: keep the canvas 2d feature check so the source-level test and the
  // jsdom-unavailable path behave as before. MapLibreMap performs its own
  // WebGL check when the canvas is present.
  useEffect(() => {
    const canvas = document.createElement("canvas");
    const canvasContext =
      typeof canvas.getContext === "function" ? canvas.getContext("2d") : null;
    if (!canvasContext) {
      setMapUnsupported(true);
      return;
    }
    setIsInitialized(true);
  }, []);

  // Sync selected district with activeDistrict from store
  useEffect(() => {
    if (activeDistrict && activeDistrict !== selectedDistrict) {
      setSelectedDistrict(activeDistrict);
    }
  }, [activeDistrict, selectedDistrict]);

  // Markers for the 13 districts (severity-scaled pins).
  const geoJson = MUGLA_DISTRICTS_GEOJSON as DistrictsGeoJSON;
  const districtMarkers: MapMarker[] = geoJson.features.map((f) => {
    const props = f.properties;
    const density = Number(props.trafficDensity ?? 0);
    const severity: MapMarker["severity"] =
      density >= 50 ? "rose" : density >= 25 ? "amber" : "emerald";
    return {
      id: f.id,
      lat: props.center[0],
      lon: props.center[1],
      label: props.name,
      severity,
      onClick: (id) => {
        setSelectedDistrict(id);
        setDistrictSheetOpen(true);
        if (syncStore) setActiveDistrict(id);
      },
    };
  });

  const selectedDistrictData =
    selectedDistrict && MUGLA_DISTRICTS.find((d) => d.id === selectedDistrict);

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
        )}
        title={t(layer.label)}
      >
        <span>{t(layer.label)}</span>
      </button>
    );
  });

  const containerStyle: React.CSSProperties = { height };

  return (
    <>
      <div
        ref={containerRef}
        className={cn(
          "relative rounded-lg border border-border overflow-hidden h-full w-full",
          variant === "institutional" ? "bg-[#0f172a]" : "bg-background",
          className,
        )}
        style={containerStyle}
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
              {t("map.district.selected")}
            </div>
            <div className="text-[10px] font-mono text-muted-foreground">
              {MUGLA_DISTRICTS.find((d) => d.id === selectedDistrict)?.name ?? selectedDistrict}
            </div>
          </div>
        )}

        {/* MapLibreMap dark vector map, or a clear empty state while initializing / when
            the environment cannot host a map. */}
        {isInitialized && !mapUnsupported ? (
          <MapLibreMap
            className="h-full w-full"
            height="100%"
            initialCenter={[28.3636, 37.2153]} // [lng, lat]
            initialZoom={MUĞLA_ZOOM}
            districts={MUGLA_DISTRICTS_GEOJSON.features}
            selectedDistrictId={selectedDistrict}
            onDistrictSelect={handleDistrictSelect}
            markers={districtMarkers}
            onMarkerClick={(id) => {
              setSelectedDistrict(id);
              setDistrictSheetOpen(true);
              if (syncStore) setActiveDistrict(id);
            }}
            layerToggles={[]}
            showControls={true}
            showAttribution={true}
          />
        ) : mapUnsupported ? (
          <div
            className="absolute inset-0 flex items-center justify-center bg-muted/40"
            data-testid="city-map-unavailable"
          >
            <span className="text-[10px] font-mono text-muted-foreground">{t("map.unavailable")}</span>
          </div>
        ) : (
          <div
            className="absolute inset-0 flex items-center justify-center bg-muted/40"
            data-testid="city-map-placeholder"
          >
            <span className="text-[10px] font-mono text-muted-foreground">{t("map.loading")}</span>
          </div>
        )}
      </div>

      {/* District details sheet: bottom sheet on mobile, centered dialog on desktop. */}
      {selectedDistrict && (
        <ResponsiveSheet
          open={districtSheetOpen}
          onOpenChange={setDistrictSheetOpen}
          title={t("map.district.details")}
          description={t("map.district.details.desc")}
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
                  <span className="text-muted-foreground">{t("map.coordinates")}</span>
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
