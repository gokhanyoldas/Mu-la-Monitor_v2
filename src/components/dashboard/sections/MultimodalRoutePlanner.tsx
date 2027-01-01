// src/components/dashboard/sections/MultimodalRoutePlanner.tsx
// Adım adım multimodal rota planlayıcı ("Nereden / Nereye").
//
// • travelMode="transit" (varsayılan) → ASLA özel araç/karayolu bacağı karıştırmaz.
// • Zaman-bağımlı Dijkstra (muglaTransitGraph) ile otobüs/dolmuş/feribot
//   kombinasyonunu otomatik keşfeder; gece 22:45 gibi saatlerde yarınki ilk
//   seferi hesaplar.
// • Türkiye geneli Nominatim + Muğla öncelikli çevrimdışı mahalle/marina/il dışı
//   giriş kapısı desteği (Didim, İzmir, Antalya, İstanbul → Milas/BJV/DLM).
// • Muğla UKOME tarifesiyle ikincil "Taksi / Özel Transfer" kartı ve >3s gece
//   beklemelerinde Overpass API (5 km) "Gece Konaklama Alternatifleri".

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DashboardPanel } from "../DashboardPanel";
import {
  Route,
  MapPin,
  Loader2,
  Navigation,
  Clock,
  AlertTriangle,
  Bus,
  Ship,
  Car,
  Flag,
  ExternalLink,
  Search,
  LocateFixed,
  Footprints,
  Plane,
  Moon,
  BedDouble,
  ArrowRightLeft,
  ChevronDown,
  ChevronRight,
} from "lucide-react";
import { useTranslation } from "@/hooks/useTranslation";
import { useOptionalAccessibility } from "@/contexts/AccessibilityContext";
import {
  MUGLA_TRANSIT_NODES,
  TRANSIT_NODE_BY_ID,
  type TransitMode,
} from "@/utils/muglaTransitData";
import {
  planPlaceRoute,
  formatDurationTR,
  deduplicateDisruptions,
  deduplicateWarningStrings,
  type RoutePlan,
  type RouteLeg,
  type TravelMode,
} from "@/utils/muglaTransitGraph";
import { calculateDistanceKm } from "@/lib/geoUtils";
import { istanbulNow } from "@/lib/istanbulTime";
import { useMuglaHeatmapPoints } from "@/hooks/useLeafletHeatmap";
import { MUGLA_DISTRICTS_GEOJSON } from "@/data/muglaDistrictsGeoJSON";
import { HeatmapToggleButton } from "@/components/map/HeatmapToggleButton";
import { MapLibreMap, type MapMarker, type MapLibreMapRef } from "@/components/map/MapLibreMap";
import MapErrorBoundary from "@/components/map/MapErrorBoundary";
import type { Map as MaplibreMap } from "maplibre-gl";
import {
  getOfflineGeoCatalog,
  searchOfflinePlaces,
  searchTurkeyNominatim,
  fetchNearbyAccommodations,
  type GeoPlace,
  type NearbyAccommodation,
} from "@/utils/geo";
import { fetchTransitDisruptions } from "@/utils/transitLive";
import {
  discoverTransferRoutes,
  type TransferRouteOption,
} from "@/utils/transitTransferGraph";
import { fetchOsrmRoute, type OsrmRouteResult } from "@/utils/osrmRouting";
import {
  findVerifiedLineForLeg,
  loadVerifiedLines,
  type LegVerifiedMatch,
  type VerifiedLine,
} from "@/lib/verifiedLines";

type Lang = "tr" | "en" | "de";

const MODE_META: Record<TransitMode, { tr: string; en: string; Icon: typeof Bus }> = {
  bus: { tr: "Otobüs / İlçe Hattı", en: "Bus / Intercity", Icon: Bus },
  dolmus: { tr: "Minibüs / Dolmuş", en: "Minibus", Icon: Bus },
  ferry: { tr: "Feribot", en: "Ferry", Icon: Ship },
  road: { tr: "Özel Araç (Karayolu)", en: "Driving (Road)", Icon: Car },
  walk: { tr: "Yürüyüş", en: "Walking", Icon: Footprints },
  flight: { tr: "İç Hat Uçuş", en: "Domestic Flight", Icon: Plane },
};

function isSafeExternalUrl(raw?: string): boolean {
  if (!raw || typeof raw !== "string") return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

function formatIstanbulTimeFromIso(baseIso: string, offsetMin: number): string {
  const dt = new Date(new Date(baseIso).getTime() + Math.round(offsetMin) * 60_000);
  try {
    return new Intl.DateTimeFormat("tr-TR", {
      timeZone: "Europe/Istanbul",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(dt);
  } catch {
    const m = ((Math.round(offsetMin) % 1440) + 1440) % 1440;
    return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  }
}

function getDefaultPlace(nodeId: string): GeoPlace {
  const catalog = getOfflineGeoCatalog();
  return catalog.find((p) => p.graphNodeId === nodeId) ?? catalog[0];
}

function resolveLegEndpointName(
  nodeId: string,
  customLabel: string | undefined,
  lang: Lang
): string {
  if (customLabel) return customLabel;
  const node = TRANSIT_NODE_BY_ID[nodeId];
  if (!node) return nodeId;
  return lang === "en" ? node.nameEn : node.name;
}

// Düğüm id'sinden Türkçe (veya İngilizce) görünen adı döner.
// Örnek: "1. Etap: Menteşe → Dalaman → Aktarma: Dalaman → 2. Etap: Dalaman → Dalaman Havalimanı"
function nodeDisplayName(nodeId: string, lang: Lang): string {
  const node = TRANSIT_NODE_BY_ID[nodeId];
  if (!node) return nodeId;
  return lang === "en" ? node.nameEn : node.name;
}

function formatTransferAlternative(o: TransferRouteOption, lang: Lang): string {
  const boundaries = [o.origin, ...o.transferStops, o.destination];
  const parts: string[] = [];
  for (let i = 0; i < o.legEdgeIds.length; i++) {
    if (i > 0) {
      parts.push(`Aktarma: ${nodeDisplayName(o.transferStops[i - 1], lang)}`);
    }
    parts.push(
      `${i + 1}. Etap: ${nodeDisplayName(boundaries[i], lang)} → ${nodeDisplayName(boundaries[i + 1], lang)}`
    );
  }
  return parts.join(" → ");
}

const PlacePicker = ({
  label,
  placeholder,
  value,
  onChange,
  lang,
  testId,
}: {
  label: string;
  placeholder: string;
  value: GeoPlace;
  onChange: (place: GeoPlace) => void;
  lang: Lang;
  testId: string;
}) => {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [remote, setRemote] = useState<GeoPlace[]>([]);
  const containerRef = useRef<HTMLDivElement>(null);

  const local = useMemo<GeoPlace[]>(() => searchOfflinePlaces(query, 10), [query]);

  // Türkiye geneli Nominatim araması (Muğla öncelikli, debounce 400ms)
  useEffect(() => {
    if (query.trim().length < 2) {
      setRemote([]);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const results = await searchTurkeyNominatim(query, controller.signal);
        setRemote(results);
      } catch {
        setRemote([]);
      }
    }, 400);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [query]);

  useEffect(() => {
    const onClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onClickOutside);
    return () => document.removeEventListener("mousedown", onClickOutside);
  }, []);

  const merged = useMemo<GeoPlace[]>(() => {
    const seen = new Set<string>();
    const out: GeoPlace[] = [];
    for (const p of [...local, ...remote]) {
      const key = `${p.name.toLocaleLowerCase("tr-TR")}|${p.province || ""}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(p);
    }
    return out.slice(0, 12);
  }, [local, remote]);

  const displayName = lang === "en" ? value.nameEn : value.name;

  return (
    <div className="relative" ref={containerRef}>
      <label className="text-[9px] font-mono uppercase tracking-wider text-muted-foreground flex items-center gap-1 mb-0.5">
        {label}
      </label>
      <div className="flex items-center gap-1.5 rounded border border-border bg-background/60 px-2 py-1.5 focus-within:ring-1 focus-within:ring-primary">
        <Search size={11} className="text-muted-foreground shrink-0" />
        <input
          data-testid={testId}
          value={open ? query : displayName}
          placeholder={placeholder}
          onFocus={() => {
            setOpen(true);
            setQuery("");
          }}
          onChange={(e) => setQuery(e.target.value)}
          className="w-full bg-transparent text-[11px] font-mono text-foreground placeholder:text-muted-foreground/60 focus:outline-none"
        />
      </div>
      {open && merged.length > 0 && (
        <div className="absolute z-[1200] mt-1 w-full max-h-60 overflow-y-auto rounded border border-border bg-popover shadow-lg">
          {merged.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => {
                onChange(p);
                setOpen(false);
                setQuery("");
              }}
              className="w-full text-left px-2 py-1.5 text-[11px] font-mono hover:bg-muted/50 text-foreground/90 flex items-center gap-1.5"
            >
              <MapPin size={10} className="text-primary shrink-0" />
              <span className="truncate">{lang === "en" ? p.nameEn : p.name}</span>
              <span className="ml-auto text-[8px] text-muted-foreground shrink-0">
                {p.subtitle || (p.province === "Muğla" ? "Muğla" : "Türkiye")}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

export const MultimodalRoutePlanner = () => {
  const { lang } = useTranslation();
  const accessibility = useOptionalAccessibility();
  const isSade = accessibility?.isCitizenMode ?? false;

  const [fromPlace, setFromPlace] = useState<GeoPlace>(() => getDefaultPlace("mentese"));
  const [toPlace, setToPlace] = useState<GeoPlace>(() => getDefaultPlace("fethiye"));
  const [travelMode, setTravelMode] = useState<TravelMode>("transit");
  const [departTimeInput, setDepartTimeInput] = useState<string>("00:00");
  const parsedDepart = /^(\d{1,2}):(\d{2})$/.exec(departTimeInput);
  const departHour = parsedDepart ? String(Number(parsedDepart[1])).padStart(2, "0") : "00";
  const departMinute = parsedDepart ? parsedDepart[2] : "00";
  const [plan, setPlan] = useState<RoutePlan | null>(null);
  const [osrmRoute, setOsrmRoute] = useState<OsrmRouteResult | null>(null);
  const [stays, setStays] = useState<NearbyAccommodation[]>([]);
  const [staysLoading, setStaysLoading] = useState(false);
  const [loading, setLoading] = useState(false);
  const [geoNotice, setGeoNotice] = useState<string | null>(null);
  const hasPlannedRef = useRef(false);
  const planSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const mapLibreRef = useRef<MapLibreMapRef | null>(null);
  const [mapInstance, setMapInstance] = useState<MaplibreMap | null>(null);
  const [routeLine, setRouteLine] = useState<GeoJSON.Feature<GeoJSON.LineString> | null>(null);
  const [routeMarkers, setRouteMarkers] = useState<MapMarker[]>([]);
  const [showHeatmap, setShowHeatmap] = useState(false);

  // Doğrulanmış MUTTAŞ hat seferleri (public.bus_schedule) — yüklemeden önce boş.
  const [verifiedLines, setVerifiedLines] = useState<VerifiedLine[]>([]);
  const [verifiedLoading, setVerifiedLoading] = useState(false);
  const [verifiedError, setVerifiedError] = useState<string | null>(null);
  const verifiedRef = useRef<VerifiedLine[]>([]);

  const heatmapPoints = useMuglaHeatmapPoints({ enabled: true });

  // Doğrulanmış hat seferlerini Supabase'den yükle (public read, client-side only).
  useEffect(() => {
    let cancelled = false;
    setVerifiedLoading(true);
    setVerifiedError(null);
    (async () => {
      try {
        const lines = await loadVerifiedLines();
        if (cancelled) return;
        setVerifiedLines(lines);
        verifiedRef.current = lines;
      } catch (e) {
        if (cancelled) return;
        setVerifiedError(e instanceof Error ? e.message : String(e));
      } finally {
        if (!cancelled) setVerifiedLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const tr = useCallback((en: string, trText: string) => (lang === "en" ? en : trText), [lang]);

  // Abort any in-flight plan request so a newer invocation always wins.
  const abortCurrent = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
  }, []);

  // MapLibre dark-vector haritası (OpenFreeMap Dark, keyless). Rota koridoru ve
  // durak pinleri declarative `routeLine` / `routeMarkers` prop'larıyla çizilir;
  // zoom/pan/fit için `mapLibreRef` kullanılır.
  const handleMapLoad = useCallback((map: MaplibreMap) => {
    setMapInstance(map);
  }, []);

  // İsteğe bağlı "Yoğunluk Isı Haritası" katmanı (varsayılan kapalı — rota
  // işaretçilerini karıştırmaz). MapLibre heatmap layer olarak eklenir.
  useEffect(() => {
    const map = mapInstance;
    if (!map) return;
    const SRC = "planner-heat-source";
    const LY = "planner-heat-layer";
    try {
      if (map.getLayer(LY)) map.removeLayer(LY);
      if (map.getSource(SRC)) map.removeSource(SRC);
    } catch {
      // ignore
    }
    if (!showHeatmap || heatmapPoints.length === 0) return;
    const fc = {
      type: "FeatureCollection" as const,
      features: heatmapPoints.map(([lat, lng, weight]) => ({
        type: "Feature" as const,
        geometry: { type: "Point" as const, coordinates: [lng, lat] },
        properties: { weight: Math.max(0.01, Math.min(1, weight)) },
      })),
    };
    try {
      map.addSource(SRC, { type: "geojson", data: fc });
      map.addLayer({
        id: LY,
        type: "heatmap",
        source: SRC,
        paint: {
          "heatmap-weight": ["get", "weight"],
          "heatmap-color": [
            "interpolate",
            ["linear"],
            ["heatmap-density"],
            0, "rgba(0,0,0,0)",
            0.4, "#10b981",
            0.65, "#f59e0b",
            0.85, "#f97316",
            1, "#ef4444",
          ],
          "heatmap-radius": 28,
          "heatmap-opacity": 0.65,
        },
      });
    } catch {
      // Heatmap eklenemezse rota koridoru yine de görüntülenecek
    }
  }, [mapInstance, showHeatmap, heatmapPoints]);

  const drawRoute = useCallback(
    async (result: RoutePlan) => {
      interface Waypoint {
        lat: number;
        lon: number;
        label: string;
      }

      const waypoints: Waypoint[] = [];
      const pushPoint = (lat: number, lon: number, label: string) => {
        const last = waypoints[waypoints.length - 1];
        if (last && calculateDistanceKm(last, { lat, lon }) < 0.05) return;
        waypoints.push({ lat, lon, label });
      };

      for (const leg of result.legs) {
        const fromNode = TRANSIT_NODE_BY_ID[leg.fromNodeId];
        const toNode = TRANSIT_NODE_BY_ID[leg.toNodeId];
        if (leg.fromCoord) {
          pushPoint(leg.fromCoord[0], leg.fromCoord[1], resolveLegEndpointName(leg.fromNodeId, leg.fromLabel, lang));
        } else if (fromNode) {
          pushPoint(fromNode.lat, fromNode.lon, resolveLegEndpointName(leg.fromNodeId, leg.fromLabel, lang));
        }
        if (leg.toCoord) {
          pushPoint(leg.toCoord[0], leg.toCoord[1], resolveLegEndpointName(leg.toNodeId, leg.toLabel, lang));
        } else if (toNode) {
          pushPoint(toNode.lat, toNode.lon, resolveLegEndpointName(leg.toNodeId, leg.toLabel, lang));
        }
      }

      if (waypoints.length === 0) return;

      // Rota koridoru: gerçek durak düğümlerinin koordinatlarından oluşan çizgi
      // (üzerinden geçilen noktalar gerçek, uydurma ek yok). Hassas yol geometrisi
      // Özel Araç / Yürüyüş modunda handleOsrmPlan'de hesaplanır.
      const line: GeoJSON.Feature<GeoJSON.LineString> = {
        type: "Feature",
        properties: {},
        geometry: { type: "LineString", coordinates: waypoints.map((w) => [w.lon, w.lat]) },
      };
      setRouteLine(line);

      const markers: MapMarker[] = waypoints.map((w, i) => ({
        id: `wp-${i}`,
        lat: w.lat,
        lon: w.lon,
        label: w.label,
        kind: i === 0 ? "route-origin" : i === waypoints.length - 1 ? "route-destination" : undefined,
        pinned: i === 0 || i === waypoints.length - 1,
      }));
      setRouteMarkers(markers);

      // Koridoru görünümüne yakınlaştır.
      const mapLibre = mapLibreRef.current;
      if (mapLibre && waypoints.length >= 2) {
        const lats = waypoints.map((w) => w.lat);
        const lons = waypoints.map((w) => w.lon);
        mapLibre.fitBounds(
          [
            [Math.min(...lons), Math.min(...lats)],
            [Math.max(...lons), Math.max(...lats)],
          ],
          { padding: 40, duration: 700 }
        );
      }
    },
    [lang]
  );

  const resolveDepartDate = useCallback((): Date => {
    const now = istanbulNow(); // Istanbul (Europe/Istanbul) time, not system-local
    if (!departTimeInput) return new Date(now.getTime());
    const match = /^(\d{1,2}):(\d{2})$/.exec(departTimeInput.trim());
    if (!match) return new Date(now.getTime());
    const d = istanbulNow();
    d.setHours(Number(match[1]), Number(match[2]), 0, 0); // set in Istanbul time
    return new Date(d.getTime());
  }, [departTimeInput]);

  const executePlan = useCallback(
    async (origin: GeoPlace, dest: GeoPlace, mode: TravelMode) => {
      if (!origin || !dest || origin.id === dest.id) return;

      // Cancel any in-flight request from a previous, now-stale plan invocation.
      abortCurrent();
      const seq = ++planSeqRef.current;
      const controller = new AbortController();
      abortRef.current = controller;

      hasPlannedRef.current = true;
      setLoading(true);
      setGeoNotice(null);
      setStays([]);

      try {
        const disruptions = await fetchTransitDisruptions();
        if (seq !== planSeqRef.current) return;

        const result = planPlaceRoute({
          fromPlace: origin,
          toPlace: dest,
          departAt: resolveDepartDate(),
          disruptions,
          travelMode: mode,
        });
        if (seq !== planSeqRef.current) return;

        setPlan(result);
        if (seq !== planSeqRef.current) return;

        if (result.found) {
          await drawRoute(result);
          if (seq !== planSeqRef.current) return;

          // Gece beklemesi >3 saat ise Overpass API'den 5 km konaklama alternatiflerini çek
          if (result.isOvernightWait) {
            const hubNode = result.waitHubNodeId ? TRANSIT_NODE_BY_ID[result.waitHubNodeId] : undefined;
            const stayLat = hubNode?.lat ?? origin.lat;
            const stayLon = hubNode?.lon ?? origin.lon;
            setStaysLoading(true);
            try {
              const foundStays = await fetchNearbyAccommodations(
                stayLat,
                stayLon,
                hubNode?.id,
                (url, opts) => globalThis.fetch(url, { ...opts, signal: controller.signal })
              );
              if (seq !== planSeqRef.current) return;
              setStays(foundStays);
            } catch {
              // Overpass konaklama araması başarısız olursa rota sonucunu bozma
              if (seq === planSeqRef.current) {
                setStays([]);
              }
            } finally {
              setStaysLoading(false);
            }
          }
        }
      } catch {
        // İptal edilmemiş gerçek bir hata oluştuysa kullanıcıya net bildirim göster.
        if (seq === planSeqRef.current && !controller.signal.aborted) {
          setGeoNotice(
            tr(
              "Route could not be calculated right now; please check your connection and try again.",
              "Rota şu an hesaplanamadı; lütfen bağlantınızı kontrol edip tekrar deneyin."
            )
          );
        }
        return;
      } finally {
        if (seq === planSeqRef.current) {
          abortRef.current = null;
          setLoading(false);
        }
      }
    },
    [abortCurrent, drawRoute, resolveDepartDate, tr]
  );

  const handleOsrmPlan = useCallback(
    async (origin: GeoPlace, dest: GeoPlace, osrmMode: "driving" | "foot" = "driving") => {
      if (!origin || !dest || origin.id === dest.id) return;
      abortCurrent();
      const seq = ++planSeqRef.current;
      setLoading(true);
      setPlan(null);
      try {
        const result = await fetchOsrmRoute(
          { lat: origin.lat, lon: origin.lon },
          { lat: dest.lat, lon: dest.lon },
          osrmMode
        );
        if (seq !== planSeqRef.current) return;
        if (!result) {
          setGeoNotice(
            tr("OSRM veri alınamadı; lütfen tekrar deneyin.", "OSRM veri alınamadı; lütfen tekrar deneyin.")
          );
          return;
        }
        setOsrmRoute(result);
        // Gerçek rota geometrisini haritaya çiz (MapLibre)
        const coords: [number, number][] = result.geometry.map(([lon, lat]) => [lon, lat]);
        if (coords.length >= 2) {
          const line: GeoJSON.Feature<GeoJSON.LineString> = {
            type: "Feature",
            properties: {},
            geometry: { type: "LineString", coordinates: coords },
          };
          setRouteLine(line);
          setRouteMarkers([
            { id: "osrm-origin", lat: origin.lat, lon: origin.lon, label: tr(origin.nameEn, origin.name), kind: "route-origin", pinned: true },
            { id: "osrm-dest", lat: dest.lat, lon: dest.lon, label: tr(dest.nameEn, dest.name), kind: "route-destination", pinned: true },
          ]);
          const mapLibre = mapLibreRef.current;
          if (mapLibre) {
            const lats = coords.map((c) => c[1]);
            const lons = coords.map((c) => c[0]);
            mapLibre.fitBounds(
              [[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]],
              { padding: 40, duration: 700 }
            );
          }
        }
      } finally {
        if (seq === planSeqRef.current) setLoading(false);
      }
    },
    [tr, abortCurrent]
  );

  const handlePlan = useCallback(() => {
    if (travelMode === "driving" || travelMode === "walk") {
      void handleOsrmPlan(
        fromPlace,
        toPlace,
        travelMode === "walk" ? "foot" : "driving"
      );
      return;
    }
    void executePlan(fromPlace, toPlace, travelMode);
  }, [executePlan, fromPlace, toPlace, travelMode, handleOsrmPlan]);



  const handleSwap = useCallback(() => {
    setFromPlace(toPlace);
    setToPlace(fromPlace);
  }, [fromPlace, toPlace]);

  const useMyLocation = useCallback(() => {
    setGeoNotice(null);
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setGeoNotice(tr("Location not available on this device.", "Bu cihazda konum kullanılamıyor."));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = pos.coords.latitude;
        const lon = pos.coords.longitude;
        // Kullanıcının GPS konumu başlangıç noktası olarak kullanılır (street-level origin)
        setFromPlace({
          id: `gps-${lat.toFixed(3)}-${lon.toFixed(3)}`,
          name: "Konumum (GPS)",
          nameEn: "My Location (GPS)",
          lat,
          lon,
          source: "offline",
          kind: "poi",
          province: "Muğla",
        });
        setGeoNotice(
          tr(
            "Origin set to your current location.",
            "Başlangıç konumunuza alındı (GPS)."
          )
        );
      },
      () =>
        setGeoNotice(
          tr("Location permission denied or unavailable.", "Konum izni verilmedi veya kullanılamıyor.")
        ),
      { timeout: 8000, maximumAge: 0 }
    );
  }, [tr]);

  const uniqueWarnings = useMemo(
    () => (plan ? deduplicateDisruptions(plan.warnings) : []),
    [plan]
  );

  // Planlan OD için otomatik keşfedilen transfer alternatifleri (top 3).
  // transfer alternatifleri yalnızca transit modunda anlamlıdır.
  const transferOptions = useMemo<TransferRouteOption[]>(() => {
    if (!plan || !plan.found || plan.travelMode !== "transit") return [];
    if (!plan.fromNodeId || !plan.toNodeId) return [];
    return discoverTransferRoutes({
      origin: plan.fromNodeId,
      destination: plan.toNodeId,
      limit: 3,
    });
  }, [plan]);

  // Her transit bacağı için doğrulanmış MUTTAŞ hat eşleşmesi (bacağe özel).
  const now = istanbulNow();
  const legVerifiedMap = useMemo(() => {
    const map = new Map<string, LegVerifiedMatch | null>();
    if (!plan || !plan.found || plan.travelMode !== "transit") return map;
    plan.legs.forEach((leg, idx) => {
      const fromName = resolveLegEndpointName(leg.fromNodeId, leg.fromLabel, lang);
      const toName = resolveLegEndpointName(leg.toNodeId, leg.toLabel, lang);
      const key = `${leg.fromNodeId}-${leg.toNodeId}-${idx}`;
      map.set(key, findVerifiedLineForLeg(fromName, toName, verifiedLines, now));
    });
    return map;
  }, [plan, verifiedLines, lang, now]);

  const fromName = lang === "en" ? fromPlace.nameEn : fromPlace.name;
  const toName = lang === "en" ? toPlace.nameEn : toPlace.name;

  return (
    <DashboardPanel
      title={tr("Route Planner", "Rota Planlayıcı")}
      subtitle={tr("Multimodal · bus · ferry · last-mile", "Multimodal · otobüs · feribot · son mil")}
      icon={<Route size={14} />}
      badge={tr("LIVE GRAPH", "CANLI GRAFİK")}
      badgeVariant="info"
      helpText={tr(
        "Time-dependent shortest path over the official MUTTAŞ + ferry network. Supports neighborhoods, marinas, external entry gates and overnight fallback.",
        "Resmî MUTTAŞ + feribot ağı üzerinde zaman-bağımlı en kısa yol. Mahalleler, marinalar, il dışı giriş kapıları ve gece ilk sefer yedeği desteklenir."
      )}
    >
      {/* Ulaşım modu & kalkış saati şeridi */}
      <div className="flex items-center justify-between gap-2 flex-wrap mb-2">
        <div className="inline-flex rounded border border-border overflow-hidden text-[10px] font-mono" role="group" aria-label={tr("Travel mode", "Ulaşım modu")}>
          <button
            type="button"
            data-testid="mode-transit"
            onClick={() => setTravelMode("transit")}
            className={`px-2.5 py-1 flex items-center gap-1 transition-colors ${
              travelMode === "transit"
                ? "bg-primary/20 text-primary font-semibold"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Bus size={11} /> {tr("Public Transit", "Toplu Taşıma")}
          </button>
          <button
            type="button"
            data-testid="mode-driving"
            onClick={() => setTravelMode("driving")}
            className={`px-2.5 py-1 flex items-center gap-1 border-l border-border transition-colors ${
              travelMode === "driving"
                ? "bg-primary/20 text-primary font-semibold"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Car size={11} /> {tr("Private Car", "Özel Araç")}
          </button>
          <button
            type="button"
            data-testid="mode-walk"
            onClick={() => setTravelMode("walk")}
            className={`px-2.5 py-1 flex items-center gap-1 border-l border-border transition-colors ${
              travelMode === "walk"
                ? "bg-primary/20 text-primary font-semibold"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Footprints size={11} /> {tr("Walking", "Yürüyüş")}
          </button>
        </div>

        <label className="inline-flex items-center gap-1.5 text-[9px] font-mono text-muted-foreground">
          <Clock size={10} />
          <span>{tr("Departure", "Kalkış")}:</span>
          <select
            aria-label={tr("Departure hour (24-hour)", "Kalkış saati (24 saat)")}
            value={departHour}
            onChange={(e) => setDepartTimeInput(`${e.target.value}:${departMinute}`)}
            className="rounded border border-border bg-background/60 px-1 py-0.5 text-[10px] font-mono text-foreground"
          >
            {Array.from({ length: 24 }, (_, h) => (
              <option key={h} value={String(h).padStart(2, "0")}>
                {String(h).padStart(2, "0")}
              </option>
            ))}
          </select>
          <span aria-hidden="true">:</span>
          <select
            aria-label={tr("Departure minute (24-hour)", "Kalkış dakikası (24 saat)")}
            value={departMinute}
            onChange={(e) => setDepartTimeInput(`${departHour}:${e.target.value}`)}
            className="rounded border border-border bg-background/60 px-1 py-0.5 text-[10px] font-mono text-foreground"
          >
            {Array.from({ length: 60 }, (_, m) => {
              const value = String(m).padStart(2, "0");
              return (
                <option key={value} value={value}>
                  {value}
                </option>
              );
            })}
          </select>
          {departTimeInput && (
            <button
              type="button"
              onClick={() => setDepartTimeInput("")}
              aria-label={tr("Clear departure time", "Kalkış saatini temizle")}
              className="text-muted-foreground hover:text-foreground"
            >
              ×
            </button>
          )}
        </label>
      </div>

      {/* Girdi satırı */}
      <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto_1fr_auto] gap-2 mb-2">
        <div className="flex items-start gap-1.5">
          <PlacePicker
            label={tr("From", "Nereden")}
            placeholder={tr("District, neighborhood, Didim, Izmir…", "İlçe, mahalle, marina, Didim, İzmir…")}
            value={fromPlace}
            onChange={(p) => {
              setFromPlace(p);
              // Kullanıcı girdiyi değiştirdiğinde önceki rotayı hemen temizle
              setPlan(null);
              setOsrmRoute(null);
            }}
            lang={lang}
            testId="transit-from"
          />
          <button
            type="button"
            onClick={useMyLocation}
            aria-label={tr("Use my location", "Konumumu kullan")}
            title={tr("Use my location", "Konumumu kullan")}
            data-testid="use-my-location-origin"
            className="h-[34px] px-2 rounded border border-border text-muted-foreground hover:text-foreground hover:bg-muted/40"
          >
            <LocateFixed size={14} />
          </button>
        </div>
        <div className="flex items-end justify-center">
          <button
            type="button"
            onClick={handleSwap}
            aria-label={tr("Swap origin and destination", "Nereden / Nereye değiştir")}
            title={tr("Swap", "Değiştir")}
            className="h-[34px] px-2 rounded border border-border text-muted-foreground hover:text-foreground hover:bg-muted/40"
          >
            <ArrowRightLeft size={12} />
          </button>
        </div>
        <PlacePicker
          label={tr("To", "Nereye")}
          placeholder={tr("District, neighborhood, pier…", "İlçe, mahalle, iskele…")}
          value={toPlace}
          onChange={(p) => {
            setToPlace(p);
            // Kullanıcı girdiyi değiştirdiğinde önceki rotayı hemen temizle
            setPlan(null);
            setOsrmRoute(null);
          }}
          lang={lang}
          testId="transit-to"
        />
        <div className="flex items-end gap-1.5">
          <button
            type="button"
            data-testid="transit-plan-btn"
            onClick={handlePlan}
            disabled={loading || fromPlace.id === toPlace.id}
            className="h-[34px] px-3 rounded bg-primary/20 text-primary border border-primary/30 text-[11px] font-mono font-semibold hover:bg-primary/30 disabled:opacity-50 flex items-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            {loading ? <Loader2 size={12} className="animate-spin" /> : <Navigation size={12} />}
            {tr("Plan", "Planla")}
          </button>
        </div>
      </div>

      {geoNotice && (
        <p className="text-[9px] font-mono text-primary/80 mb-2 flex items-center gap-1">
          <LocateFixed size={10} /> {geoNotice}
        </p>
      )}

      {/* Harita + isteğe bağlı ısı haritası kontrolü */}
      <div className="relative w-full mb-2" data-testid="route-map" aria-label={tr("Route map", "Rota haritası")}>
        <MapErrorBoundary>
          <MapLibreMap
            ref={mapLibreRef}
            className="h-[220px] w-full rounded"
            height="220px"
            width="100%"
            initialCenter={[28.3636, 37.2153]}
            initialZoom={9}
            districts={MUGLA_DISTRICTS_GEOJSON.features}
            routeLine={routeLine}
            markers={routeMarkers}
            onLoad={handleMapLoad}
            showControls
          />
        </MapErrorBoundary>
        <div className="absolute top-2 right-2 z-[500]">
          <HeatmapToggleButton
            enabled={showHeatmap}
            onToggle={() => setShowHeatmap((prev) => !prev)}
            pointCount={heatmapPoints.length}
          />
        </div>
      </div>

      {/* Özet + zaman çizelgesi */}
      {plan && !plan.found && (
        <p className="text-[10px] font-mono text-warning flex items-center gap-1.5 py-2">
          <AlertTriangle size={12} /> {plan.reason ?? tr("No route found.", "Rota bulunamadı.")}
        </p>
      )}

      {plan && plan.found && (
        <div className="space-y-2.5">
          <div className="flex items-center gap-3 flex-wrap text-[10px] font-mono">
            <span className="text-foreground/85 flex items-center gap-1">
              <MapPin size={11} className="text-muted-foreground" />
              {fromName} → {toName}
            </span>
            <span className="flex items-center gap-1 text-primary font-semibold">
              <Clock size={11} /> {formatDurationTR(plan.totalDurationMin, lang === "en" ? "en" : "tr")}
            </span>
            {plan.legs.length > 0 && (
              <span className="flex items-center gap-1 text-muted-foreground">
                {plan.nextDayDeparture ? `${tr("Tomorrow", "Yarın")} ` : ""}
                {formatIstanbulTimeFromIso(plan.departAtIso, plan.legs[0].departMinAbs)} →{" "}
                {formatIstanbulTimeFromIso(
                  plan.departAtIso,
                  plan.legs[plan.legs.length - 1].arriveMinAbs
                )}
              </span>
            )}
            {plan.totalWaitMin > 0 && (
              <span className="text-muted-foreground">
                {tr("wait", "bekleme")} {formatDurationTR(plan.totalWaitMin, lang === "en" ? "en" : "tr")}
              </span>
            )}
          </div>

          {/* Doğrulanmış canlı MUTTAŞ hat kodu yoksa bilgi notu + ulasim linki (tam rota) */}
          {travelMode === "transit" &&
            plan.found &&
            plan.legs.length > 0 &&
            plan.legs.every(
              (leg, idx) =>
                !legVerifiedMap.get(`${leg.fromNodeId}-${leg.toNodeId}-${idx}`)
            ) && (
            <p
              data-testid="no-verified-line-code"
              className="text-[10px] font-mono text-warning flex items-center gap-1.5 py-1"
            >
              <AlertTriangle size={11} className="shrink-0" />
              <span>
                Bu güzergâbın hiçbir bacağı için doğrulanmış MUTTAŞ hat kodu bulunamadı ·{" "}
                <a
                  href="https://ulasim.muttas.com.tr"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-accent hover:underline"
                >
                  ulasim.muttas.com.tr
                </a>
              </span>
            </p>
          )}

          {/* Ertesi gün ilk sefer bilgilendirmesi */}
          {plan.nextDayDeparture && (
            <div
              data-testid="overnight-first-departure-banner"
              className="rounded border border-primary/30 bg-primary/10 px-2.5 py-1.5 text-[10px] font-mono text-foreground/90 flex items-start gap-1.5"
            >
              <Moon size={12} className="text-primary mt-0.5 shrink-0" />
              <span>
                {tr(
                  `Night hours: regular departures resume tomorrow morning at ${formatIstanbulTimeFromIso(plan.departAtIso, plan.legs[0]?.departMinAbs ?? 0)}.`,
                  `Gece saatleri nedeniyle toplu taşıma seferi yarın sabah ilk sefer (${formatIstanbulTimeFromIso(plan.departAtIso, plan.legs[0]?.departMinAbs ?? 0)}) üzerinden planlandı.`
                )}
              </span>
            </div>
          )}

          {/* Dikey zaman çizelgesi */}
          <ol className="relative border-l border-border/60 ml-2 pl-4 space-y-2">
            {plan.legs.map((leg, idx) => (
              <TimelineLeg
                key={`${leg.fromNodeId}-${leg.toNodeId}-${idx}`}
                leg={leg}
                baseIso={plan.departAtIso}
                lang={lang}
                isSade={isSade}
                tr={tr}
                verified={legVerifiedMap.get(`${leg.fromNodeId}-${leg.toNodeId}-${idx}`) ?? null}
              />
            ))}
          </ol>

          {/* Otomatik keşfedilen transfer alternatifleri (adım ayrıştırılmış) */}
          {transferOptions.length > 0 && (
            <div
              data-testid="transfer-alternatives"
              className="rounded border border-border/70 bg-muted/20 p-2.5 space-y-1.5 text-[10px] font-mono"
            >
              <div className="font-semibold text-foreground flex items-center gap-1.5">
                <ArrowRightLeft size={12} className="text-primary" />
                <span>{tr("Auto-discovered transfer alternatives", "Otomatik keşfedilen transfer alternatifleri")}</span>
              </div>
              <ol className="space-y-1">
                {transferOptions.map((o, idx) => (
                  <li
                    key={o.id}
                    data-testid="transfer-alternative"
                    className="text-foreground/90"
                  >
                    <span className="text-muted-foreground">{idx + 1}.</span>{" "}
                    {formatTransferAlternative(o, lang)}
                  </li>
                ))}
              </ol>
              <p className="text-[8px] text-muted-foreground leading-relaxed">
                {tr(
                  "Alternatives are ranked by ride time plus transfer penalty; airport shuttles get a suitability bonus.",
                  "Adaylar toplam yol süresi + aktarma cezasına göre sıralanır; havalimanı shuttle'u uygunluk bonusu alır."
                )}
              </p>
            </div>
          )}

          {/* İkincil Taksi / Özel Transfer Tahmin Kartı (Muğla UKOME tarifesi) */}
          <div
            data-testid="taxi-estimate-card"
            className="rounded border border-border/70 bg-muted/20 p-2.5 flex items-center justify-between gap-2 flex-wrap text-[10px] font-mono"
          >
            <div className="space-y-0.5">
              <div className="font-semibold text-foreground flex items-center gap-1.5">
                <Car size={12} className="text-amber-400" />
                <span>{tr("Taxi / Private Transfer Estimate", "Taksi / Özel Transfer Tahmini")}</span>
              </div>
              <div className="text-[9px] text-muted-foreground">
                {lang === "en" ? plan.taxiEstimate.tariffNoteEn : plan.taxiEstimate.tariffNote} · ~
                {plan.taxiEstimate.distanceKm} km · ~
                {formatDurationTR(plan.taxiEstimate.durationMin, lang === "en" ? "en" : "tr")}
              </div>
            </div>
            <div className="text-right">
              <div className="text-[11px] font-bold text-amber-400">
                {plan.taxiEstimate.minFareTRY.toLocaleString("tr-TR")}–
                {plan.taxiEstimate.maxFareTRY.toLocaleString("tr-TR")} ₺
              </div>
              <div className="text-[8px] text-muted-foreground">
                {tr("24/7 direct option", "7/24 doğrudan seçenek")}
              </div>
            </div>
          </div>

          {/* Gece Beklemesi (>3 saat, 22:30–05:30) → Yakın Konaklama Alternatifleri */}
          {plan.isOvernightWait && (
            <div
              data-testid="overnight-stays-card"
              className="rounded border border-indigo-500/35 bg-indigo-500/10 p-2.5 space-y-2 text-[10px] font-mono"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-indigo-300 flex items-center gap-1.5">
                  <BedDouble size={13} />
                  {tr("Overnight Stay Alternatives (5 km)", "Gece Konaklama Alternatifleri (5 km)")}
                </span>
                {staysLoading && <Loader2 size={11} className="animate-spin text-indigo-300" />}
              </div>
              <p className="text-[9px] text-muted-foreground leading-relaxed">
                {tr(
                  "Overnight transfer wait exceeds 3 hours (22:30–05:30). Bus terminal waiting lounges may have limited facilities overnight.",
                  "Gece bekleme süresi 3 saati aşıyor (22:30–05:30). Otogar/terminal bekleme alanları gece saatlerinde sınırlı olabilir; çevredeki konaklama seçeneklerini değerlendirebilirsiniz."
                )}
              </p>
              {stays.length > 0 && (
                <ul className="space-y-1">
                  {stays.map((stay) => (
                    <li
                      key={stay.id}
                      className="flex items-center justify-between gap-2 text-[10px] text-foreground/90"
                    >
                      <span className="truncate">
                        • {stay.name}{" "}
                        <span className="text-muted-foreground">({stay.distanceKm} km)</span>
                      </span>
                      {isSafeExternalUrl(stay.mapUrl) && (
                        <a
                          href={stay.mapUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-accent hover:underline inline-flex items-center gap-0.5 shrink-0 text-[9px]"
                        >
                          {stay.source === "overpass" ? "OSM" : tr("Ref", "Ref")}{" "}
                          <ExternalLink size={9} />
                        </a>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {/* Canlı uyarılar (resmî kaynak bağlantılı) */}
          {uniqueWarnings.length > 0 && (
            <div
              data-testid="live-warnings-box"
              className="rounded border border-warning/30 bg-warning/5 p-2 space-y-1"
            >
              <p className="text-[9px] font-mono uppercase tracking-wider text-warning flex items-center gap-1">
                <AlertTriangle size={10} /> {tr("Live advisories", "Canlı uyarılar")}
              </p>
              {uniqueWarnings.map((w) => (
                <div key={w.id} className="text-[10px] font-mono text-foreground/80 flex items-start gap-1">
                  <span className="flex-1">{w.message}</span>
                  {isSafeExternalUrl(w.sourceUrl) && (
                    <a
                      href={w.sourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-accent hover:underline inline-flex items-center gap-0.5 shrink-0"
                    >
                      {w.source} <ExternalLink size={9} />
                    </a>
                  )}
                </div>
              ))}
            </div>
          )}

          <p className="text-[8px] font-mono text-muted-foreground leading-relaxed">
            {tr(
              "Official timetable reference (MUTTAŞ / operator). Live traffic delay capped at +40%. No real-time bus GPS is fabricated.",
              "Resmî tarife referansı (MUTTAŞ / operatör). Canlı trafik gecikmesi en fazla +%40 ile sınırlandırılır. Uydurma otobüs GPS'i gösterilmez."
            )}
          </p>
        </div>
      )}

      {osrmRoute && (
        <div data-testid="osrm-route-summary" className="space-y-2.5">
          <div className="flex items-center gap-2 flex-wrap text-[10px] font-mono">
            <span className="flex items-center gap-1 text-primary font-semibold">
              <Clock size={11} />
              {formatDurationTR(osrmRoute.durationMin, lang === "en" ? "en" : "tr")} ·{" "}
              {osrmRoute.distanceKm.toFixed(1)} km —{" "}
              <b>OSRM Açık Harita Tahmini</b>
            </span>
          </div>
          <ol className="space-y-1">
            {osrmRoute.steps.map((step, idx) => (
              <li
                key={idx}
                className="text-[10px] font-mono text-foreground/90 flex items-start gap-1.5 flex-wrap"
              >
                <span className="shrink-0">{idx + 1}.</span>
                <span className="flex-1">{step.maneuver}{step.street ? ` · ${step.street}` : ""}</span>
                <span className="text-muted-foreground">
                  {step.distanceKm.toFixed(1)} km · {formatDurationTR(step.durationMin, lang === "en" ? "en" : "tr")}
                </span>
              </li>
            ))}
          </ol>
        </div>
      )}

      {!plan && (
        <p className="text-[10px] font-mono text-muted-foreground flex items-center gap-1.5">
          <Flag size={11} />
          {tr(
            "Pick an origin and destination (districts, neighborhoods, marinas or external cities like Didim/Izmir) and press Plan.",
            "Başlangıç ve varış seçin (ilçe, mahalle, marina veya Didim/İzmir gibi il dışı şehirler), ardından Planla'ya basın."
          )}
        </p>
      )}
    </DashboardPanel>
  );
};

const TimelineLeg = ({
  leg,
  baseIso,
  lang,
  isSade,
  tr,
  verified,
}: {
  leg: RouteLeg;
  baseIso: string;
  lang: Lang;
  isSade: boolean;
  tr: (en: string, trText: string) => string;
  verified: LegVerifiedMatch | null;
}) => {
  const meta = MODE_META[leg.mode];
  const Icon = meta.Icon;
  const fromTitle = resolveLegEndpointName(leg.fromNodeId, leg.fromLabel, lang);
  const toTitle = resolveLegEndpointName(leg.toNodeId, leg.toLabel, lang);
  const uniqueNotes = deduplicateWarningStrings(leg.disruptionNotes);

  return (
    <li className="relative">
      <span className="absolute -left-[22px] top-1 w-3.5 h-3.5 rounded-full bg-background border-2 border-primary flex items-center justify-center">
        <Icon size={8} className="text-primary" />
      </span>
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-[11px] font-mono font-semibold text-foreground">
          {lang === "en" ? meta.en : meta.tr}
        </span>
        <span className="text-[10px] font-mono text-muted-foreground">
          {fromTitle} → {toTitle}
        </span>
      </div>
      <div className="text-[9px] font-mono text-muted-foreground mt-0.5 flex items-center gap-2 flex-wrap">
        <span>
          {formatIstanbulTimeFromIso(baseIso, leg.departMinAbs)} →{" "}
          {formatIstanbulTimeFromIso(baseIso, leg.arriveMinAbs)}
        </span>
        <span>{formatDurationTR(leg.durationMin, lang === "en" ? "en" : "tr")}</span>
        {leg.waitMin > 0 && (
          <span className="text-muted-foreground/80">
            {tr("wait", "bekleme")} {formatDurationTR(leg.waitMin, lang === "en" ? "en" : "tr")}
          </span>
        )}
        {!isSade && leg.operator && <span className="truncate">{leg.operator}</span>}
        {!isSade && isSafeExternalUrl(leg.url) && (
          <a
            href={leg.url}
            target="_blank"
            rel="noopener noreferrer"
            className="text-accent hover:underline inline-flex items-center gap-0.5"
          >
            {tr("timetable", "tarife")} <ExternalLink size={8} />
          </a>
        )}
      </div>
      {uniqueNotes.length > 0 && (
        <div className="text-[9px] font-mono text-warning/90 mt-0.5 space-y-0.5">
          {uniqueNotes.map((note, i) => (
            <div key={i} className="flex items-start gap-1">
              <AlertTriangle size={9} className="mt-0.5 shrink-0" />
              <span>{note}</span>
            </div>
          ))}
        </div>
      )}

      {/* Bacağe özel doğrulama durumu: doğrulanmamışsa bacağe özel uyarı (tam rota uyarısı değil) */}
      {!verified && !isSade && (
        <div className="text-[9px] font-mono text-warning/90 mt-0.5 flex items-start gap-1">
          <AlertTriangle size={9} className="mt-0.5 shrink-0" />
          <span>
            Bu bacağı için doğrulanmış MUTTAŞ hat kodu bulunamadı ·{" "}
            <a
              href="https://ulasim.muttas.com.tr"
              target="_blank"
              rel="noopener noreferrer"
              className="text-accent hover:underline"
            >
              ulasim.muttas.com.tr
            </a>
          </span>
        </div>
      )}

      {/* Doğrulanmış hat bacağı ayrıntısı (takvim akordiyonu, ÖTT rozeti, gerişsayım, duraklar, canlı araç bağlantısı) */}
      {verified && !isSade && (
        <details className="mt-1 rounded border border-border/60 bg-muted/30 text-[9px] font-mono group">
          <summary className="list-none cursor-pointer py-1 px-2 flex items-center justify-between gap-2 select-none hover:bg-muted/50 rounded">
            <span className="flex items-center gap-1.5">
              {verified.isOtt ? (
                <span className="inline-flex items-center gap-1 rounded bg-amber-500/10 px-1.5 py-0.5 text-amber-700 font-bold border border-amber-200/60">
                  ÖTT
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded bg-primary/10 px-1.5 py-0.5 text-primary font-bold border border-primary/40">
                  MUTTAŞ
                </span>
              )}
              <span className="truncate">{verified.routeName}</span>
              <span className="text-muted-foreground/70">
                {verified.direction === 0 ? "Gidiş" : "Dönüş"} ·
                {verified.dayType === "weekday" ? "Hafta içi" : "Hafta sonu"}
              </span>
            </span>
            <ChevronDown size={10} className="group-open:rotate-180 transition-transform shrink-0" />
          </summary>
          <div className="px-2 pb-1.5 pt-0.5 space-y-1">
            <div className="flex items-center gap-2 text-foreground/90">
              <span>Sonraki kalkış:</span>
              {verified.nextDeparture ? (
                <span className="font-semibold">
                  {verified.nextDeparture.time} ·
                  {verified.nextDeparture.countdownMin === 0
                    ? "şu an"
                    : `${verified.nextDeparture.countdownMin} dakika sonra`}
                </span>
              ) : (
                <span className="text-muted-foreground">bugün için kalkış yok</span>
              )}
            </div>
            <div className="flex items-center gap-2 text-foreground/90">
              <span>Kaynak:</span>
              <a
                href={verified.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-accent hover:underline truncate max-w-[140px]"
                title={verified.sourceUrl}
              >
                {new URL(verified.sourceUrl).pathname}
              </a>
            </div>
            <div className="text-[8px] text-muted-foreground/80">
              Duraklar:{" "}
              {verified.stops.map((s) => s.name).slice(0, 6).join(" → ")}{" "}
              {verified.stops.length > 6 ? ` (+${verified.stops.length - 6})` : ""}
            </div>
            {/* Hafta içi / hafta sonu tarife akordiyonu */}
            <details className="mt-1 rounded border border-border/50 text-[8px]">
              <summary className="list-none cursor-pointer py-0.5 px-1.5 flex items-center justify-between hover:bg-muted/40 rounded select-none">
                <span className="font-medium">Tüm kalkışları (tarife)</span>
                <ChevronRight size={9} className="group-open:rotate-90 transition-transform shrink-0" />
              </summary>
              <div className="px-1.5 pb-1 space-y-0.5">
                {verified.timetable.map((tt) => (
                  <div key={tt.dayType} className="flex items-start gap-1">
                    <span className="text-muted-foreground/70 shrink-0">
                      {tt.dayType === "weekday" ? "Hafta içi:" : "Hafta sonu:"}
                    </span>
                    <span className="truncate text-foreground/80">
                      {tt.departures.length ? tt.departures.join(", ") : "veri yok"}
                    </span>
                  </div>
                ))}
              </div>
            </details>
            <div className="text-[8px] text-muted-foreground mt-0.5">
              Canlı araç konumu bu sayfada çekilmez (CORS yok).{" "}
              <a
                href="https://ulasim.muttas.com.tr/canli-ulasim"
                target="_blank"
                rel="noopener noreferrer"
                className="text-accent hover:underline"
              >
                Canlı araçları göster (MUTTAŞ canlı harita)
              </a>
            </div>
          </div>
        </details>
      )}
    </li>
  );
};

export default MultimodalRoutePlanner;

// Çevrimdışı yedek arama için tüm düğüm listesi (test/introspection için)
export const ALL_TRANSIT_NODES = MUGLA_TRANSIT_NODES;
