import type L from "leaflet";
import type { HeatLatLng, HeatLayer, HeatLayerOptions } from "leaflet.heat";

export type LeafletHeatLayer = HeatLayer & L.Layer;

declare module "leaflet" {
  export function heatLayer(
    latlngs: HeatLatLng[],
    options?: HeatLayerOptions
  ): LeafletHeatLayer;
}

export {};
