// src/services/tomtomMapService.ts
// Muğla Monitör v2 — Modüler TomTom Harita Görüntüleme & Trafik Katmanı Servisi
//
// TomTom tile istekleri Vercel Serverless Function (`/api/tomtom-proxy`)
// üzerinden yönlendirilir. TOMTOM_API_KEY sadece sunucu tarafında
// (process.env.TOMTOM_API_KEY) tutulur; istemci bundle'ına asla sızmaz.

import { ENV } from "@/config/env";

export type BaseMapMode = "osm" | "tomtom-night";

export interface TomTomLayerUrls {
  osm: string;
  tomtomNight: string;
  trafficFlow: string;
  trafficIncidents: string;
}

export const TOMTOM_MISSING_KEY_MESSAGE =
  "TomTom trafik katmanı Vercel Serverless Function (/api/tomtom-proxy) üzerinden sağlanır; istemci tarafında anahtar gerekmez.";

// Keyless OpenStreetMap basemap — no API key, $0/month.
// https://tile.openstreetmap.org/{z}/{x}/{y}.png
export const DEFAULT_OSM_TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";

export function isTomTomConfigured(): boolean {
  // Proxy same-origin (/api/tomtom-proxy); çalışır olması için uygulama URL'i tanımlı olmalı.
  return Boolean(ENV.VITE_APP_URL);
}

/**
 * TomTom Raster Harita, Trafik Akışı ve Trafik Olayları tile URL şablonlarını üretir.
 * API anahtarı sunucu tarafındaki /api/tomtom-proxy'de tutulur; istemci sadece proxy URL'sini çağırır.
 */
export function buildTomTomLayerUrls(): TomTomLayerUrls {
  const qs = (layer: string, z: number = 0, x: number = 0, y: number = 0) =>
    `/api/tomtom-proxy?layer=${encodeURIComponent(layer)}&z=${z}&x=${x}&y=${y}`;

  return {
    osm: DEFAULT_OSM_TILE_URL,
    tomtomNight: qs("basic-night"),
    trafficFlow: qs("traffic-flow"),
    trafficIncidents: qs("traffic-incidents"),
  };
}
