import L from "leaflet";
import { HeatLayer, type HeatLatLng, type HeatLayerOptions } from "leaflet.heat";

export type LeafletHeatLayer = HeatLayer & L.Layer;

type LeafletHeatFactory = (
  latlngs: HeatLatLng[],
  options?: HeatLayerOptions
) => LeafletHeatLayer;

type MutableLeaflet = typeof L & {
  heatLayer?: LeafletHeatFactory;
};

/**
 * leaflet.heat v1.0.1 ships as a pure ESM `HeatLayer` class without mutating
 * the global `L` namespace. Attach `L.heatLayer` cleanly once so standard
 * `L.heatLayer(points, options)` calls and tests work seamlessly with Leaflet 1.9+.
 */
export function ensureLeafletHeatLayer(): void {
  const leafletObj = L as MutableLeaflet;
  if (typeof leafletObj.heatLayer === "function") return;
  try {
    leafletObj.heatLayer = (
      latlngs: HeatLatLng[],
      options?: HeatLayerOptions
    ) => new HeatLayer(latlngs, options) as unknown as LeafletHeatLayer;
  } catch {
    // Ignore if Leaflet namespace is frozen in a particular module loader
  }
}

ensureLeafletHeatLayer();

export function createLeafletHeatLayer(
  points: HeatLatLng[],
  options?: HeatLayerOptions
): LeafletHeatLayer {
  ensureLeafletHeatLayer();
  const leafletObj = L as MutableLeaflet;
  if (typeof leafletObj.heatLayer === "function") {
    return leafletObj.heatLayer(points, options);
  }
  return new HeatLayer(points, options) as unknown as LeafletHeatLayer;
}

export type { HeatLayer, HeatLatLng, HeatLayerOptions };
