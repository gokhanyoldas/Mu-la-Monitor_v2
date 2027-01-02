import { useState, useMemo } from "react";
import { DashboardPanel } from "../DashboardPanel";
import { Bus, RefreshCw, Loader2, Clock } from "lucide-react";
import { DataOriginBadge } from "../DataOriginBadge";
import { useTranslation } from "@/hooks/useTranslation";
import {
  REFERENCE_BUS_ROUTES,
  useBusScheduleQuery,
} from "@/queries/dashboardQueries";
import { istanbulMinutesSinceMidnight, toIstanbul } from "@/lib/istanbulTime";
import { useMonitorStore, selectActiveDistrict } from "@/store/useMonitorStore";
import { DISTRICTS } from "@/data/districts";

const normalizeBusMatch = (value: string) =>
  value
    .toLocaleLowerCase("tr-TR")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/ı/g, "i");

const getNextDeparture = (departures: string[]) => {
  const nowMin = istanbulMinutesSinceMidnight();
  for (const d of departures) {
    const [h, m] = d.split(":").map(Number);
    if (h * 60 + m > nowMin) return d;
  }
  return departures[0]; // tomorrow's first
};

export const BusScheduleSection = () => {
  const { lang, t } = useTranslation();
  const isEn = lang === "en";
  const activeDistrictSlug = useMonitorStore(selectActiveDistrict);
  const [filter, setFilter] = useState<"all" | "ilçe" | "şehirlerarası">("all");
  const [direction, setDirection] = useState<"gidiş" | "dönüş">("gidiş");

  const activeDistrictObj = useMemo(
    () => DISTRICTS.find((d) => d.slug === activeDistrictSlug) ?? null,
    [activeDistrictSlug]
  );

  const {
    data: busData,
    isFetching: loading,
    refetch,
  } = useBusScheduleQuery();

  const routes = busData?.routes?.length ? busData.routes : REFERENCE_BUS_ROUTES;
  const dataMode = busData?.dataMode ?? "reference";
  const lastFetchedAt = busData?.lastFetchedAt ?? null;
  const fetchLiveData = () => {
    void refetch();
  };

  const filtered = useMemo(() => {
    const base = filter === "all" ? routes : routes.filter((r) => r.type === filter);
    if (!activeDistrictObj) return base;
    const needle = normalizeBusMatch(activeDistrictObj.name);
    const slugNeedle = normalizeBusMatch(activeDistrictObj.slug);
    const matchesDistrict = (r: (typeof base)[number]) => {
      const hay = normalizeBusMatch(`${r.from} ${r.to} ${r.source ?? ""}`);
      return hay.includes(needle) || hay.includes(slugNeedle);
    };
    return [...base].sort((a, b) => Number(matchesDistrict(b)) - Number(matchesDistrict(a)));
  }, [routes, filter, activeDistrictObj]);

  // 24 gününden eski veri bayat sayılır; kullanıcıya "güncelleniyor/bayat" durumu gösterilir.
  const fetchedTime = lastFetchedAt ? new Date(lastFetchedAt).getTime() : Number.NaN;
  const isStale = Number.isFinite(fetchedTime) && Date.now() - fetchedTime > 7 * 24 * 60 * 60 * 1000;
  const isUpdating = dataMode === "cached" || dataMode === "partial";
  // İlk yükleme sırasında referans (11 sabit) hatı "fırlatıp" sonra canlı MUTTAŞ verisine (19 satır)
  // zıklamamak için sorgu çözülene kadar iskelet gösterilir.
  const isInitial = loading && !busData;

  const activeSourceList = filtered.length > 0 ? filtered : routes;
  const cleanSource = activeSourceList.find((r) => r.source)?.source;
  const isRawUrl = Boolean(cleanSource && /^https?:\/\//i.test(cleanSource));
  const sourceLabel = (() => {
    if (!cleanSource) {
      return dataMode === "reference"
        ? (isEn ? "Reference schedule" : "Referans sefer planı")
        : "MUTTAŞ";
    }
    if (!isRawUrl) return cleanSource;
    try {
      const host = new URL(cleanSource).hostname.replace(/^www\./, "").toLowerCase();
      if (host.includes("muttas.com.tr")) return "MUTTAŞ";
      if (host.includes("obilet.com")) return "Obilet";
      return host;
    } catch {
      return isEn ? "Official source" : "Resmi kaynak";
    }
  })();

  const skeletonNodes = [1, 2, 3, 4, 5].map((k) => (
    <div key={k} className="px-2.5 py-2 rounded bg-muted/10 animate-pulse">
      <div className="h-3 bg-muted/40 rounded w-3/4 mb-1.5" />
      <div className="h-2.5 bg-muted/40 rounded w-1/2 mb-1" />
      <div className="h-2 bg-muted/40 rounded w-2/3" />
    </div>
  ));

  const routeNodes = filtered.map((route, i) => {
    const isReturn = direction === "dönüş";
    const times = isReturn
      ? (route.return_weekday ?? route.departures)
      : (route.outbound_weekday ?? route.departures);
    const displayTimes = times.length > 0 ? times : route.departures;
    const next = getNextDeparture(displayTimes);
    const displayPrice = isReturn ? (route.return_price ?? route.price) : route.price;
    const displayDuration = isEn
      ? route.duration.replace(/(\d+)s\b/g, "$1h").replace(/(\d+)dk\b/g, "$1m")
      : route.duration;
    return (
      <div key={i} className="px-2.5 py-2 rounded bg-muted/10 hover:bg-muted/25 transition-colors">
        <div className="flex items-center justify-between mb-1 gap-1.5">
          <div className="flex items-center gap-1.5 flex-wrap min-w-0">
            {route.line && (
              <span className="text-[9px] font-mono font-bold px-1.5 py-0.5 rounded bg-secondary/70 text-foreground border border-border/50 shrink-0">
                {route.line}
              </span>
            )}
            <span className="text-[10px] font-mono font-bold text-foreground">
              {isReturn ? `${route.to} → ${route.from}` : `${route.from} → ${route.to}`}
            </span>
            <span className={`text-[8px] font-mono px-1.5 py-0.5 rounded ${
              route.type === "ilçe" ? "bg-accent/15 text-accent" : "bg-primary/15 text-primary"
            }`}>
              {route.type === "ilçe" ? (isEn ? "DISTRICT" : "İLÇE") : (isEn ? "INTERCITY" : "ŞEHİRLERARASI")}
            </span>
          </div>
          <span className="text-[10px] font-mono font-bold text-accent">{displayPrice}</span>
        </div>
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <span className="text-[9px] text-muted-foreground">{route.carrier}</span>
            <DataOriginBadge origin={route.dataMode === "partial" ? "cached" : route.dataMode ?? (dataMode === "partial" ? "cached" : dataMode)} />
            <span className="text-[8px] text-muted-foreground">•</span>
            <span className="text-[9px] text-muted-foreground flex items-center gap-0.5">
              <Clock size={8} /> {displayDuration}
            </span>
          </div>
          <div className="flex items-center gap-1">
            <span className="text-[8px] text-muted-foreground">{isEn ? "Next:" : "Sonraki:"}</span>
            <span className="text-[10px] font-mono font-bold text-success">{next}</span>
          </div>
        </div>
        <div className="flex flex-wrap gap-1 mt-1.5">
          {displayTimes.map((d) => {
            const isNext = d === next;
            return (
              <span
                key={d}
                className={`text-[8px] font-mono px-1 py-0.5 rounded ${
                  isNext ? "bg-success/20 text-success font-bold" : "bg-muted/30 text-muted-foreground"
                }`}
              >
                {d}
              </span>
            );
          })}
        </div>
      </div>
    );
  });

  return (
    <DashboardPanel
      title="Otobüs Seferleri"
      icon={<Bus size={14} />}
      badge={isStale ? (isEn ? "STALE DATA" : "BAYAT VERİ") : dataMode === "partial" ? (isEn ? "PARTIAL DATA" : "KISMİ VERİ") : dataMode === "live" ? "CANLI" : dataMode === "cached" ? "ÖNBELLEK" : "REFERANS"}
      badgeVariant={isStale ? "warning" : dataMode === "live" ? "live" : dataMode === "cached" || dataMode === "partial" ? "info" : "warning"}
      count={filtered.length}
    >
      <DataOriginBadge origin={dataMode === "partial" ? "cached" : dataMode} className="mb-2" />
      {isStale && (
        <div className="mb-2 rounded border border-warning/50 bg-warning/10 px-2 py-1 text-[9px] font-mono text-warning">
          {isEn
            ? `Bus schedule data is stale (${Math.round((Date.now() - fetchedTime) / (24 * 60 * 60 * 1000))} days old). Click refresh to update.`
            : `Otobüs sefer verisi bayat (${Math.round((Date.now() - fetchedTime) / (24 * 60 * 60 * 1000))} gün önce). Güncellemek için yenileye tıklayın.`}
        </div>
      )}
      <p className="text-[8px] font-mono text-muted-foreground mb-2">
        {isEn ? "Source" : "Kaynak"}: {isRawUrl && cleanSource ? (
          <a
            href={cleanSource}
            target="_blank"
            rel="noopener noreferrer"
            className="text-primary underline hover:text-primary/90"
          >
            {sourceLabel}
          </a>
        ) : (
          sourceLabel
        )}
      </p>
      {/* Filters + Direction toggle */}
      <div className="flex items-center justify-between mb-2">
        <div className="flex items-center gap-1">
          {/* Gidiş / Dönüş toggle */}
          <div className="flex gap-0.5 mr-2 p-0.5 bg-muted/30 rounded">
            {(["gidiş", "dönüş"] as const).map((dir) => (
              <button
                key={dir}
                onClick={() => setDirection(dir)}
                className={`text-[9px] font-mono px-2 py-0.5 rounded transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                  direction === dir
                    ? "bg-primary/20 text-primary border border-primary/30 font-bold"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {dir === "gidiş" ? (isEn ? "→ Outbound" : "→ Gidiş") : (isEn ? "← Return" : "← Dönüş")}
              </button>
            ))}
          </div>
          {([
            ["all", isEn ? "All" : "Tümü"],
            ["ilçe", isEn ? "District" : "İlçe"],
            ["şehirlerarası", isEn ? "Intercity" : "Şehirlerarası"],
          ] as const).map(([val, label]) => (
            <button
              key={val}
              onClick={() => setFilter(val)}
              className={`text-[10px] font-mono px-2 py-1 rounded transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                filter === val
                  ? "bg-primary/20 text-primary border border-primary/30"
                  : "text-muted-foreground hover:text-foreground hover:bg-muted/40"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          {lastFetchedAt && !Number.isNaN(new Date(lastFetchedAt).getTime()) && (
            <span className="text-[8px] font-mono text-muted-foreground">
              {isEn ? "Fetched" : "Alındı"}: {toIstanbul(lastFetchedAt).toLocaleString(isEn ? "en-US" : "tr-TR")}
            </span>
          )}
          <button
            onClick={fetchLiveData}
            disabled={loading}
            aria-label={isEn ? "Refresh bus schedules" : "Otobüs seferlerini yenile"}
            className="text-muted-foreground hover:text-foreground p-1 rounded hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            {loading ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}
          </button>
        </div>
      </div>

      {/* Routes */}
      <div
        className="space-y-1.5 max-h-[400px] overflow-y-auto scrollbar-thin"
        tabIndex={0}
        role="region"
        aria-label={t("Otobüs hatları listesi")}
      >
        {isInitial ? (
          skeletonNodes
        ) : routeNodes.length > 0 ? (
          routeNodes
        ) : (
          <div className="px-3 py-4 text-center text-[10px] font-mono text-muted-foreground rounded border border-dashed border-border/50">
            {isEn
              ? "No scheduled routes available for this filter yet."
              : "Bu filtre için henüz kayıtlı sefer bulunamadı."}
          </div>
        )}
      </div>

      {/* Summary */}
      <div className="flex items-center gap-3 mt-2 pt-2 border-t border-border/30 text-[9px] font-mono text-muted-foreground">
        <span>{isEn ? `Total: ${filtered.length} routes` : `Toplam: ${filtered.length} hat`}</span>
        <span>•</span>
        <span>
          {isEn
            ? `${direction === "dönüş" ? "Return" : "Outbound"} trips:`
            : `${direction === "dönüş" ? "Dönüş" : "Gidiş"} sefer:`}{" "}
          {filtered.reduce((s, r) => {
            const t = direction === "dönüş"
              ? (r.return_weekday ?? r.departures)
              : (r.outbound_weekday ?? r.departures);
            return s + (t.length > 0 ? t.length : r.departures.length);
          }, 0)}
        </span>
      </div>
    </DashboardPanel>
  );
};
