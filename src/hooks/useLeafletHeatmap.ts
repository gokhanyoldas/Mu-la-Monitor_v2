import { useEffect, useMemo, useRef, useState } from "react";
import type L from "leaflet";
import { supabase, isSupabaseClientConfigured } from "@/integrations/supabase/client";
import { subscribeToRealtimeTable } from "@/lib/supabase-realtime-singleton";
import { useMonitorStore } from "@/store/useMonitorStore";
import { useRealtimeAlerts } from "@/hooks/useRealtimeAlerts";
import {
  createLeafletHeatLayer,
  type LeafletHeatLayer,
  type HeatLayerOptions,
} from "@/lib/leafletHeat";
import {
  buildNormalizedHeatmapPoints,
  type HeatmapPoint,
  type RawMonitorDataRow,
} from "@/lib/heatmapUtils";
import type { TrafficHotspotEntry } from "@/data/officialReferenceData";

export const DEFAULT_HEATMAP_OPTIONS: HeatLayerOptions = {
  radius: 28,
  blur: 20,
  maxZoom: 13,
  minOpacity: 0.3,
  max: 1,
  gradient: {
    0.2: "#10b981",
    0.5: "#f59e0b",
    0.8: "#f97316",
    1.0: "#ef4444",
  },
};

function removeLayerSafely(map: L.Map | null, layer: LeafletHeatLayer | null): void {
  if (!map || !layer) return;
  try {
    map.removeLayer(layer);
  } catch {
    // Map may already be torn down on unmount
  }
}

/**
 * Clean React wrapper around `L.heatLayer` (leaflet.heat v1.0.1+).
 * Adds the heatmap overlay only when `enabled` is true and valid points exist,
 * updates points smoothly in place, and always removes the layer on toggle off
 * or component unmount.
 */
export function useLeafletHeatmap(
  map: L.Map | null,
  points: HeatmapPoint[],
  enabled: boolean,
  options?: HeatLayerOptions
): void {
  const layerRef = useRef<LeafletHeatLayer | null>(null);
  const pointsRef = useRef<HeatmapPoint[]>(points);
  pointsRef.current = points;

  const mergedOptions = useMemo<HeatLayerOptions>(
    () => ({
      ...DEFAULT_HEATMAP_OPTIONS,
      ...options,
    }),
    [options]
  );
  const optionsRef = useRef<HeatLayerOptions>(mergedOptions);
  optionsRef.current = mergedOptions;

  // Manage attach/detach lifecycle on map change, toggle off, or unmount
  useEffect(() => {
    if (!map || !enabled) {
      removeLayerSafely(map, layerRef.current);
      layerRef.current = null;
      return;
    }

    const currentPoints = pointsRef.current;
    if (currentPoints.length > 0 && !layerRef.current) {
      const layer = createLeafletHeatLayer(currentPoints, optionsRef.current);
      layer.addTo(map);
      layerRef.current = layer;
    }

    return () => {
      removeLayerSafely(map, layerRef.current);
      layerRef.current = null;
    };
  }, [map, enabled]);

  // Smoothly update points or options while active without recreating the canvas
  useEffect(() => {
    if (!map || !enabled) return;

    if (points.length === 0) {
      removeLayerSafely(map, layerRef.current);
      layerRef.current = null;
      return;
    }

    if (layerRef.current) {
      if (typeof layerRef.current.setLatLngs === "function") {
        layerRef.current.setLatLngs(points);
      }
      if (typeof layerRef.current.setOptions === "function") {
        layerRef.current.setOptions(mergedOptions);
      }
      return;
    }

    const layer = createLeafletHeatLayer(points, mergedOptions);
    layer.addTo(map);
    layerRef.current = layer;
  }, [map, enabled, points, mergedOptions]);
}

interface TrafficLivePayload {
  hotspots?: TrafficHotspotEntry[];
  zones?: Array<TrafficHotspotEntry & { lng?: number }>;
  isReference?: boolean;
}

export interface UseMuglaHeatmapPointsOptions {
  districtFilter?: string | null;
  extraPoints?: HeatmapPoint[];
  enabled?: boolean;
}

/**
 * Feeds normalized `[lat, lng, intensity]` points from active verified district
 * traffic (`monitor_data` + live traffic cache) and OSINT alert coordinates
 * (`alert_events`) for Leaflet heatmaps without requiring a QueryClientProvider.
 */
export function useMuglaHeatmapPoints(
  options: UseMuglaHeatmapPointsOptions = {}
): HeatmapPoint[] {
  const { districtFilter = null, extraPoints, enabled = true } = options;
  const monitorTabs = useMonitorStore((s) => s.monitorTabs);
  const districtsRegistry = useMonitorStore((s) => s.districtsRegistry);
  const { alerts } = useRealtimeAlerts({ minSeverity: "medium", maxAlerts: 50 });

  const [monitorRows, setMonitorRows] = useState<RawMonitorDataRow[]>([]);
  const [trafficPayload, setTrafficPayload] = useState<TrafficLivePayload | null>(null);

  useEffect(() => {
    if (!enabled || !isSupabaseClientConfigured || typeof supabase?.from !== "function") {
      return;
    }

    let cancelled = false;

    const loadSnapshot = async () => {
      try {
        const [monitorRes, trafficRes] = await Promise.allSettled([
          Promise.resolve(
            supabase
              .from("monitor_data")
              .select("source, district_name, content, sentiment, category, created_at")
              .order("created_at", { ascending: false })
              .limit(50)
          ),
          Promise.resolve(
            supabase
              .from("live_data_cache")
              .select("data")
              .eq("data_type", "traffic_density")
              .limit(1)
          ),
        ]);

        if (cancelled) return;

        if (
          monitorRes.status === "fulfilled" &&
          !monitorRes.value?.error &&
          Array.isArray(monitorRes.value?.data)
        ) {
          setMonitorRows(monitorRes.value.data as RawMonitorDataRow[]);
        }

        if (
          trafficRes.status === "fulfilled" &&
          !trafficRes.value?.error &&
          Array.isArray(trafficRes.value?.data) &&
          trafficRes.value.data.length > 0
        ) {
          const row = trafficRes.value.data[0] as { data?: TrafficLivePayload };
          if (row?.data && typeof row.data === "object") {
            setTrafficPayload(row.data);
          }
        }
      } catch {
        // Non-fatal: keep existing reactive store + alert points
      }
    };

    void loadSnapshot();

    const unsubMonitor = subscribeToRealtimeTable("monitor_data", () => {
      if (!cancelled) void loadSnapshot();
    });
    const unsubCache = subscribeToRealtimeTable("live_data_cache", (payload) => {
      const row = payload?.new as { data_type?: string; data?: TrafficLivePayload } | undefined;
      if (!cancelled && row?.data_type === "traffic_density" && row.data) {
        setTrafficPayload(row.data);
      }
    });

    return () => {
      cancelled = true;
      unsubMonitor();
      unsubCache();
    };
  }, [enabled]);

  return useMemo(() => {
    const rawHotspots = trafficPayload?.hotspots ?? trafficPayload?.zones ?? [];
    const verifiedHotspots =
      Array.isArray(rawHotspots) && !trafficPayload?.isReference ? rawHotspots : [];

    return buildNormalizedHeatmapPoints({
      monitorRows,
      monitorTabs,
      trafficHotspots: verifiedHotspots,
      alerts,
      extraPoints,
      districtsRegistry,
      districtFilter,
    });
  }, [
    monitorRows,
    monitorTabs,
    trafficPayload,
    alerts,
    extraPoints,
    districtsRegistry,
    districtFilter,
  ]);
}
