// src/services/tomtomMapService.ts
// Muğla Monitör v2 — Modüler TomTom Harita Görüntüleme & Trafik Katmanı Servisi
//
// TomTom tile istekleri sunucu tarafındaki `tomtom-proxy` Edge Function
// üzerinden yönlendirilir. TOMTOM_API_KEY asla istemci bundle'ına sızmaz;
// yalnızca Supabase proxy'si üzerinden sunucu secret'ıyla eklenir.

import { ENV } from "@/config/env";

export type BaseMapMode = "carto-voyager" | "tomtom-night";

export interface TomTomLayerUrls {
  cartoVoyager: string;
  tomtomNight: string;
  trafficFlow: string;
  trafficIncidents: string;
}

export const TOMTOM_MISSING_KEY_MESSAGE =
  "TomTom trafik katmanı Supabase Edge Function (tomtom-proxy) üzerinden sağlanır; istemci tarafında anahtar gerekmez.";

export const DEFAULT_CARTO_VOYAGER_URL =
  "https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png";

function supabaseFunctionUrl(): string | null {
  const supabaseUrl = ENV.VITE_SUPABASE_URL;
  if (!supabaseUrl) return null;
  return `${supabaseUrl.replace(/\/$/, "")}/functions/v1/tomtom-proxy`;
}

export function isTomTomConfigured(): boolean {
  // Proxy üzerinden TomTom erişimi: Supabase URL'i tanımlıysa proxy çalışır.
  return Boolean(supabaseFunctionUrl());
}

/**
 * TomTom Raster Harita, Trafik Akışı ve Trafik Olayları tile URL şablonlarını üretir.
 * API anahtarı sunucu tarafındaki tomtom-proxy'de tutulur; istemci sadece proxy URL'sini çağırır.
 */
export function buildTomTomLayerUrls(): TomTomLayerUrls {
  const proxy = supabaseFunctionUrl();
  const qs = (layer: string, z: number = 0, x: number = 0, y: number = 0) =>
    proxy
      ? `${proxy}?layer=${encodeURIComponent(layer)}&z=${z}&x=${x}&y=${y}`
      : "";

  return {
    cartoVoyager: DEFAULT_CARTO_VOYAGER_URL,
    tomtomNight: qs("basic-night"),
    trafficFlow: qs("traffic-flow"),
    trafficIncidents: qs("traffic-incidents"),
  };
}
