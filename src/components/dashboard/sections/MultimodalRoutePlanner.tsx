// src/components/dashboard/sections/MultimodalRoutePlanner.tsx
// Jakdojade tarzı adım adım multimodal rota planlayıcı ("Nereden / Nereye").
//
// • Zaman-bağımlı Dijkstra (muglaTransitGraph) ile otobüs/dolmuş/feribot/karayolu
//   kombinasyonunu OTOMATİK keşfeder. Tek seferlik rota hilesi içermez.
// • Canlı bozulmalar (transitLive → Supabase) kenarları cezalandırır/devre dışı bırakır.
// • ŞEFFAFLILIK: Canlı otobüs GPS'i UYDURULMAZ. Her bacak provenans rozeti taşır
//   ("Resmi Tarife" / "Canlı Uyarı" / "Tahmini Süre").
// • Ham Leaflet + ücretsiz OSRM güzergâh çizimi; çevrimdışı yedek olarak düğüm koordinatları.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { DashboardPanel } from "../DashboardPanel";
import {
  Route,
  MapPin,
  Loader2,
  Navigation,
  Clock,
  Ticket,
  AlertTriangle,
  Bus,
  Ship,
  Car,
  Flag,
  ExternalLink,
  Search,
  LocateFixed,
  Sunrise,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useTranslation } from "@/hooks/useTranslation";
import { useOptionalAccessibility } from "@/contexts/AccessibilityContext";
import {
  MUGLA_TRANSIT_NODES,
  TRANSIT_NODE_BY_ID,
  type TransitNode,
  type TransitMode,
} from "@/utils/muglaTransitData";
import {
  planRoute,
  nearestNode,
  searchTransitNodes,
  formatDurationTR,
  type RoutePlan,
  type RouteLeg,
  type TransitProvenance,
  type TravelMode,
} from "@/utils/muglaTransitGraph";
import { fetchTransitDisruptions } from "@/utils/transitLive";

type Lang = "tr" | "en" | "de";
type TimeChoice = "now" | "tomorrow8" | "custom";

const MODE_META: Record<TransitMode, { tr: string; en: string; Icon: typeof Bus }> = {
  bus: { tr: "Şehirlerarası Otobüs", en: "Intercity Bus", Icon: Bus },
  dolmus: { tr: "Minibüs / Dolmuş", en: "Minibus", Icon: Bus },
  ferry: { tr: "Feribot", en: "Ferry", Icon: Ship },
  road: { tr: "Karayolu", en: "Road", Icon: Car },
};

function provenanceClass(p: TransitProvenance): string {
  switch (p) {
    case "Resmi Tarife":
      return "text-success bg-success/15 border-success/30";
    case "Canlı Uyarı":
      return "text-warning bg-warning/15 border-warning/30";
    default:
      return "text-primary bg-primary/15 border-primary/30";
  }
}

function provenanceLabel(p: TransitProvenance, lang: Lang): string {
  if (lang === "en") {
    if (p === "Resmi Tarife") return "Official Timetable";
    if (p === "Canlı Uyarı") return "Live Advisory";
    return "Estimated Time";
  }
  return p;
}

// ── Kalkış saati yardımcıları (Europe/Istanbul = sabit UTC+3) ────────────────
interface WallParts {
  y: number;
  mo: number;
  d: number;
}

function istanbulTodayParts(): WallParts {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Istanbul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? "0");
  return { y: get("year"), mo: get("month"), d: get("day") };
}

/** İstanbul duvar saatini UTC Date'e çevirir (İstanbul sabit UTC+3). */
function istanbulWallToDate(y: number, mo: number, d: number, h: number, mi: number): Date {
  return new Date(Date.UTC(y, mo - 1, d, h - 3, mi, 0, 0));
}

/** datetime-local girdisi için "YYYY-MM-DDTHH:MM" (İstanbul duvar saati). */
function istanbulInputValue(offsetDays: number, hour: number, minute: number): string {
  const { y, mo, d } = istanbulTodayParts();
  const base = new Date(Date.UTC(y, mo - 1, d + offsetDays, hour, minute));
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${base.getUTCFullYear()}-${pad(base.getUTCMonth() + 1)}-${pad(base.getUTCDate())}T${pad(
    base.getUTCHours()
  )}:${pad(base.getUTCMinutes())}`;
}

/** "YYYY-MM-DDTHH:MM" (İstanbul duvar saati) → Date; geçersizse null. */
function parseIstanbulInput(value: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value);
  if (!m) return null;
  return istanbulWallToDate(Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5]));
}

interface CandidateNode {
  id: string;
  name: string;
  nameEn: string;
  lat: number;
  lon: number;
  source: "graph" | "nominatim";
}

/**
 * Sınırlandırılmış Muğla Nominatim araması (yalnızca Muğla viewbox). Ağ
 * erişilemezse çevrimdışı grafik düğüm aramasına düşer — teknik hata gösterilmez.
 */
async function searchNominatim(query: string, signal: AbortSignal): Promise<CandidateNode[]> {
  const url = new URL("https://nominatim.openstreetmap.org/search");
  url.searchParams.set("q", query);
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("limit", "6");
  url.searchParams.set("countrycodes", "tr");
  url.searchParams.set("viewbox", "27.0,36.3,29.5,37.6"); // Muğla sınırları
  url.searchParams.set("bounded", "1");
  const resp = await fetch(url.toString(), {
    signal,
    headers: { Accept: "application/json" },
  });
  if (!resp.ok) return [];
  const json = (await resp.json()) as unknown;
  if (!Array.isArray(json)) return [];
  return json
    .map((raw): CandidateNode | null => {
      const item = raw as Record<string, unknown>;
      const lat = Number(item.lat);
      const lon = Number(item.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
      const name = String(item.display_name ?? "").split(",")[0] || String(item.name ?? "Konum");
      return {
        id: `nominatim-${String(item.place_id ?? `${lat},${lon}`)}`,
        name,
        nameEn: name,
        lat,
        lon,
        source: "nominatim" as const,
      };
    })
    .filter((v): v is CandidateNode => v !== null);
}

const NodePicker = ({
  label,
  placeholder,
  value,
  onChange,
  lang,
  testId,
}: {
  label: string;
  placeholder: string;
  value: string;
  onChange: (nodeId: string, label?: string) => void;
  lang: Lang;
  testId: string;
}) => {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [remote, setRemote] = useState<CandidateNode[]>([]);
  const containerRef = useRef<HTMLDivElement>(null);
  const selected = value ? TRANSIT_NODE_BY_ID[value] : null;

  const local = useMemo<CandidateNode[]>(
    () =>
      searchTransitNodes(query, 8).map((n) => ({
        id: n.id,
        name: n.name,
        nameEn: n.nameEn,
        lat: n.lat,
        lon: n.lon,
        source: "graph" as const,
      })),
    [query]
  );

  // Sınırlandırılmış uzak arama (debounce 600ms, hata olursa sessizce yerelden devam)
  useEffect(() => {
    if (query.trim().length < 3) {
      setRemote([]);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const results = await searchNominatim(query, controller.signal);
        setRemote(results);
      } catch {
        setRemote([]);
      }
    }, 600);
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

  const merged = useMemo<CandidateNode[]>(() => {
    const byId = new Map<string, CandidateNode>();
    for (const n of local) byId.set(n.id, n);
    for (const n of remote) if (!byId.has(n.id)) byId.set(n.id, n);
    return Array.from(byId.values()).slice(0, 10);
  }, [local, remote]);

  const displayName = selected ? (lang === "en" ? selected.nameEn : selected.name) : "";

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
        <div className="absolute z-[1200] mt-1 w-full max-h-56 overflow-y-auto rounded border border-border bg-popover shadow-lg">
          {merged.map((n) => (
            <button
              key={n.id}
              type="button"
              onClick={() => {
                // Nominatim sonucu grafik düğümüne en yakın noktaya oturtulur
                const nodeId =
                  n.source === "graph" ? n.id : nearestNode(n.lat, n.lon).id;
                onChange(nodeId, lang === "en" ? n.nameEn : n.name);
                setOpen(false);
                setQuery("");
              }}
              className="w-full text-left px-2 py-1.5 text-[11px] font-mono hover:bg-muted/50 text-foreground/90 flex items-center gap-1.5"
            >
              <MapPin size={10} className="text-primary shrink-0" />
              <span className="truncate">{lang === "en" ? n.nameEn : n.name}</span>
              <span className="ml-auto text-[8px] text-muted-foreground shrink-0">
                {n.source === "nominatim" ? "OSM" : TRANSIT_NODE_BY_ID[n.id]?.type === "district" ? "İlçe" : "Transit"}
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

  const [fromId, setFromId] = useState("mentese");
  const [toId, setToId] = useState("fethiye");
  const [travelMode, setTravelMode] = useState<TravelMode>("transit");
  const [timeChoice, setTimeChoice] = useState<TimeChoice>("now");
  const [customTime, setCustomTime] = useState<string>(() => istanbulInputValue(1, 8, 0));
  const [plan, setPlan] = useState<RoutePlan | null>(null);
  const [loading, setLoading] = useState(false);
  const [geoNotice, setGeoNotice] = useState<string | null>(null);

  const mapElRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);

  const tr = useCallback((en: string, trText: string) => (lang === "en" ? en : trText), [lang]);

  const resolveDepartAt = useCallback((): Date => {
    if (timeChoice === "now") return new Date();
    if (timeChoice === "tomorrow8") {
      const { y, mo, d } = istanbulTodayParts();
      return istanbulWallToDate(y, mo, d + 1, 8, 0);
    }
    return parseIstanbulInput(customTime) ?? new Date();
  }, [timeChoice, customTime]);

  // Leaflet haritası (yalnızca bir kez) — ücretsiz OpenStreetMap karoları.
  useEffect(() => {
    if (!mapElRef.current || mapRef.current) return;
    const map = L.map(mapElRef.current, { zoomControl: true, attributionControl: true }).setView(
      [37.0, 28.3],
      8
    );
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> katkıda bulunanlar',
    }).addTo(map);
    layerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
      layerRef.current = null;
    };
  }, []);

  const drawRoute = useCallback(async (result: RoutePlan) => {
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!map || !layer) return;
    layer.clearLayers();

    const waypoints = [
      TRANSIT_NODE_BY_ID[result.fromNodeId],
      ...result.legs.map((l) => TRANSIT_NODE_BY_ID[l.toNodeId]),
    ].filter((n): n is TransitNode => Boolean(n));

    if (waypoints.length === 0) return;

    // Ham düğüm koordinatlarıyla çiz (çevrimdışı güvenli başlangıç)
    let line: [number, number][] = waypoints.map((n) => [n.lat, n.lon]);
    L.polyline(line, { color: "#22d3ee", weight: 4, opacity: 0.85, dashArray: "6 6" }).addTo(layer);

    // Free OSRM ile gerçek güzergâh geometrisini dene (başarısızsa düz çizgi kalır)
    try {
      const coords = waypoints.map((n) => `${n.lon},${n.lat}`).join(";");
      const resp = await fetch(
        `https://router.project-osrm.org/route/v1/driving/${coords}?overview=full&geometries=geojson`
      );
      if (resp.ok) {
        const json = (await resp.json()) as {
          routes?: { geometry?: { coordinates?: [number, number][] } }[];
        };
        const geometry = json.routes?.[0]?.geometry?.coordinates;
        if (Array.isArray(geometry) && geometry.length > 1) {
          layer.clearLayers();
          line = geometry.map(([lon, lat]) => [lat, lon]);
          L.polyline(line, { color: "#22c55e", weight: 4, opacity: 0.9 }).addTo(layer);
        }
      }
    } catch {
      /* OSRM yoksa düz çizgi yeterli */
    }

    waypoints.forEach((n, i) => {
      const isEnd = i === 0 || i === waypoints.length - 1;
      L.circleMarker([n.lat, n.lon], {
        radius: isEnd ? 7 : 5,
        color: isEnd ? "#f59e0b" : "#22d3ee",
        fillColor: isEnd ? "#f59e0b" : "#0f172a",
        fillOpacity: 1,
        weight: 2,
      })
        .bindTooltip(lang === "en" ? n.nameEn : n.name, { direction: "top" })
        .addTo(layer);
    });

    map.fitBounds(L.latLngBounds(line), { padding: [24, 24] });
  }, [lang]);

  const handlePlan = useCallback(async () => {
    if (!fromId || !toId || fromId === toId) return;
    setLoading(true);
    setGeoNotice(null);
    try {
      const disruptions = await fetchTransitDisruptions();
      const result = planRoute({
        fromNodeId: fromId,
        toNodeId: toId,
        departAt: resolveDepartAt(),
        travelMode,
        disruptions,
      });
      setPlan(result);
      if (result.found) await drawRoute(result);
    } finally {
      setLoading(false);
    }
  }, [fromId, toId, travelMode, resolveDepartAt, drawRoute]);

  const useMyLocation = useCallback(() => {
    setGeoNotice(null);
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setGeoNotice(tr("Location not available on this device.", "Bu cihazda konum kullanılamıyor."));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const node = nearestNode(pos.coords.latitude, pos.coords.longitude);
        setFromId(node.id);
        setGeoNotice(
          tr(`Nearest stop: ${node.nameEn}`, `En yakın durak: ${node.name}`)
        );
      },
      () => setGeoNotice(tr("Location permission denied.", "Konum izni verilmedi.")),
      { timeout: 8000 }
    );
  }, [tr]);

  const fromName = TRANSIT_NODE_BY_ID[fromId] ? (lang === "en" ? TRANSIT_NODE_BY_ID[fromId].nameEn : TRANSIT_NODE_BY_ID[fromId].name) : "—";
  const toName = TRANSIT_NODE_BY_ID[toId] ? (lang === "en" ? TRANSIT_NODE_BY_ID[toId].nameEn : TRANSIT_NODE_BY_ID[toId].name) : "—";

  return (
    <DashboardPanel
      title={tr("Route Planner", "Rota Planlayıcı")}
      subtitle={tr(
        "Public transit · bus · minibus · ferry · transfer",
        "Toplu taşıma · otobüs · minibüs · feribot · aktarma"
      )}
      icon={<Route size={14} />}
      badge={tr("LIVE GRAPH", "CANLI GRAFİK")}
      badgeVariant="info"
      helpText={tr(
        "Time-dependent shortest path over the official MUTTAŞ + ferry network. Choose Public Transit (bus/minibus/ferry only) or Car, pick a departure time, and get step-by-step boarding/transfer instructions. No fake bus GPS.",
        "Resmî MUTTAŞ + feribot ağı üzerinde zaman-bağımlı en kısa yol. Toplu Taşıma (yalnızca otobüs/minibüs/feribot) veya Özel Araç seçin, kalkış saati belirleyin ve adım adım biniş/aktarma talimatı alın. Uydurma otobüs GPS'i yoktur."
      )}
    >
      {/* Girdi satırı */}
      <div className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-2 mb-2">
        <NodePicker
          label={tr("From", "Nereden")}
          placeholder={tr("District, airport, pier…", "İlçe, havalimanı, iskele…")}
          value={fromId}
          onChange={setFromId}
          lang={lang}
          testId="transit-from"
        />
        <NodePicker
          label={tr("To", "Nereye")}
          placeholder={tr("District, airport, pier…", "İlçe, havalimanı, iskele…")}
          value={toId}
          onChange={setToId}
          lang={lang}
          testId="transit-to"
        />
        <div className="flex items-end gap-1.5">
          <button
            type="button"
            onClick={useMyLocation}
            aria-label={tr("Use my location", "Konumumu kullan")}
            title={tr("Use my location", "Konumumu kullan")}
            className="h-[34px] px-2 rounded border border-border text-muted-foreground hover:text-foreground hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <LocateFixed size={14} />
          </button>
          <button
            type="button"
            onClick={handlePlan}
            disabled={loading || fromId === toId}
            className="h-[34px] px-3 rounded bg-primary/20 text-primary border border-primary/30 text-[11px] font-mono font-semibold hover:bg-primary/30 disabled:opacity-50 flex items-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            {loading ? <Loader2 size={12} className="animate-spin" /> : <Navigation size={12} />}
            {tr("Plan", "Planla")}
          </button>
        </div>
      </div>

      {/* Mod seçimi (Toplu Taşıma / Özel Araç) + kalkış saati seçici */}
      <div className="flex flex-wrap items-center gap-2 mb-2">
        <div
          className="inline-flex rounded border border-border overflow-hidden"
          role="group"
          aria-label={tr("Travel mode", "Seyahat modu")}
        >
          {([
            { id: "transit" as const, tr: "Toplu Taşıma", en: "Public Transit", Icon: Bus },
            { id: "car" as const, tr: "Özel Araç", en: "Car", Icon: Car },
          ]).map((m) => {
            const active = travelMode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                data-testid={`transit-mode-${m.id}`}
                aria-pressed={active}
                onClick={() => setTravelMode(m.id)}
                className={cn(
                  "h-[30px] px-2.5 text-[10px] font-mono flex items-center gap-1.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                  active ? "bg-primary/25 text-primary" : "text-muted-foreground hover:bg-muted/40"
                )}
              >
                <m.Icon size={12} /> {lang === "en" ? m.en : m.tr}
              </button>
            );
          })}
        </div>

        <div
          className="inline-flex rounded border border-border overflow-hidden"
          role="group"
          aria-label={tr("Departure time", "Kalkış saati")}
        >
          {([
            { id: "now" as const, tr: "Şimdi", en: "Now" },
            { id: "tomorrow8" as const, tr: "Yarın 08:00", en: "Tomorrow 08:00" },
            { id: "custom" as const, tr: "Özel", en: "Custom" },
          ]).map((t) => {
            const active = timeChoice === t.id;
            return (
              <button
                key={t.id}
                type="button"
                data-testid={`transit-time-${t.id}`}
                aria-pressed={active}
                onClick={() => setTimeChoice(t.id)}
                className={cn(
                  "h-[30px] px-2.5 text-[10px] font-mono transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                  active ? "bg-accent/25 text-accent" : "text-muted-foreground hover:bg-muted/40"
                )}
              >
                {lang === "en" ? t.en : t.tr}
              </button>
            );
          })}
        </div>

        {timeChoice === "custom" && (
          <input
            type="datetime-local"
            data-testid="transit-time-custom"
            value={customTime}
            onChange={(e) => setCustomTime(e.target.value)}
            className="h-[30px] px-2 rounded border border-border bg-background/60 text-[10px] font-mono text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
          />
        )}
      </div>

      {geoNotice && (
        <p className="text-[9px] font-mono text-primary/80 mb-2 flex items-center gap-1">
          <LocateFixed size={10} /> {geoNotice}
        </p>
      )}

      {/* Harita — ücretsiz OSM karoları, koyu tema CSS filtresiyle (API anahtarı yok) */}
      <div
        ref={mapElRef}
        className="transit-map-dark w-full rounded border border-border mb-2 overflow-hidden"
        style={{ height: 220, background: "#0f172a" }}
        aria-label={tr("Route map", "Rota haritası")}
      />

      {/* Özet + zaman çizelgesi */}
      {plan && !plan.found && (
        <p className="text-[10px] font-mono text-warning flex items-center gap-1.5 py-2">
          <AlertTriangle size={12} /> {plan.reason ?? tr("No route found.", "Rota bulunamadı.")}
        </p>
      )}

      {plan && plan.found && (
        <div>
          <div className="flex items-center gap-3 flex-wrap mb-2 text-[10px] font-mono">
            <span className="text-foreground/85 flex items-center gap-1">
              <MapPin size={11} className="text-muted-foreground" />
              {fromName} → {toName}
            </span>
            <span className="flex items-center gap-1 text-primary">
              <Clock size={11} /> {formatDurationTR(plan.totalDurationMin, lang === "en" ? "en" : "tr")}
            </span>
            <span className="flex items-center gap-1 text-muted-foreground">
              {plan.legs[0].departClock} → {plan.legs[plan.legs.length - 1].arriveClock}
            </span>
            {plan.totalWaitMin > 0 && (
              <span className="text-muted-foreground">
                {tr("wait", "bekleme")} {formatDurationTR(plan.totalWaitMin, lang === "en" ? "en" : "tr")}
              </span>
            )}
            {plan.totalFareTRY > 0 && (
              <span className="flex items-center gap-1 text-success">
                <Ticket size={11} /> ≈ {plan.totalFareTRY} ₺
              </span>
            )}
          </div>

          {/* Gece/erken arama: ilk sabah seferini vurgula (gece beklemesi süreye eklenmez) */}
          {plan.initialWaitMin >= 60 && plan.firstDepartureClock && (
            <p
              data-testid="transit-first-morning"
              className="mb-2 rounded border border-accent/30 bg-accent/5 px-2 py-1.5 text-[10px] font-mono text-accent flex items-center gap-1.5 flex-wrap"
            >
              <Sunrise size={12} className="shrink-0" />
              <span className="font-semibold">
                {tr("First morning departure", "İlk Sabah Seferi")}: {plan.firstDepartureClock}
              </span>
              <span className="text-muted-foreground">|</span>
              <span>
                {tr("Travel time", "Yolculuk Süresi")}: ~
                {formatDurationTR(plan.totalDurationMin, lang === "en" ? "en" : "tr")}
              </span>
            </p>
          )}

          {/* Dikey zaman çizelgesi */}
          <ol className="relative border-l border-border/60 ml-2 pl-4 space-y-2">
            {plan.legs.map((leg, idx) => (
              <TimelineLeg
                key={`${leg.fromNodeId}-${leg.toNodeId}-${idx}`}
                leg={leg}
                lang={lang}
                isSade={isSade}
                tr={tr}
              />
            ))}
          </ol>

          {/* Rota uyarıları (resmî kaynak bağlantılı) */}
          {plan.warnings.length > 0 && (
            <div className="mt-2 rounded border border-warning/30 bg-warning/5 p-2 space-y-1">
              <p className="text-[9px] font-mono uppercase tracking-wider text-warning flex items-center gap-1">
                <AlertTriangle size={10} /> {tr("Live advisories", "Canlı uyarılar")}
              </p>
              {plan.warnings.map((w) => (
                <div key={w.id} className="text-[10px] font-mono text-foreground/80 flex items-start gap-1">
                  <span className="flex-1">{w.message}</span>
                  {w.sourceUrl && (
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

          <p className="text-[8px] font-mono text-muted-foreground mt-2 leading-relaxed">
            {tr(
              "Official timetable reference (MUTTAŞ / operator). Live advisories from TomTom & press verification. No real-time bus GPS is shown.",
              "Resmî tarife referansı (MUTTAŞ / operatör). Canlı uyarılar TomTom & basın teyidinden. Gerçek zamanlı otobüs GPS'i gösterilmez."
            )}
          </p>
        </div>
      )}

      {!plan && (
        <p className="text-[10px] font-mono text-muted-foreground flex items-center gap-1.5">
          <Flag size={11} />
          {tr(
            "Pick an origin and destination, then press Plan. The engine discovers the optimal bus, minibus, ferry and road combination automatically.",
            "Başlangıç ve varış seçin, ardından Planla'ya basın. Motor en uygun otobüs, minibüs, feribot ve karayolu kombinasyonunu otomatik keşfeder."
          )}
        </p>
      )}
    </DashboardPanel>
  );
};

const TimelineLeg = ({
  leg,
  lang,
  isSade,
  tr,
}: {
  leg: RouteLeg;
  lang: Lang;
  isSade: boolean;
  tr: (en: string, trText: string) => string;
}) => {
  const meta = MODE_META[leg.mode];
  const Icon = meta.Icon;
  return (
    <li className="relative">
      <span className="absolute -left-[22px] top-1 w-3.5 h-3.5 rounded-full bg-background border-2 border-primary flex items-center justify-center">
        <Icon size={8} className="text-primary" />
      </span>
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-[11px] font-mono font-semibold text-foreground">
          {lang === "en" ? meta.en : meta.tr}
        </span>
        {!isSade && leg.lineCode && (
          <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
            {leg.lineCode}
          </span>
        )}
        <span
          className={`text-[8px] font-mono font-semibold px-1.5 py-0.5 rounded border ${provenanceClass(
            leg.provenance
          )}`}
        >
          {provenanceLabel(leg.provenance, lang)}
        </span>
      </div>
      <div className="text-[9px] font-mono text-muted-foreground mt-0.5 flex items-center gap-2 flex-wrap">
        <span>
          {leg.departClock} → {leg.arriveClock}
        </span>
        <span>{formatDurationTR(leg.durationMin, lang === "en" ? "en" : "tr")}</span>
        {leg.waitMin > 0 && (
          <span className="text-muted-foreground/80">
            {tr("wait", "bekleme")} {formatDurationTR(leg.waitMin, lang === "en" ? "en" : "tr")}
          </span>
        )}
        {!isSade && leg.operator && <span className="truncate">{leg.operator}</span>}
        {typeof leg.fareTRY === "number" && <span className="text-success">{leg.fareTRY} ₺</span>}
        {!isSade && leg.url && (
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
      {(leg.instructionTr || leg.instructionEn) && (
        <p className="text-[9.5px] font-mono text-foreground/80 mt-1 leading-relaxed">
          {lang === "en" ? leg.instructionEn : leg.instructionTr}
        </p>
      )}
      {leg.disruptionNotes.length > 0 && (
        <div className="text-[9px] font-mono text-warning/90 mt-0.5 space-y-0.5">
          {leg.disruptionNotes.map((note, i) => (
            <div key={i} className="flex items-start gap-1">
              <AlertTriangle size={9} className="mt-0.5 shrink-0" />
              <span>{note}</span>
            </div>
          ))}
        </div>
      )}
    </li>
  );
};

export default MultimodalRoutePlanner;

// Çevrimdışı yedek arama için tüm düğüm listesi (test/introspection için)
export const ALL_TRANSIT_NODES = MUGLA_TRANSIT_NODES;
