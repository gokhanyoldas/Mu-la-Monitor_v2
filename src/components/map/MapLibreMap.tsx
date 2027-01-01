// src/components/map/MapLibreMap.tsx
// Muğla Monitör v2 — dark vector map core powered by MapLibre GL JS.
//
// Basemap: OpenFreeMap "Dark" style — crisp vector roads/labels at every zoom
// level, zero mandatory API key, no registration.
//   https://tiles.openfreemap.org/styles/dark
// Attribution (added automatically by MapLibre): OpenFreeMap © OpenMapTiles,
// data from OpenStreetMap.
//
// Design goals (Jakdojade-grade polish):
//   • Dark vector basemap that never clashes with the dark UI.
//   • Subtle, zoom-aware district outlines (1 px, 0.15–0.25 opacity) that only
//     highlight brightly on hover/select.
//   • Cohesive floating dark-glass controls (bg-zinc-900/85 backdrop-blur,
//     border border-white/10) replacing bright Leaflet +/- buttons.
//   • "Locate Me" + "Reset to Muğla" tucked bottom-right.
//   • WebGL error boundary: a tile/WebGL failure never blocks the search bar,
//     route sheet, filters or rest of the page.
//
// This component is intentionally dependency-lean: it uses maplibre-gl directly
// (imperative DOM management) rather than a React map binding, so the rest of
// the app stays free of heavy React-map abstractions.
//
// Exposed ref (forwardRef): { flyTo, fitBounds, getMap } — parents can drive the
// map imperatively (district/route/pin selection, smooth zoom transitions).

import { forwardRef, useEffect, useRef, useState, useCallback } from "react";
import maplibregl, {
  type Map as MaplibreMap,
  type LngLatBoundsLike,
  type Marker,
  type FlyToOptions,
  type FitBoundsOptions,
  type AddLayerObject,
  type GeoJSONSource,
} from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { ZoomIn, ZoomOut, Target, RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";
import { useTranslation } from "@/hooks/useTranslation";
import { type DistrictFeature } from "@/data/muglaDistrictsGeoJSON";

// ─────────────────────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────────────────────

export const MUĞLA_CENTER: [number, number] = [28.3636, 37.2153]; // [lng, lat] MapLibre convention
export const MUĞLA_ZOOM = 8;
export const MUĞLA_BOUNDS: LngLatBoundsLike = [
  [27.2, 36.5], // [lng, lat] southwest
  [29.5, 37.55], // [lng, lat] northeast
];

// OpenFreeMap Dark — keyless, no registration required.
export const DARK_STYLE_URL = "https://tiles.openfreemap.org/styles/dark";

// OpenStreetMap raster fallback (keyless) used only when WebGL is unavailable.
export const OSM_TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
export const OSM_ATTRIBUTION =
  '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>';

// Layer / source ids
const DISTRICT_SOURCE_ID = "mugla-districts-source";
const DISTRICT_BASE_LAYER_ID = "mugla-districts-base";
const DISTRICT_HOVER_LAYER_ID = "mugla-districts-hover";
const DISTRICT_SELECT_LAYER_ID = "mugla-districts-select";

const ROUTE_SOURCE_ID = "mugla-route-source";
const ROUTE_LINE_LAYER_ID = "mugla-route-line";
const ROUTE_LINE_GLOW_LAYER_ID = "mugla-route-line-glow";

const PULSE_STYLE_ID = "mugla-map-pulse";

export interface MapMarker {
  id: string;
  lat: number;
  lon: number;
  label?: string;
  severity?: "emerald" | "amber" | "rose" | "slate";
  /** route-origin | route-destination | route-transfer | undefined (plain pin) */
  kind?: "route-origin" | "route-destination" | "route-transfer";
  pinned?: boolean;
  onClick?: (id: string) => void;
}

export interface MapLayerToggle {
  id: string;
  label: string;
}

export interface MapLibreMapProps {
  className?: string;
  style?: React.CSSProperties;
  height?: string;
  width?: string;
  initialCenter?: [number, number];
  initialZoom?: number;
  minZoom?: number;
  maxZoom?: number;
  fitBoundsOnLoad?: LngLatBoundsLike;
  /** Muğla district GeoJSON (drawn as subtle zoom-aware outlines). */
  districts?: Array<DistrictFeature>;
  selectedDistrictId?: string | null;
  hoveredDistrictId?: string | null;
  onDistrictSelect?: (id: string, name: string) => void;
  onDistrictHover?: (id: string, name: string) => void;
  markers?: MapMarker[];
  onMarkerClick?: (id: string) => void;
  /** Optional selected route corridor (GeoJSON LineString feature) drawn as a bold stroke. */
  routeLine?: GeoJSON.Feature<GeoJSON.LineString> | null;
  layerToggles?: MapLayerToggle[];
  activeLayers?: Set<string>;
  onLayerToggle?: (id: string) => void;
  showControls?: boolean;
  showAttribution?: boolean;
  onLoad?: (map: MaplibreMap) => void;
  onUnavailable?: () => void;
}

export interface MapLibreMapRef {
  flyTo: (lngLat: [number, number], options?: FlyToOptions) => void;
  fitBounds: (bounds: LngLatBoundsLike, options?: FitBoundsOptions) => void;
  getMap: () => MaplibreMap | null;
}

interface MapLibreMapState {
  map: MaplibreMap | null;
  initialized: boolean;
  unavailable: boolean;
}

// Latest-callback refs so map event listeners stay stable across re-renders.
// Returns a stable callback that always invokes the latest provided handler.
function useLatestCallback<T extends (...args: any[]) => any>(cb: T | undefined): T {
  const ref = useRef(cb);
  useEffect(() => {
    ref.current = cb;
  });
  return useCallback((...args: any[]) => ref.current?.(...args), []) as T;
}

const SEVERITY_STYLE: Record<MapMarker["severity"], { bg: string; ring: string; glow: string; text: string }> = {
  emerald: { bg: "#10b981", ring: "#34d399", glow: "#10b981", text: "#ffffff" },
  amber: { bg: "#f59e0b", ring: "#fbbf24", glow: "#f59e0b", text: "#ffffff" },
  rose: { bg: "#f43f5e", ring: "#fb7185", glow: "#f43f5e", text: "#ffffff" },
  slate: { bg: "#64748b", ring: "#94a3b8", glow: "#64748b", text: "#ffffff" },
};

const ROUTE_KIND_STYLE: Record<MapMarker["kind"], { bg: string; ring: string; glow: string; text: string }> = {
  "route-origin": { bg: "#10b981", ring: "#34d399", glow: "#10b981", text: "#ffffff" },
  "route-destination": { bg: "#f43f5e", ring: "#fb7185", glow: "#f43f5e", text: "#ffffff" },
  "route-transfer": { bg: "#38bdf8", ring: "#7dd3fc", glow: "#38bdf8", text: "#ffffff" },
};

function styleFor(m: MapMarker) {
  if (m.kind) return ROUTE_KIND_STYLE[m.kind];
  return SEVERITY_STYLE[m.severity ?? "slate"];
}

// Inject pulse keyframes for origin/destination route pins once.
function ensurePulseStyle() {
  if (typeof document === "undefined" || document.getElementById(PULSE_STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = PULSE_STYLE_ID;
  style.textContent = `
    #${PULSE_STYLE_ID} {}
    .mugla-pulse-ring {
      position: absolute;
      top: 50%; left: 50%;
      border-radius: 50%;
      border: 2px solid currentColor;
      animation: muglaPulse 2.4s cubic-bezier(0.4, 0, 0.2, 1) infinite;
      pointer-events: none;
      z-index: 0;
      box-sizing: border-box;
    }
    @keyframes muglaPulse {
      0% { transform: translate(-50%, -50%) scale(0.6); opacity: 0.7; }
      70% { transform: translate(-50%, -50%) scale(1.5); opacity: 0; }
      100% { transform: translate(-50%, -50%) scale(0.6); opacity: 0.7; }
    }
  `;
  document.head.appendChild(style);
}

export const MapLibreMap = forwardRef<MapLibreMapRef, MapLibreMapProps>(
  (
    {
      className = "",
      style,
      height = "420px",
      width = "100%",
      initialCenter = MUĞLA_CENTER,
      initialZoom = MUĞLA_ZOOM,
      minZoom,
      maxZoom,
      fitBoundsOnLoad,
      districts,
      selectedDistrictId = null,
      hoveredDistrictId = null,
      onDistrictSelect,
      onDistrictHover,
      markers = [],
      onMarkerClick,
      routeLine = null,
      layerToggles = [],
      activeLayers = new Set<string>(),
      onLayerToggle,
      showControls = true,
      showAttribution = true,
      onLoad,
      onUnavailable,
    },
    ref,
  ) => {
    const { t } = useTranslation();
    ensurePulseStyle();

    const containerRef = useRef<HTMLDivElement>(null);
    const mapRef = useRef<MaplibreMap | null>(null);
    const markersRef = useRef<Map<string, Marker>>(new Map());
    const [state, setState] = useState<MapLibreMapState>({
      map: null,
      initialized: false,
      unavailable: false,
    });
    const [localHoverId, setLocalHoverId] = useState<string | null>(null);
    const [containerSize, setContainerSize] = useState<{ w: number; h: number } | null>(null);
    const [mapErrorReason, setMapErrorReason] = useState<"webgl" | "csp/network" | "style-error" | "timeout" | null>(null);
    const initTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    // Memoized WebGL probe: iOS Safari caps concurrent WebGL contexts, so we must
    // not create+discard a throwaway canvas+context on every ResizeObserver tick.
    // The result never changes at runtime, so compute it once and reuse.
    const webGLSupportedRef = useRef<boolean | null>(null);

    const clearInitTimeout = useCallback(() => {
      if (initTimeoutRef.current) {
        clearTimeout(initTimeoutRef.current);
        initTimeoutRef.current = null;
      }
    }, []);

    const onDistrictSelectCb = useLatestCallback(onDistrictSelect);
    const onDistrictHoverCb = useLatestCallback(onDistrictHover);
    const onMarkerClickCb = useLatestCallback(onMarkerClick);
    const onMapClickCb = useLatestCallback((e: any) => {
      const feature = e.features?.[0];
      const id = (feature?.properties as { id?: string })?.id;
      const name = (feature?.properties as { name?: string })?.name;
      if (id) {
        const m = mapRef.current;
        if (m) m.getCanvas().style.cursor = "pointer";
        onDistrictSelectCb(id, name ?? "");
      }
    });
    const onLayerToggleCb = useLatestCallback(onLayerToggle);
    const onLoadCb = useLatestCallback(onLoad);
    const onUnavailableCb = useLatestCallback(onUnavailable);

    const isWebGLSupported = useCallback((): boolean => {
      if (webGLSupportedRef.current !== null) {
        return webGLSupportedRef.current;
      }
      let gl: WebGLRenderingContext | null = null;
      try {
        const canvas = document.createElement("canvas");
        gl = (canvas.getContext("webgl") || canvas.getContext("experimental-webgl")) as WebGLRenderingContext | null;
        webGLSupportedRef.current = Boolean(gl);
        return webGLSupportedRef.current;
      } catch {
        webGLSupportedRef.current = false;
        return false;
      } finally {
        // Explicitly release the throwaway WebGL context so iOS Safari's limited
        // WebGL context pool is not exhausted by repeated probes (e.g. on resize
        // / hidden-tab remount ticks).
        if (gl) {
          try {
            gl.getExtension("WEBGL_lose_context")?.loseContext?.();
          } catch {
            // ignore
          }
        }
      }
    }, []);

    // Fallback timeout: if OpenFreeMap / WebGL never reaches "style.load" (e.g.
    // style URL blocked, WebGL context lost, container never sized), stop showing
    // the infinite spinner and surface a clear Turkish fallback instead.
    useEffect(() => {
      if (state.initialized || state.unavailable) {
        clearInitTimeout();
        return;
      }
      initTimeoutRef.current = setTimeout(() => {
        if (!state.initialized && !state.unavailable) {
          setMapErrorReason("timeout");
          setState({ map: null, initialized: false, unavailable: true });
          onUnavailableCb();
        }
      }, 15000);
      return clearInitTimeout;
    }, [state.initialized, state.unavailable, clearInitTimeout, onUnavailableCb]);

    // ─────────────────────────────────────────────────────────────────────────
    // Map container sizing + init (mount + hidden-tab / resize recovery)
    // ─────────────────────────────────────────────────────────────────────────
    // Mount-once effect that drives map creation through a ResizeObserver so the
    // map is only created once the container has a non-zero size (covers hidden
    // tab mounting and SSR/jsdom where the container starts at 0×0), and so
    // `map.resize()` is invoked whenever the container size changes afterwards.
    useEffect(() => {
      const el = containerRef.current;
      if (!el) return undefined;

      const measure = () => {
        const r = el.getBoundingClientRect();
        const w = Math.round(r.width);
        const h = Math.round(r.height);
        setContainerSize({ w, h });
        if (w <= 0 || h <= 0) return; // wait until the container is visible/sized

        // Map already exists → just resize (window resize / hidden→visible tab).
        const existing = mapRef.current;
        if (existing) {
          try { existing.resize(); } catch {}
          return;
        }

        if (!isWebGLSupported()) {
          setMapErrorReason("webgl");
          setState({ map: null, initialized: false, unavailable: true });
          clearInitTimeout();
          onUnavailableCb();
          return;
        }

        try {
          const map = new maplibregl.Map({
            container: el,
            center: initialCenter,
            zoom: initialZoom,
            minZoom: minZoom ?? 5,
            maxZoom: maxZoom ?? 18,
            style: DARK_STYLE_URL,
            attributionControl: showAttribution ? ({ compact: true } as any) : false,
            touchZoomRotate: true,
            scrollZoom: true,
          });

          const styleCollapsedAttribution = () => {
            if (!showAttribution) return;
            const att = map.getContainer().querySelector(".maplibregl-ctrl-attrib") as HTMLElement | null;
            if (!att) return;
            const container = att.parentElement;
            att.style.position = "absolute";
            att.style.left = "8px";
            att.style.bottom = "8px";
            att.style.right = "auto";
            att.style.top = "auto";
            att.style.margin = "0";
            if (container) {
              container.style.right = "auto";
              container.style.left = "0";
            }
            att.className = cn(
              "maplibregl-ctrl",
              "maplibregl-ctrl-attrib",
              "maplibregl-compact",
              "text-[9px] font-mono text-zinc-400/70 bg-zinc-900/60 backdrop-blur border border-white/10 rounded-md",
            );
            att.classList.remove("maplibregl-compact-show");
            att.removeAttribute("open");
          };

          map.on("style.load", () => {
            styleCollapsedAttribution();
            setTimeout(styleCollapsedAttribution, 0);

            drawDistricts(map, districts ?? [], selectedDistrictId, localHoverId);
            drawMarkers(map, markers, onMarkerClickCb, markersRef.current);
            drawRoute(map, routeLine);

            setState((prev) => ({ ...prev, map, initialized: true }));
            setMapErrorReason(null);
            clearInitTimeout();
            onLoadCb(map);

            if (fitBoundsOnLoad) {
              try {
                map.fitBounds(fitBoundsOnLoad, { padding: 40, duration: 800 });
              } catch {
                // ignore fitBounds errors
              }
            }
          });
          map.once("load", styleCollapsedAttribution);

          map.on("error", (e) => {
            console.error("[MapLibreMap] map error:", e);
            if (!state.initialized && !state.unavailable) {
              setMapErrorReason("style-error");
              setState({ map: null, initialized: false, unavailable: true });
              clearInitTimeout();
              onUnavailableCb();
            }
          });

          // Hover district detection (mousemove + queryRenderedFeatures), throttled.
          let hoverFrame = 0;
          const onDistrictMove = (ev: maplibregl.MapMouseEvent) => {
            const map = mapRef.current;
            if (!map) return;
            cancelAnimationFrame(hoverFrame);
            hoverFrame = requestAnimationFrame(() => {
              try {
                const features = map.queryRenderedFeatures(ev.point, {
                  layers: [DISTRICT_BASE_LAYER_ID],
                });
                const feat = features?.[0];
                const id = (feat?.properties as { id?: string })?.id;
                const name = (feat?.properties as { name?: string })?.name;
                if (id && id !== localHoverId) {
                  setLocalHoverId(id);
                  onDistrictHoverCb(id, name ?? "");
                  drawDistricts(map, districts ?? [], selectedDistrictId, id);
                } else if (!id && localHoverId !== null) {
                  setLocalHoverId(null);
                  drawDistricts(map, districts ?? [], selectedDistrictId, null);
                }
              } catch {
                // ignore hover errors
              }
            });
          };

          map.getCanvas().addEventListener("mousemove", onDistrictMove as unknown as EventListener);
          map.getCanvas().style.cursor = "default";

          map.on("click", onMapClickCb);

          mapRef.current = map;

          return () => {
            try {
              map.getCanvas().removeEventListener("mousemove", onDistrictMove as unknown as EventListener);
              map.off("click", onMapClickCb);
            } catch {
              // ignore
            }
            try {
              map.remove();
            } catch {
              // ignore teardown
            }
            mapRef.current = null;
            markersRef.current.forEach((m) => {
              try { m.remove(); } catch {}
            });
            markersRef.current = new Map();
            setState({ map: null, initialized: false, unavailable: false });
            setMapErrorReason(null);
            setLocalHoverId(null);
          };
        } catch {
          setMapErrorReason("csp/network");
          setState({ map: null, initialized: false, unavailable: true });
          clearInitTimeout();
          onUnavailableCb();
        }
      };

      measure();
      const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
      if (ro) ro.observe(el);
      window.addEventListener("resize", measure);
      return () => {
        ro?.disconnect();
        window.removeEventListener("resize", measure);
        clearInitTimeout();
        // Tear down the map instance on unmount (tab switch / panel unmount) so
        // WebGL resources and DOM listeners are released instead of lingering.
        const map = mapRef.current;
        if (map) {
          try { map.remove(); } catch {}
          mapRef.current = null;
        }
        markersRef.current.forEach((m) => {
          try { m.remove(); } catch {}
        });
        markersRef.current = new Map();
        setLocalHoverId(null);
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []); // mount-once; containerRef + callback refs are stable

    // ─────────────────────────────────────────────────────────────────────────
    // Reactive district outlines (selected / hover highlight)
    // ─────────────────────────────────────────────────────────────────────────
    useEffect(() => {
      const map = mapRef.current;
      if (!map || !state.initialized) return;
      drawDistricts(map, districts ?? [], selectedDistrictId, localHoverId);
    }, [districts, state.initialized, selectedDistrictId, localHoverId]);

    // Hover prop (controlled) overrides local hover.
    useEffect(() => {
      const map = mapRef.current;
      if (!map || !state.initialized) return;
      if (hoveredDistrictId !== null) {
        if (hoveredDistrictId !== localHoverId) {
          setLocalHoverId(hoveredDistrictId);
          drawDistricts(map, districts ?? [], selectedDistrictId, hoveredDistrictId);
        }
      } else if (localHoverId !== null) {
        setLocalHoverId(null);
        drawDistricts(map, districts ?? [], selectedDistrictId, null);
      }
    }, [hoveredDistrictId, districts, state.initialized, selectedDistrictId, localHoverId]);

    // ─────────────────────────────────────────────────────────────────────────
    // Reactive markers (severity pins + route stops)
    // ─────────────────────────────────────────────────────────────────────────
    useEffect(() => {
      const map = mapRef.current;
      if (!map || !state.initialized) return;
      drawMarkers(map, markers, onMarkerClickCb, markersRef.current);
    }, [markers, state.initialized, onMarkerClickCb]);

    // ─────────────────────────────────────────────────────────────────────────
    // Reactive route corridor
    // ─────────────────────────────────────────────────────────────────────────
    useEffect(() => {
      const map = mapRef.current;
      if (!map || !state.initialized) return;
      drawRoute(map, routeLine);
    }, [routeLine, state.initialized]);

    // ─────────────────────────────────────────────────────────────────────────
    // Imperative handle exposed via ref
    // ─────────────────────────────────────────────────────────────────────────
    const flyTo = useCallback(
      (lngLat: [number, number], options?: FlyToOptions) => {
        const map = mapRef.current;
        if (!map) return;
        map.flyTo({ center: lngLat, ...options, duration: options?.duration ?? 800 });
      },
      [],
    );

    const fitBounds = useCallback(
      (bounds: LngLatBoundsLike, options?: FitBoundsOptions) => {
        const map = mapRef.current;
        if (!map) return;
        map.fitBounds(bounds, { padding: 40, duration: 800, ...options });
      },
      [],
    );

    const getMap = useCallback((): MaplibreMap | null => mapRef.current, []);

    useEffect(() => {
      const instance = { flyTo, fitBounds, getMap };
      if (typeof ref === "function") {
        ref(instance);
        return () => ref(null);
      }
      if (ref) {
        ref.current = instance;
        return () => {
          ref.current = null;
        };
      }
    }, [ref, flyTo, fitBounds, getMap]);

    // ─────────────────────────────────────────────────────────────────────────
    // Render
    // ─────────────────────────────────────────────────────────────────────────
    const containerStyle: React.CSSProperties = { width, height, ...style };

    if (state.unavailable) {
      return (
        <div
          ref={containerRef}
          className={cn(
            "relative rounded-lg border border-border overflow-hidden bg-muted/40 flex items-center justify-center",
            className,
          )}
          style={containerStyle}
          data-testid="map-unavailable"
          data-map-error={mapErrorReason ?? undefined}
        >
          <span className="text-[10px] font-mono text-muted-foreground">{t("map.unavailable")}</span>
          {mapErrorReason && (
            <span className="text-[9px] font-mono text-muted-foreground/50 ml-1">
              [{mapErrorReason}]
            </span>
          )}
        </div>
      );
    }

    return (
      <div
        ref={containerRef}
        className={cn("relative overflow-hidden rounded-lg border border-border bg-zinc-950", className)}
        style={containerStyle}
        data-testid="maplibre-map-container"
      >
        {state.initialized && showControls && (
          <MapControls map={mapRef.current!} fitBounds={fitBounds} />
        )}

        {state.initialized && layerToggles.length > 0 && (
          <LayerToggleBar
            toggles={layerToggles}
            active={activeLayers}
            onToggle={(id) => {
              onLayerToggleCb(id);
            }}
          />
        )}

        {!state.initialized && !state.unavailable && (
          <div className="absolute inset-0 flex items-center justify-center bg-zinc-950/60">
            <span className="text-[10px] font-mono text-muted-foreground">{t("map.loading")}</span>
          </div>
        )}
      </div>
    );
  },
);

// ─────────────────────────────────────────────────────────────────────────────
// Helpers — district outlines (zoom-aware, subtle → bright on hover/select)
// ─────────────────────────────────────────────────────────────────────────────

function drawDistricts(
  map: MaplibreMap,
  features: Array<DistrictFeature>,
  highlightId: string | null = null,
  hoverId: string | null = null,
) {
  if (!features?.length) return;

  // Test hook: E2E, gerçek MapLibre kontenerında 13 ilçe kaydı varlığını doğrulayabilsin.
  const container = map.getContainer() as HTMLElement;
  container.dataset.muglaDistrictLayerCount = String(features.length);
  container.dataset.muglaDistrictSource = DISTRICT_SOURCE_ID;

  const geojson = { type: "FeatureCollection" as const, features };

  const existing = map.getSource<GeoJSONSource>(DISTRICT_SOURCE_ID);
  if (existing) {
    existing.setData(geojson);
  } else {
    map.addSource(DISTRICT_SOURCE_ID, { type: "geojson", data: geojson });
  }

  const basePaint = {
    "line-color": "#64748b",
    "line-width": [
      "interpolate",
      ["linear"],
      ["zoom"],
      6, 0.8,
      9, 1,
      12, 1.2,
    ],
    "line-opacity": 0.18,
  } as any;

  const setLayer = (id: string, layer: any) => {
    if (map.getLayer(id)) map.removeLayer(id);
    map.addLayer(layer as AddLayerObject);
  };

  setLayer(DISTRICT_BASE_LAYER_ID, {
    id: DISTRICT_BASE_LAYER_ID,
    type: "line",
    source: DISTRICT_SOURCE_ID,
    paint: basePaint,
  } as any);

  // Hover highlight (brighter).
  const activeHover = hoverId ?? null;
  if (activeHover) {
    setLayer(DISTRICT_HOVER_LAYER_ID, {
      id: DISTRICT_HOVER_LAYER_ID,
      type: "line",
      source: DISTRICT_SOURCE_ID,
      filter: ["==", ["get", "id"], activeHover],
      paint: {
        "line-color": "#cbd5e1",
        "line-width": ["interpolate", ["linear"], ["zoom"], 6, 1.5, 9, 2, 12, 2.5],
        "line-opacity": 0.85,
      },
    } as any);
  } else if (map.getLayer(DISTRICT_HOVER_LAYER_ID)) {
    map.removeLayer(DISTRICT_HOVER_LAYER_ID);
  }

  // Select highlight (brightest, accent).
  if (highlightId) {
    setLayer(DISTRICT_SELECT_LAYER_ID, {
      id: DISTRICT_SELECT_LAYER_ID,
      type: "line",
      source: DISTRICT_SOURCE_ID,
      filter: ["==", ["get", "id"], highlightId],
      paint: {
        "line-color": "#38bdf8",
        "line-width": ["interpolate", ["linear"], ["zoom"], 6, 1.5, 9, 2.5, 12, 3],
        "line-opacity": 0.9,
      },
    } as any);
  } else if (map.getLayer(DISTRICT_SELECT_LAYER_ID)) {
    map.removeLayer(DISTRICT_SELECT_LAYER_ID);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers — severity-scaled HTML markers + route stops
// ─────────────────────────────────────────────────────────────────────────────

function markerHtml(m: MapMarker): HTMLElement {
  const style = styleFor(m);
  const pinned = m.pinned || Boolean(m.kind);
  const size = pinned ? 30 : 24;
  const ring = pinned ? 3 : 2;

  // Container (positioned relative so the label can sit absolutely above the dot).
  const container = document.createElement("div");
  container.style.position = "relative";

  // Pulse ring (route stops only). Built as a real element — never raw HTML — so
  // no dangling `class="mugla-pulse-ring"` text leaks above the pin.
  if (m.kind) {
    const pulse = document.createElement("div");
    pulse.className = "mugla-pulse-ring";
    pulse.style.width = `${size + 14}px`;
    pulse.style.height = `${size + 14}px`;
    pulse.style.background = "transparent";
    pulse.style.borderColor = style.glow;
    pulse.style.opacity = "0.45";
    container.appendChild(pulse);
  }

  // Severity / route dot.
  const dot = document.createElement("div");
  dot.style.position = "relative";
  dot.style.width = `${size}px`;
  dot.style.height = `${size}px`;
  dot.style.borderRadius = "50%";
  dot.style.background = style.bg;
  dot.style.border = `${ring}px solid ${style.ring}`;
  dot.style.boxShadow = `0 0 14px ${style.glow}80, 0 0 24px ${style.glow}40`;
  dot.style.display = "flex";
  dot.style.alignItems = "center";
  dot.style.justifyContent = "center";
  dot.style.zIndex = "2";

  if (m.severity || m.kind) {
    const mark = document.createElement("span");
    mark.style.font = "700 9px/1 system-ui";
    mark.style.color = style.text;
    mark.style.letterSpacing = "0.2px";
    mark.textContent = "●";
    dot.appendChild(mark);
  }
  container.appendChild(dot);

  // Label (district name + value). Wrapped instead of nowrap so labels do not
  // overflow / overlap on narrow mobile maps; key district value is preserved.
  if (m.label) {
    const label = document.createElement("div");
    label.style.position = "absolute";
    label.style.top = `calc(-${size}px - 6px)`;
    label.style.left = "50%";
    label.style.transform = "translateX(-50%)";
    label.style.whiteSpace = "normal";
    label.style.maxWidth = "90px";
    label.style.font = "600 10px/1.2 var(--font-mono,'JetBrains Mono',monospace)";
    label.style.color = "#e2e8f0";
    label.style.textShadow = "0 0 7px #000, 0 0 4px #000";
    label.style.padding = "1px 5px";
    label.style.borderRadius = "4px";
    label.style.background = "rgba(15,23,42,0.75)";
    label.style.backdropFilter = "blur(4px)";
    label.style.border = "1px solid rgba(255,255,255,0.12)";
    label.style.pointerEvents = "none";
    label.textContent = m.label;
    container.appendChild(label);
  }

  return container;
}

function drawMarkers(
  map: MaplibreMap,
  markers: MapMarker[],
  onMarkerClick: ((id: string) => void) | undefined,
  owned: Map<string, Marker>,
) {
  const wanted = new Set<string>();

  markers.forEach((m) => {
    wanted.add(m.id);
    const html = markerHtml(m);
    let marker = owned.get(m.id);

    if (!marker) {
      const el = document.createElement("div");
      // markerHtml returns a real HTMLElement (never raw HTML), so append it
      // directly instead of stringifying via innerHTML.
      el.appendChild(html);
      const root = el.firstElementChild as HTMLElement;
      root.style.position = "relative";
      root.style.display = "flex";
      root.style.flexDirection = "column";
      root.style.alignItems = "center";
      root.style.cursor = "pointer";
      root.onclick = (ev) => {
        ev.stopPropagation();
        onMarkerClick?.(m.id);
        m.onClick?.(m.id);
      };

      marker = new maplibregl.Marker({ element: root, anchor: "bottom" })
        .setLngLat([m.lon, m.lat])
        .addTo(map);
      owned.set(m.id, marker);
    } else {
      marker.setLngLat([m.lon, m.lat]);
      const el = marker.getElement();
      el.textContent = "";
      el.appendChild(html);
      const root = el.firstElementChild as HTMLElement;
      root.style.cursor = "pointer";
      root.onclick = (ev) => {
        ev.stopPropagation();
        onMarkerClick?.(m.id);
        m.onClick?.(m.id);
      };
    }
  });

  // Remove markers no longer in the list.
  owned.forEach((marker, id) => {
    if (!wanted.has(id)) {
      try { marker.remove(); } catch {}
      owned.delete(id);
    }
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers — route corridor (bold stroke + glow)
// ─────────────────────────────────────────────────────────────────────────────

function drawRoute(map: MaplibreMap, routeLine: GeoJSON.Feature<GeoJSON.LineString> | null) {
  const setLayer = (id: string, layer: any) => {
    if (map.getLayer(id)) map.removeLayer(id);
    map.addLayer(layer as AddLayerObject);
  };
  const removeLayer = (id: string) => {
    if (map.getLayer(id)) map.removeLayer(id);
  };

  if (!routeLine) {
    removeLayer(ROUTE_LINE_LAYER_ID);
    removeLayer(ROUTE_LINE_GLOW_LAYER_ID);
    try { map.removeSource(ROUTE_SOURCE_ID); } catch {}
    return;
  }

  const existing = map.getSource<GeoJSONSource>(ROUTE_SOURCE_ID);
  if (existing) {
    existing.setData(routeLine);
  } else {
    map.addSource(ROUTE_SOURCE_ID, { type: "geojson", data: routeLine });
  }

  // Glow underneath (wider, faint).
  setLayer(ROUTE_LINE_GLOW_LAYER_ID, {
    id: ROUTE_LINE_GLOW_LAYER_ID,
    type: "line",
    source: ROUTE_SOURCE_ID,
    paint: {
      "line-color": "#38bdf8",
      "line-width": 9,
      "line-opacity": 0.35,
    },
  } as any);

  // Bold corridor stroke.
  setLayer(ROUTE_LINE_LAYER_ID, {
    id: ROUTE_LINE_LAYER_ID,
    type: "line",
    source: ROUTE_SOURCE_ID,
    paint: {
      "line-color": "#38bdf8",
      "line-width": 4.5,
      "line-opacity": 0.95,
    },
  } as any);
}

// ─────────────────────────────────────────────────────────────────────────────
// MapControls — dark-glass zoom + Locate Me + Reset to Muğla (bottom-right)
// ─────────────────────────────────────────────────────────────────────────────

interface MapControlsProps {
  map: MaplibreMap;
  fitBounds: (bounds: LngLatBoundsLike, options?: FitBoundsOptions) => void;
}

function MapControls({ map, fitBounds }: MapControlsProps) {
  const { t } = useTranslation();

  const handleLocate = () => {
    if (typeof navigator === "undefined" || !navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        map.flyTo({
          center: [pos.coords.longitude, pos.coords.latitude],
          zoom: 13,
          duration: 800,
        });
      },
      () => {},
      { timeout: 8000, maximumAge: 0 },
    );
  };

  const handleReset = () => {
    fitBounds(MUĞLA_BOUNDS);
  };

  return (
    <div className="absolute bottom-4 right-4 z-50 flex flex-col gap-2 pointer-events-auto">
      <div className="flex flex-col gap-1">
        <button
          type="button"
          onClick={() => map.zoomIn()}
          title={t("map.zoom.in")}
          aria-label={t("map.zoom.in")}
          className="dark-glass-control w-9 h-9 flex items-center justify-center rounded-lg border border-white/10 bg-zinc-900/85 backdrop-blur-sm text-zinc-200 hover:bg-zinc-900 hover:text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent shadow-lg"
          data-testid="map-zoom-in"
        >
          <ZoomIn size={14} className="text-zinc-200" />
        </button>
        <button
          type="button"
          onClick={() => map.zoomOut()}
          title={t("map.zoom.out")}
          aria-label={t("map.zoom.out")}
          className="dark-glass-control w-9 h-9 flex items-center justify-center rounded-lg border border-white/10 bg-zinc-900/85 backdrop-blur-sm text-zinc-200 hover:bg-zinc-900 hover:text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent shadow-lg"
          data-testid="map-zoom-out"
        >
          <ZoomOut size={14} className="text-zinc-200" />
        </button>
      </div>
      <div className="flex flex-col gap-1">
        <button
          type="button"
          onClick={handleLocate}
          title={t("map.locate")}
          aria-label={t("map.locate")}
          className="dark-glass-control w-9 h-9 flex items-center justify-center rounded-lg border border-white/10 bg-zinc-900/85 backdrop-blur-sm text-zinc-200 hover:bg-zinc-900 hover:text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent shadow-lg"
          data-testid="map-locate-me"
        >
          <Target size={14} className="text-zinc-200" />
        </button>
        <button
          type="button"
          onClick={handleReset}
          title={t("map.reset")}
          aria-label={t("map.reset")}
          className="dark-glass-control w-9 h-9 flex items-center justify-center rounded-lg border border-white/10 bg-zinc-900/85 backdrop-blur-sm text-zinc-200 hover:bg-zinc-900 hover:text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent shadow-lg"
          data-testid="map-reset-mugla"
        >
          <RefreshCw size={13} className="text-zinc-200" />
        </button>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// LayerToggleBar — floating pill bar over the map
// ─────────────────────────────────────────────────────────────────────────────

interface LayerToggleBarProps {
  toggles: MapLayerToggle[];
  active: Set<string>;
  onToggle: (id: string) => void;
}

function LayerToggleBar({ toggles, active, onToggle }: LayerToggleBarProps) {
  return (
    <div
      className="absolute top-4 left-1/2 -translate-x-1/2 z-50 flex items-center gap-1.5 rounded-xl border border-white/10 bg-zinc-900/80 backdrop-blur-md px-2 py-1.5 shadow-xl pointer-events-auto"
      data-testid="map-layer-toggle-bar"
    >
      {toggles.map((toggle) => {
        const isActive = active.has(toggle.id);
        return (
          <button
            key={toggle.id}
            type="button"
            onClick={() => onToggle(toggle.id)}
            aria-pressed={isActive}
            data-testid={`map-layer-toggle-${toggle.id}`}
            className={cn(
              "rounded-lg px-2.5 py-1 text-[9px] font-mono font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent",
              isActive
                ? "bg-accent/20 text-accent border-accent/40 shadow-[0_0_12px_rgba(56,189,248,0.35)]"
                : "border-transparent text-zinc-400 hover:text-zinc-200 hover:bg-white/5 hover:border-white/10",
            )}
          >
            {toggle.label}
          </button>
        );
      })}
    </div>
  );
}

export default MapLibreMap;
