// src/lib/muglaDistrictsTopo.ts
// public/data/mugla-districts.topo.json yükleyip TopoJSON → GeoJSON
// dönüştürür (topojson-client `feature()`). Bu dosya runtime'da
// (tarayıcı) fetch edilir; üretim script'i (scripts/generate-mugla-topojson.ts)
// dosyayı TopoJSON üretir, uygulama GeoJSON yerine bu TopoJSON'i okur.

import { feature } from "topojson-client";
import type { DistrictFeature } from "@/data/muglaDistrictsGeoJSON";

export class MuglaDistrictsTopoError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MuglaDistrictsTopoError";
  }
}

interface TopologyFile {
  type?: unknown;
  objects?: Record<string, unknown>;
  arcs?: unknown[];
}

interface GeoJsonFeatureCollection {
  type: string;
  features?: unknown[];
}

/**
 * `/data/mugla-districts.topo.json` dosyasını okur ve 13 ilçe polygon
 * özelliklerini GeoJSON FeatureCollection'a çevirir.
 */
export async function loadMuglaDistrictsTopo(): Promise<DistrictFeature[]> {
  let response: Response;
  try {
    response = await fetch("/data/mugla-districts.topo.json");
  } catch (err) {
    throw new MuglaDistrictsTopoError(
      `TopoJSON okuma hatası: ${err instanceof Error ? err.message : String(err)}`
    );
  }
  if (!response.ok) {
    throw new MuglaDistrictsTopoError(
      `TopoJSON HTTP ${response.status} (${response.statusText})`
    );
  }
  let topology: TopologyFile;
  try {
    topology = (await response.json()) as TopologyFile;
  } catch (err) {
    throw new MuglaDistrictsTopoError(
      `TopoJSON JSON parse hatası: ${err instanceof Error ? err.message : String(err)}`
    );
  }
  const object = topology.objects?.districts;
  if (!object || (object as { type?: string }).type !== "GeometryCollection") {
    throw new MuglaDistrictsTopoError("TopoJSON 'objects.districts' GeometryCollection değil");
  }
  let geojson: GeoJsonFeatureCollection;
  try {
    geojson = feature(topology as never, object as never) as unknown as GeoJsonFeatureCollection;
  } catch (err) {
    throw new MuglaDistrictsTopoError(
      `TopoJSON feature() dönüşüm hatası: ${err instanceof Error ? err.message : String(err)}`
    );
  }
  if (!geojson || geojson.type !== "FeatureCollection" || !Array.isArray(geojson.features)) {
    throw new MuglaDistrictsTopoError("TopoJSON feature() GeoJSON FeatureCollection üretmedi");
  }
  return geojson.features as unknown as DistrictFeature[];
}
