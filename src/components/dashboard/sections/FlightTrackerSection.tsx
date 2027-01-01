import { useState } from "react";
import { DashboardPanel } from "../DashboardPanel";
import { PlaneTakeoff, PlaneLanding, RefreshCw, Loader2 } from "lucide-react";
import { useTranslation } from "@/hooks/useTranslation";
import {
  REFERENCE_AIRPORTS,
  useFlightsQuery,
  type FlightItem,
} from "@/queries/dashboardQueries";
import { toIstanbul } from "@/lib/istanbulTime";

type Flight = FlightItem;

const statusLabelsTr: Record<Flight["status"], string> = {
  on_time: "PLANLI",
  delayed: "GECİKMELİ",
  landed: "İNDİ",
  boarding: "BİNİŞ",
  departed: "KALKTI",
  cancelled: "İPTAL",
  en_route: "HAVADA",
  approach: "İNİŞTE",
  transit: "GEÇİŞ",
};
const statusLabelsEn: Record<Flight["status"], string> = {
  on_time: "SCHEDULED",
  delayed: "DELAYED",
  landed: "LANDED",
  boarding: "BOARDING",
  departed: "DEPARTED",
  cancelled: "CANCELLED",
  en_route: "AIRBORNE",
  approach: "APPROACH",
  transit: "TRANSIT",
};
const statusLabel = (s: string, isEn: boolean) =>
  (isEn ? statusLabelsEn : statusLabelsTr)[s as Flight["status"]] ?? (isEn ? "SCHEDULED" : "PLANLI");

const statusColors: Record<Flight["status"], string> = {
  on_time: "text-success bg-success/15",
  delayed: "text-warning bg-warning/15",
  landed: "text-primary bg-primary/15",
  boarding: "text-accent bg-accent/15",
  departed: "text-muted-foreground bg-muted/30",
  cancelled: "text-destructive bg-destructive/15",
  en_route: "text-cyan-400 bg-cyan-500/15",
  approach: "text-violet-400 bg-violet-500/15",
  transit: "text-slate-400 bg-slate-500/15",
};
const statusColor = (s: string) =>
  statusColors[s as Flight["status"]] ?? "text-muted-foreground bg-muted/30";

const flightKey = (flightNo: string) => flightNo.toUpperCase().replace(/\s+/g, "");

// Canlı ADS-B verisinde "scheduled"/"estimated" alanlarına bazen durum metni
// (örn. "PLANLI"/"PLANLI") yazılabilir. Bu alanlar gerçek HH:MM zamanı değilse
// referans DHMİ saati korunur; canlı-only uçuşlarda plan alanlarının silinmesini
// veya durum metniyle overwrite edilmesini engeller.
const isHhMm = (v: string | null | undefined): boolean => {
  if (!v || typeof v !== "string") return false;
  return /^\d{2}:\d{2}$/.test(v);
};

// Canlı ADS-B verisi yalnızca konum/alan verilerini içerir (altitude, velocity,
// distance_km, aircraft_type, status). Plan/Tahmin/Kapı alanları referans
// DHMİ sefer takviminden gelmelidir; canlı uçuş bu alanları boşaltmamalıdır.
const mergeFlights = (live: Flight[], reference: Flight[]): Flight[] => {
  const byRef = new Map<string, Flight>();
  for (const ref of reference) byRef.set(flightKey(ref.flightNo), ref);

  const merged = new Map<string, Flight>();
  for (const ref of reference) merged.set(flightKey(ref.flightNo), ref);
  for (const liveFlight of live) {
    const key = flightKey(liveFlight.flightNo);
    const ref = byRef.get(key);
    if (ref) {
      // Canlı alanlar referans üzerinden yazılır; eksik/geçersiz plan/tahmin/kapı
      // alanları referans değerini korur (VF 4136 gibi canlı-only uçuşlarda plan
      // alanlarının durum metniyle overwrite edilmesini engeller).
      merged.set(key, {
        ...ref,
        ...liveFlight,
        scheduled: isHhMm(liveFlight.scheduled) ? liveFlight.scheduled : ref.scheduled,
        estimated: isHhMm(liveFlight.estimated) ? liveFlight.estimated : ref.estimated,
        gate: liveFlight.gate ?? ref.gate,
        destination: liveFlight.destination ?? ref.destination,
      });
    } else {
      merged.set(key, liveFlight);
    }
  }
  return Array.from(merged.values()).sort((a, b) => {
    const aLive = a.altitude !== undefined || a.distance_km !== undefined;
    const bLive = b.altitude !== undefined || b.distance_km !== undefined;
    if (aLive !== bLive) return aLive ? -1 : 1;
    return a.scheduled.localeCompare(b.scheduled);
  });
};

const FlightRow = ({ flight, type, isEn }: { flight: Flight; type: "dep" | "arr"; isEn: boolean }) => {
  const isLiveAircraft = flight.altitude !== undefined || flight.distance_km !== undefined;
  const displayStatus = flight.status;
  const detailLine = isLiveAircraft
    ? `${flight.aircraft_type ?? ""} · ${flight.altitude ? `${Number(flight.altitude).toLocaleString()} ft` : ""} · ${flight.velocity ? `${flight.velocity} km/h` : ""}${flight.distance_km ? ` · ${flight.distance_km} km` : ""}`
    : type === "dep"
    ? `→ ${flight.destination || "—"}`
    : `← ${flight.destination || "—"}`;

  return (
    <div className="flex items-center gap-2 px-2 py-1.5 rounded bg-muted/10 hover:bg-muted/25 transition-colors text-[10px] font-mono">
      <span className="w-14 font-bold text-foreground">{flight.flightNo}</span>
      <span className="w-20 text-muted-foreground truncate">{flight.airline}</span>
      <span className="flex-1 text-foreground/80 truncate" title={detailLine}>
        {detailLine}
      </span>
      <span className="w-10 text-center text-muted-foreground">{isHhMm(flight.scheduled) ? flight.scheduled : "—"}</span>
      <span
        className={`w-10 text-center font-semibold ${
          flight.estimated !== flight.scheduled ? "text-warning" : "text-foreground/60"
        }`}
      >
        {isHhMm(flight.estimated) ? flight.estimated : "—"}
      </span>
      <span className="w-8 text-center text-accent">{flight.gate || "—"}</span>
      <span className={`px-1.5 py-0.5 rounded text-[8px] font-bold ${statusColor(displayStatus)}`}>
        {statusLabel(displayStatus, isEn)}
      </span>
    </div>
  );
};

export const FlightTrackerSection = () => {
  const { lang, t } = useTranslation();
  const isEn = lang === "en";
  const [selectedAirport, setSelectedAirport] = useState(0);
  const [viewMode, setViewMode] = useState<"dep" | "arr">("dep");

  const {
    data: flightsData,
    isFetching: loading,
    refetch,
  } = useFlightsQuery();

  const airports = flightsData?.airports ?? REFERENCE_AIRPORTS;
  // Canlı ADS-B yalnızca aktif uçakları döndürür; referans sefer takvimiyle birleştirilince
  // liste 4 aktif uçaktan 1'e düşmez. Transit uçuşlar yine de filtrelenir.
  const displayAirports = airports.map((ap) => {
    const ref = REFERENCE_AIRPORTS.find((r) => r.code === ap.code);
    if (!ref) return ap;
    return {
      ...ap,
      departures: mergeFlights(ap.departures ?? [], ref.departures),
      arrivals: mergeFlights(ap.arrivals ?? [], ref.arrivals),
    };
  });
  const isLiveSource = flightsData?.isLive ?? false;
  const lastUpdate = flightsData?.fetchedAt
    ? toIstanbul(flightsData.fetchedAt).toLocaleTimeString("tr-TR", { hour12: false })
    : null;

  const fetchLiveData = () => {
    void refetch();
  };

  const airport = displayAirports[selectedAirport] ?? REFERENCE_AIRPORTS[0];
  const pool =
    viewMode === "arr" && airport.arrivals.length > 0 ? airport.arrivals : airport.departures;
  const flights = pool.filter((f) => !f.is_transit);

  return (
    <DashboardPanel
      title="Uçuş Takip"
      icon={<PlaneTakeoff size={14} />}
      badge={isLiveSource ? (isEn ? "LIVE + REFERENCE" : "CANLI + REFERANS") : "REFERANS VERİ"}
      badgeVariant={isLiveSource ? "live" : "info"}
      count={flights.length}
    >
      {/* Airport selector + controls */}
      <div className="flex items-center justify-between mb-2">
        <div className="flex gap-1">
          {airports.map((ap, i) => (
            <button
              key={ap.code}
              type="button"
              onClick={() => setSelectedAirport(i)}
              className={`text-[10px] font-mono px-2 py-1 rounded transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                selectedAirport === i
                  ? "bg-primary/20 text-primary border border-primary/30"
                  : "text-muted-foreground hover:text-foreground hover:bg-muted/40"
              }`}
            >
              {ap.code}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <div className="flex gap-1">
            <button
              type="button"
              onClick={() => setViewMode("dep")}
              className={`text-[9px] font-mono px-2 py-0.5 rounded flex items-center gap-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                viewMode === "dep" ? "bg-accent/20 text-accent" : "text-muted-foreground"
              }`}
            >
              <PlaneTakeoff size={10} /> {isEn ? "DEPARTURES" : "KALKIŞ"}
            </button>
            <button
              type="button"
              onClick={() => setViewMode("arr")}
              className={`text-[9px] font-mono px-2 py-0.5 rounded flex items-center gap-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                viewMode === "arr" ? "bg-accent/20 text-accent" : "text-muted-foreground"
              }`}
            >
              <PlaneLanding size={10} /> {isEn ? "ARRIVALS" : "İNİŞ"}
            </button>
          </div>
          <button
            type="button"
            onClick={fetchLiveData}
            disabled={loading}
            aria-label={isEn ? "Refresh flight data" : "Uçuş verisini yenile"}
            className="text-muted-foreground hover:text-foreground p-1 rounded hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            {loading ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}
          </button>
        </div>
      </div>

      {/* Airport name */}
      <div className="text-[9px] font-mono text-muted-foreground mb-2 flex items-center justify-between">
        <span>
          {airport.name}
          {!isLiveSource && (
            <span className="ml-1.5 text-[8px] text-primary/80">
              · {isEn ? "DHMİ Reference Schedule" : "DHMİ Referans Sefer Durumu"}
            </span>
          )}
          {isLiveSource && (
            <span className="ml-1.5 text-[8px] text-primary/80">
              · {isEn ? "Live ADS-B + DHMİ schedule merged" : "Canlı ADS-B + DHMİ sefer takvimi birleştirildi"}
            </span>
          )}
        </span>
        {lastUpdate && (
          <span>
            {isEn ? "Updated:" : "Güncelleme:"} {lastUpdate}
          </span>
        )}
      </div>

      {/* Header */}
      <div className="flex items-center gap-2 px-2 py-1 text-[8px] font-mono text-muted-foreground uppercase tracking-wider border-b border-border/50 mb-1">
        <span className="w-14">{isEn ? "Flight" : "Uçuş"}</span>
        <span className="w-20">{isEn ? "Airline" : "Havayolu"}</span>
        <span className="flex-1">{isEn ? "Route / Aircraft" : "Rota / Uçak"}</span>
        <span className="w-10 text-center">{isEn ? "Sched" : "Plan"}</span>
        <span className="w-10 text-center">{isEn ? "Est" : "Tahmin"}</span>
        <span className="w-8 text-center">{isEn ? "Gate" : "Kapı"}</span>
        <span className="w-16 text-center">{isEn ? "Status" : "Durum"}</span>
      </div>

      {/* Flight rows */}
      <div
        className="space-y-1 max-h-[320px] overflow-y-auto"
        tabIndex={0}
        role="region"
        aria-label={t("Uçuş listesi")}
      >
        {flights.map((f) => (
          <FlightRow key={f.flightNo} flight={f} type={viewMode} isEn={isEn} />
        ))}
        {flights.length === 0 && (
          <p className="text-[10px] font-mono text-muted-foreground text-center py-4">
            {isEn
              ? "No active approach/departure aircraft detected right now (transit flights excluded)."
              : "Şu an bu havalimanında aktif iniş/kalkış trafiği bulunmuyor (transit uçuşlar hariç)."}
          </p>
        )}
      </div>

      {/* Stats bar */}
      <div className="flex items-center gap-3 mt-2 pt-2 border-t border-border/30 flex-wrap">
        {["on_time", "delayed", "cancelled"].map((s) => {
          const count = flights.filter((f) => f.status === s).length;
          return (
            <span
              key={s}
              className={`text-[9px] font-mono px-1.5 py-0.5 rounded ${statusColors[s as Flight["status"]]}`}
            >
              {statusLabel(s, isEn)}: {count}
            </span>
          );
        })}
        <span className="text-[8px] font-mono text-muted-foreground ml-auto">
          {isLiveSource
            ? isEn
              ? "Live ADS-B + DHMİ reference schedule"
              : "Canlı ADS-B + DHMİ referans sefer takvimi"
            : isEn
            ? "Reference: DHMİ DLM/BJV Schedule"
            : "Kaynak: DHMİ / DLM-BJV Referans"}
        </span>
      </div>
    </DashboardPanel>
  );
};
